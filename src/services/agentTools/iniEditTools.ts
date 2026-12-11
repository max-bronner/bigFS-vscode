import type { CancellationToken, Uri } from 'vscode';
import { l10n } from '../../core/l10n';
import { appendSageIniDefinition, applySageIniEdit, findDefinitionBlock } from '../../formats/ini/applySageIniEdit';
import type { SageIniEdit } from '../../formats/ini/applySageIniEdit';
import { isFragmentPath, parseSageIni, tokenize, stripComment } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import { findGameNode } from '../../game/install/gameView';
import { isLoadedObjectPath } from '../../game/objects/newObject';
import type { GameViewNode } from '../archives/gameViewModel';
import type { SageDefinition } from '../ini/sageIniTables';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentToolContext, AgentWriteTarget, PlannedChanges, PlannedFile, TouchedFile } from './agentTool';
import { recordChange } from './changeJournal';
import { formatChange, formatDryRun } from './formatToolResult';
import { markLoadState } from './markLoadState';
import { DRY_RUN_INPUT, TARGET_INPUT, resolveToolFolder, resolveToolTarget } from './resolveToolFolder';
import type { ToolFolder } from './resolveToolFolder';
import { CANCELLED, waitForIndex } from './waitForIndex';

const EDIT_MAX = 50;

const TEXT_MAX = 20_000;

const NEW_FILE_EOL = '\r\n';

const ACTIONS = ['setFields', 'removeFields', 'addBlock', 'replaceBlock', 'removeBlock', 'addDefinition', 'removeDefinition'] as const;

export interface IniEditInput {
  action: (typeof ACTIONS)[number];
  kind?: string;
  name?: string;
  path?: string;
  fields?: Record<string, unknown>;
  remove?: string[];
  text?: string;
  file?: string;
}

interface EditIniInput {
  edits: IniEditInput[];
  target?: string;
  dryRun?: boolean;
}

interface EditedFile {
  gamePath: string;
  uri: Uri;
  from?: Uri;
  isNew: boolean;
  base: string;
  lines: string[];
  eol: string;
  isUntouched: boolean;
}

interface IniEditPlan extends PlannedChanges {
  work?: EditedFile[];
  target?: AgentWriteTarget;
}

export const INI_EDIT_ITEM = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      description:
        'setFields (fields), removeFields (remove), addBlock (text, added before the End of the block at path), replaceBlock (path, text), removeBlock (path), addDefinition (text, file), removeDefinition.',
      enum: ACTIONS,
    },
    kind: { type: 'string', description: 'Block keyword of the definition: Object, Weapon, CommandSet, Armor, ... ChildObject counts as Object. Optional where the name alone is enough.', minLength: 1, maxLength: 100 },
    name: { type: 'string', description: 'Name of the definition edited; every action but addDefinition takes it.', minLength: 1, maxLength: 200 },
    path: {
      type: 'string',
      description:
        'Block inside the definition, segments separated by ">": a keyword ("Body"), a keyword and its name, module type or tag ("Behavior ModuleTag_Heal", "ModelConditionState DAMAGED"), a module tag alone, or the nth block of a keyword ("WeaponSet[2]"). Left out: the definition itself.',
      maxLength: 400,
    },
    fields: {
      type: 'object',
      description:
        'setFields: each field and its value as written after "=", e.g. {"MaxHealth": "300", "BuildCost": "450"}. A field written once is replaced in place; a field written several times (Weapon = PRIMARY ...) is matched by its first value, else added; to add another line of a field use addBlock.',
      properties: {},
    },
    remove: {
      type: 'array',
      description: 'removeFields: field names; "Weapon SECONDARY" removes only the lines whose first value is SECONDARY.',
      items: { type: 'string', minLength: 1, maxLength: 200 },
      minItems: 1,
      maxItems: 50,
    },
    text: { type: 'string', description: 'INI lines for addBlock, replaceBlock and addDefinition; indentation is fitted to where they go.', minLength: 1, maxLength: TEXT_MAX },
    file: { type: 'string', description: 'addDefinition: game path of the INI file it goes into, e.g. "data/ini/weapon.ini"; a new file only below data/ini/object/.', minLength: 1, maxLength: 400 },
  },
  required: ['action'],
  additionalProperties: false,
} as const;

export const toSageIniEdit = (edit: IniEditInput): SageIniEdit | string => {
  switch (edit.action) {
    case 'setFields': {
      const entries = Object.entries(edit.fields ?? {});

      if (!entries.length) {
        return 'setFields needs fields, e.g. {"MaxHealth": "300"}.';
      }

      const wrong = entries.find(([, value]) => typeof value !== 'string' && typeof value !== 'number');

      return wrong
        ? `The value of ${wrong[0]} must be text or a number.`
        : { action: 'setFields', path: edit.path, fields: Object.fromEntries(entries.map(([key, value]) => [key, String(value)])) };
    }
    case 'removeFields':
      return edit.remove?.length ? { action: 'removeFields', path: edit.path, fields: edit.remove } : 'removeFields needs remove, the fields to remove.';
    case 'addBlock':
      return edit.text ? { action: 'addBlock', path: edit.path, text: edit.text } : 'addBlock needs text.';
    case 'replaceBlock':
      return edit.text && edit.path ? { action: 'replaceBlock', path: edit.path, text: edit.text } : 'replaceBlock needs path and text.';
    case 'removeBlock':
      return edit.path ? { action: 'removeBlock', path: edit.path } : 'removeBlock needs path.';
    case 'removeDefinition':
      return { action: 'removeDefinition' };
    case 'addDefinition':
      return 'addDefinition is applied to a file, not a definition.';
  }
};

const describeEdit = (edit: IniEditInput): string =>
  edit.action === 'addDefinition'
    ? `addDefinition ${edit.text?.trim().split(/\s+/).slice(0, 2).join(' ')} in ${edit.file}`
    : `${edit.action} ${edit.kind ? `${edit.kind} ` : ''}${edit.name}${edit.path ? ` > ${edit.path}` : ''}${edit.fields ? `: ${Object.entries(edit.fields).map(([key, value]) => `${key} = ${String(value)}`).join(', ')}` : ''}${edit.remove ? `: ${edit.remove.join(', ')}` : ''}`;

const readHeader = (text: string): { keyword: string; name: string } | undefined => {
  const first = text.split(/\r?\n/).find((line) => stripComment(line).trim());
  const [keyword, name] = first ? tokenize(stripComment(first)).map(({ text: word }) => word) : [];

  return keyword && name ? { keyword, name } : undefined;
};

const findLoadedDefinition = (
  context: AgentToolContext,
  folder: ToolFolder,
  name: string,
  kind?: string,
): SageDefinition | string => {
  const index = context.index;
  const loaded = markLoadState(
    context,
    folder,
    kind ? index.findDefinitions(kind, name, folder.from) : index.findDefinitionsInAnyNamespace(name, folder.from),
    [],
    (place) => `${place.uri.toString()}:${place.line}`,
  ).filter(({ state }) => state === 'loaded');
  const namespaces = new Set(loaded.map(({ keyword }) => toCanonicalNamespace(keyword).toLowerCase()));

  if (!loaded.length) {
    return `No ${kind ?? 'definition'} named "${name}" in the load order of ${folder.source.label}. Find it with bigfs_findDefinition; addDefinition writes a new one.`;
  }
  if (namespaces.size > 1) {
    return `Several kinds define "${name}" (${loaded.map(({ keyword }) => keyword).join(', ')}): give kind.`;
  }
  return loaded[0];
};

const openEditedFile = async (
  context: AgentToolContext,
  place: AgentWriteTarget,
  root: GameViewNode,
  work: Map<string, EditedFile>,
  gamePath: string,
): Promise<EditedFile | string> => {
  const key = gamePath.toLowerCase();
  const open = work.get(key);

  if (open) {
    return open;
  }

  const winner = findGameNode(root, gamePath)?.winner;
  const source = winner?.ref ?? { kind: 'loose' as const, uri: place.source.baseUri };
  const planned = await context.planCopies([{ gamePath: winner?.entryPath ?? gamePath, source }], place);
  const landing = planned.files[0]?.uri;
  const winnerUri = winner && context.getRefUri(winner.ref);
  const isInPlace =
    !!winnerUri &&
    (!landing || landing.toString().toLowerCase() === winnerUri.toString().toLowerCase() || context.describeFile(winnerUri).sourceId === place.source.id);

  if (!isInPlace && planned.existing.length) {
    return `${place.label} holds ${gamePath} already, but the game loads another copy (${winnerUri ? context.describeFile(winnerUri).container : 'none'}); edit that one, or choose another target.`;
  }

  const uri = isInPlace ? winnerUri : landing;

  if (!uri) {
    return `${gamePath} has no place in ${place.label}.`;
  }

  const base = winnerUri ? await context.readText(winnerUri) : '';
  const file: EditedFile = {
    gamePath: winner?.entryPath ?? gamePath,
    uri,
    from: isInPlace ? undefined : winnerUri,
    isNew: !winnerUri,
    base,
    lines: base ? base.split(/\r?\n/) : [],
    eol: base.includes('\r\n') || !base ? NEW_FILE_EOL : '\n',
    isUntouched: true,
  };

  work.set(key, file);
  return file;
};

const findAddedDefinition = (work: Map<string, EditedFile>, schema: SageIniSchema, name: string, kind?: string): EditedFile | undefined =>
  [...work.values()].find(
    (file) =>
      file.isNew || !file.isUntouched
        ? !!findDefinitionBlock(parseSageIni(file.lines, schema, { isFragment: isFragmentPath(file.gamePath) }), { keyword: kind ?? 'Object', name })
        : false,
  );

const planIniEdits = async (context: AgentToolContext, input: EditIniInput, token: CancellationToken): Promise<IniEditPlan> => {
  const place = resolveToolTarget(context, input.target);
  const title = l10n.t('Edit INI in {0}: {1}', place.label, [...new Set(input.edits.map((edit) => edit.name ?? readHeader(edit.text ?? '')?.name ?? ''))].join(', '));
  const folder = resolveToolFolder(context, place.source.baseUri.fsPath);

  await waitForIndex(context, token);

  const schema = await context.getSchema();
  const root = await context.getGameRoot(folder.from);
  const work = new Map<string, EditedFile>();
  const refuse = (at: number, problem: string): IniEditPlan => ({ title, files: [], refusal: `Edit ${at + 1} (${describeEdit(input.edits[at])}): ${problem}` });

  for (const [at, edit] of input.edits.entries()) {
    if (edit.action === 'addDefinition') {
      const header = edit.text ? readHeader(edit.text) : undefined;

      if (!header || !edit.file) {
        return refuse(at, 'addDefinition needs text starting with its header ("Weapon MySpear") and file.');
      }
      if (!schema.isEngineBlock(header.keyword)) {
        return refuse(at, `${header.keyword} does not open a definition at file scope; bigfs_describeSchema lists those that do.`);
      }
      if (typeof findLoadedDefinition(context, folder, header.name, header.keyword) !== 'string' || findAddedDefinition(work, schema, header.name, header.keyword)) {
        return refuse(at, `${header.keyword} ${header.name} exists already in this load order; change it with setFields or replaceBlock, or choose another name.`);
      }

      const gamePath = edit.file.replace(/\\/g, '/').replace(/^\/+/, '');

      if (!findGameNode(root, gamePath)?.winner && !isLoadedObjectPath(gamePath)) {
        return refuse(at, `No file ${gamePath} in this load order, and the game reads new INI files only below data/ini/object/. Give a file the game loads, e.g. the one holding definitions of the same kind (bigfs_findDefinition).`);
      }

      const file = await openEditedFile(context, place, root, work, gamePath);

      if (typeof file === 'string') {
        return refuse(at, file);
      }
      file.lines = appendSageIniDefinition(file.lines, edit.text!);
      file.isUntouched = false;
      continue;
    }
    if (!edit.name) {
      return refuse(at, `${edit.action} needs name, the definition it edits.`);
    }

    const change = toSageIniEdit(edit);

    if (typeof change === 'string') {
      return refuse(at, change);
    }

    let file = findAddedDefinition(work, schema, edit.name, edit.kind);
    let keyword = edit.kind ?? 'Object';
    let line: number | undefined;

    if (!file) {
      const found = findLoadedDefinition(context, folder, edit.name, edit.kind);

      if (typeof found === 'string') {
        return refuse(at, found);
      }

      const gamePath = context.describeFile(found.uri).gamePath;
      const opened = gamePath ? await openEditedFile(context, place, root, work, gamePath) : `${found.uri.toString()} has no game path.`;

      if (typeof opened === 'string') {
        return refuse(at, opened);
      }
      file = opened;
      keyword = found.keyword;
      line = file.isUntouched ? found.line : undefined;
    }

    const result = applySageIniEdit(file.lines, schema, { keyword, name: edit.name, line }, change, { isFragment: isFragmentPath(file.gamePath) });

    if ('problem' in result) {
      return refuse(at, result.problem);
    }
    file.lines = result.lines;
    file.isUntouched = false;
  }

  const changed = [...work.values()].filter((file) => file.lines.join(file.eol) !== file.base);

  if (!changed.length) {
    return { title, files: [], refusal: 'The edits change nothing: every value is as written already.' };
  }
  return {
    title,
    files: changed.map(
      (file): PlannedFile => ({
        path: context.describeFile(file.uri).address,
        change: file.from || file.isNew ? 'create' : 'change',
        uri: file.uri,
        before: file.isNew ? undefined : file.base,
        after: file.lines.join(file.eol),
      }),
    ),
    notes: [
      ...changed
        .filter((file) => file.from)
        .map((file) => `${file.gamePath} is copied from ${context.describeFile(file.from!).container} into ${place.label} first, where it replaces the game's copy, then edited.`),
      `Edits: ${input.edits.map(describeEdit).join('; ')}.`,
    ],
    work: changed,
    target: place,
  };
};

const editIni = defineAgentTool<EditIniInput>({
  name: 'bigfs_editIni',
  displayName: 'Edit INI',
  toolReferenceName: 'bigfsEditIni',
  userDescription: 'Changes INI definitions in your mod: sets or removes fields, adds, replaces or removes blocks and definitions. Undoable; asks first.',
  modelDescription:
    'Edits SAGE INI definitions in a mod by name and block path, never by line: setFields, removeFields, addBlock, replaceBlock, removeBlock, removeDefinition, and addDefinition into a file. Use it instead of editing INI text with file tools. ' +
    'Each edit finds the copy of the definition the game loads; when the target mod does not hold that file, the whole file is copied into the mod at the same path first (where it replaces the game\'s copy), then edited. The game\'s archives and installs are never written. ' +
    'Up to 50 edits in one call, applied in order, across many definitions (bulk edits). Written as one editor change, so Ctrl+Z undoes it, also inside a mod .big. ' +
    'dryRun=true returns the diff of every file, writing nothing; a real run asks the user first. The answer ends with the check of the files written (new problems only) and the change id for bigfs_revertChange.',
  tags: ['bigfs', 'sage-ini', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      edits: { type: 'array', description: 'The edits, applied in order.', items: INI_EDIT_ITEM, minItems: 1, maxItems: EDIT_MAX },
      target: TARGET_INPUT,
      dryRun: DRY_RUN_INPUT,
    },
    required: ['edits'],
    additionalProperties: false,
  },
  isReadOnly: false,
  isDestructive: true,
  narrowHint: 'Make fewer edits per call.',
  describeInvocation: ({ edits, dryRun }) =>
    dryRun ? l10n.t('Planning {0} INI edits', edits.length) : l10n.t('Making {0} INI edits', edits.length),
  planChanges: (input, context, token) => planIniEdits(context, input, token),
  run: async (input, context, token) => {
    const plan = await planIniEdits(context, input, token);

    if (input.dryRun) {
      return formatDryRun(plan);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }
    if (!plan.work || !plan.target) {
      throw new AgentToolError(`Nothing written: ${plan.refusal}`);
    }

    const work = plan.work;
    const touched = work.map((file): TouchedFile => ({ uri: file.uri, change: file.from || file.isNew ? 'create' : 'change', from: file.from }));
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_editIni' }, plan.files, async () =>
      (await context.writeFileStates(
        work.map((file) => ({ uri: file.uri, state: { text: file.lines.join(file.eol) } })),
        plan.title,
      ))
        ? touched
        : undefined,
    );

    if (!recorded) {
      throw new AgentToolError('Nothing written: the editor refused the change, or a file changed meanwhile. Read it again and retry.');
    }
    return {
      text: [
        `Edited ${plan.target.label}: ${input.edits.length} ${input.edits.length === 1 ? 'edit' : 'edits'} in ${work.length} ${work.length === 1 ? 'file' : 'files'} (Ctrl+Z in the editor undoes it):`,
        ...plan.files.map((file) => `  ${formatChange(file)}`),
        ...(plan.notes ?? []).slice(0, -1),
      ].join('\n'),
      files: recorded.files,
      changeId: recorded.changeId,
    };
  },
});

export const INI_EDIT_TOOLS = [editIni];
