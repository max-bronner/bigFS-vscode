import type { CancellationToken, Uri } from 'vscode';
import { l10n } from '../../core/l10n';
import { applySageIniEdit, findDefinitionBlock } from '../../formats/ini/applySageIniEdit';
import type { SageIniEdit } from '../../formats/ini/applySageIniEdit';
import { isFragmentPath, parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { findGameNode, getGameFiles } from '../../game/install/gameView';
import type { ModCopy } from '../archives/modCopies';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentToolContext, AgentWriteTarget, NewObjectAnswer, PlannedChanges, TouchedFile } from './agentTool';
import { recordChange } from './changeJournal';
import { formatChange, formatDryRun, formatMoreLine } from './formatToolResult';
import { INI_EDIT_ITEM, toSageIniEdit } from './iniEditTools';
import type { IniEditInput } from './iniEditTools';
import { DRY_RUN_INPUT, TARGET_INPUT, resolveToolFolder, resolveToolTarget } from './resolveToolFolder';
import { CANCELLED, waitForIndex } from './waitForIndex';

const NAME_PATTERN = /^[A-Za-z0-9_]+$/;

const COPY_PATH_MAX = 50;

const COPY_FILE_MAX = 500;

interface CopyToModInput {
  paths: string[];
  target?: string;
  dryRun?: boolean;
}

interface CopyPlanned extends PlannedChanges {
  copies?: ModCopy[];
  target?: AgentWriteTarget;
}

const planCopyToMod = async (context: AgentToolContext, { paths, target }: CopyToModInput): Promise<CopyPlanned> => {
  const place = resolveToolTarget(context, target);
  const title = l10n.t('Copy {0} into {1}', paths.length === 1 ? paths[0] : l10n.t('{0} paths', paths.length), place.label);
  const root = await context.getGameRoot(place.source.baseUri);
  const copies: ModCopy[] = [];
  const missing: string[] = [];

  for (const gamePath of paths) {
    const node = findGameNode(root, gamePath);
    const files = node?.winner ? [node] : node?.children ? getGameFiles(node) : [];

    if (!files.length) {
      missing.push(gamePath);
    }
    copies.push(...files.map((file): ModCopy => ({ gamePath: file.winner!.entryPath, source: file.winner!.ref })));
  }
  if (missing.length) {
    return {
      title,
      files: [],
      refusal: `No file or folder ${missing.join(', ')} in the load order of ${place.label}. Find the exact path with bigfs_listGameFiles.`,
    };
  }
  if (copies.length > COPY_FILE_MAX) {
    return { title, files: [], refusal: `The paths hold ${copies.length} files, more than the ${COPY_FILE_MAX} one call copies. Give deeper folders.` };
  }

  const plan = await context.planCopies(copies, place);

  if (plan.existing.length) {
    return {
      title,
      files: [],
      refusal: `${place.label} holds ${plan.existing.join(', ')} already, and the tools never replace a file. Edit it there, or leave it out.`,
    };
  }
  if (!plan.files.length) {
    return { title, files: [], refusal: `Every file is in ${place.label} already, where the game loads it. Edit it there.` };
  }
  return {
    title,
    files: plan.files.map(({ uri }) => ({ path: context.describeFile(uri).address, change: 'create' })),
    notes: [`Copied from the copies the game loads now, into ${place.kind === 'folder' ? 'the mod folder' : 'the mod archive'} ${place.label}.`],
    copies: plan.files.map(({ copy }) => copy),
    target: place,
  };
};

const copyToMod = defineAgentTool<CopyToModInput>({
  name: 'bigfs_copyToMod',
  displayName: 'Copy Game Files to Mod',
  toolReferenceName: 'bigfsCopyToMod',
  userDescription: 'Copies the files the game loads into your mod folder or mod archive, as Copy to Mod does. Asks first.',
  modelDescription:
    'Copies the copies the game currently loads of files (by game path, e.g. "data/ini/object/gondor/gondorfighter.ini", or a folder for every file below it) into a mod folder or a mod archive at the same paths, where they override the game\'s copies and can be edited. ' +
    'Use it to override whole files such as textures or models; bigfs_editIni copies an INI file by itself before editing it. ' +
    'It never replaces a file the place holds, and never writes into a game install or an archive the game ships. dryRun=true lists the files it would create; a real run asks the user first. Returns the files written, the check of the INI files among them and the change id for bigfs_revertChange.',
  tags: ['bigfs', 'archives', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      paths: {
        type: 'array',
        description: 'Game paths of files or folders, e.g. ["data/ini/weapon.ini"]. Find them with bigfs_findDefinition or bigfs_listGameFiles.',
        items: { type: 'string', minLength: 1, maxLength: 400 },
        minItems: 1,
        maxItems: COPY_PATH_MAX,
      },
      target: TARGET_INPUT,
      dryRun: DRY_RUN_INPUT,
    },
    required: ['paths'],
    additionalProperties: false,
  },
  isReadOnly: false,
  narrowHint: 'Copy fewer paths at a time.',
  describeInvocation: ({ paths, dryRun }) =>
    dryRun
      ? l10n.t('Planning a copy of {0} into the mod', paths.join(', '))
      : l10n.t('Copying {0} into the mod', paths.join(', ')),
  planChanges: (input, context) => planCopyToMod(context, input),
  run: async (input, context, token) => {
    const plan = await planCopyToMod(context, input);

    if (input.dryRun) {
      return formatDryRun(plan);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }
    if (!plan.copies || !plan.target) {
      throw new AgentToolError(`Nothing copied: ${plan.refusal}`);
    }

    const { copies, target } = plan;
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_copyToMod' }, plan.files, async () =>
      (await context.writeCopies(copies, target))?.map((uri, at): TouchedFile => ({ uri, change: 'create', from: context.getRefUri(copies[at].source) })),
    );

    if (!recorded) {
      throw new AgentToolError(`Nothing copied: a file appeared in ${target.label} meanwhile, and the tools never replace one.`);
    }

    const written = recorded.files.map(({ uri }) => uri);

    return {
      text: [
        `Copied ${written.length} ${written.length === 1 ? 'file' : 'files'} into ${target.label}; each now overrides the game's copy:`,
        ...written.slice(0, 50).map((uri) => `  ${context.describeFile(uri).address}`),
        formatMoreLine(Math.min(50, written.length), written.length, ''),
        'Change INI definitions in them with bigfs_editIni.',
      ]
        .filter(Boolean)
        .join('\n'),
      files: recorded.files,
      changeId: recorded.changeId,
    };
  },
});

const writeTargets = defineAgentTool<{ keep?: string }>({
  name: 'bigfs_writeTargets',
  displayName: 'List Mod Write Targets',
  toolReferenceName: 'bigfsWriteTargets',
  userDescription: 'Lists the mod folders and mod archives bigFS may write into, and which one is kept.',
  modelDescription:
    'Lists the places the writing bigfs tools may write into: every mod folder of the workspace, then every mod archive (.big) that did not come with the game, in the order the game ranks them, marking the one kept for the workspace. ' +
    'The writing tools take one of these names as target, and default to the kept one. keep=<name> makes that place the kept one, which the object graph editor writes into too; it writes no file. Game installs and the archives a game ships are never listed.',
  tags: ['bigfs', 'archives', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      keep: { type: 'string', description: 'A place to keep for the workspace, by the name this tool lists (or its path).', maxLength: 1000 },
    },
    additionalProperties: false,
  },
  isReadOnly: true,
  changesWorkspaceState: true,
  narrowHint: '',
  describeInvocation: ({ keep }) => (keep ? l10n.t('Keeping {0} as the place to write', keep) : l10n.t('Listing the places to write')),
  run: async ({ keep }, context) => {
    if (keep) {
      const place = resolveToolTarget(context, keep);

      await context.keepWriteTarget({ kind: place.kind, fsPath: place.fsPath });
    }

    const targets = context.listWriteTargets();

    if (!targets.length) {
      resolveToolTarget(context);
    }
    return [
      `Places to write (${targets.length}), the kept one first:`,
      ...targets.map(
        (place) =>
          `- ${place.label}: ${place.kind === 'folder' ? 'mod folder' : 'mod archive'} of ${place.source.label}${place.isKept ? ' (kept: the default target)' : ''}\n  path: ${place.fsPath}`,
      ),
      targets.some(({ isKept }) => isKept) ? '' : 'None is kept: the writing tools default to the first mod folder.',
    ]
      .filter(Boolean)
      .join('\n');
  },
});

type NewObjectChange = Omit<IniEditInput, 'kind' | 'name' | 'file'>;

interface NewObjectInput {
  source: string;
  name: string;
  mode: 'inherit' | 'copy';
  text: string;
  commandSet?: string;
  changes?: NewObjectChange[];
  target?: string;
  dryRun?: boolean;
}

const CHANGE_MAX = 30;

const CHANGE_ACTIONS = ['setFields', 'removeFields', 'addBlock', 'replaceBlock', 'removeBlock'];

const readChanges = (changes: readonly NewObjectChange[]): SageIniEdit[] | string => {
  const edits: SageIniEdit[] = [];

  for (const [at, change] of changes.entries()) {
    const edit = CHANGE_ACTIONS.includes(change.action) ? toSageIniEdit(change) : `${change.action} does not change the new object.`;

    if (typeof edit === 'string') {
      return `Change ${at + 1} (${change.action}): ${edit}`;
    }
    edits.push(edit);
  }
  return edits;
};

const describeChange = (edit: SageIniEdit): string =>
  `${edit.action}${'path' in edit && edit.path ? ` ${edit.path}` : ''}${edit.action === 'setFields' ? `: ${Object.entries(edit.fields).map(([key, value]) => `${key} = ${value}`).join(', ')}` : edit.action === 'removeFields' ? `: ${edit.fields.join(', ')}` : ''}`;

const applyChanges = (
  lines: readonly string[],
  schema: SageIniSchema,
  address: { keyword: string; name: string },
  edits: readonly SageIniEdit[],
  composed: readonly string[] | undefined,
  composedAddress: { keyword: string; name: string },
  isFragment: boolean,
): { lines: string[] } | { problem: string } => {
  let current = [...lines];

  for (const [at, edit] of edits.entries()) {
    let result = applySageIniEdit(current, schema, address, edit, { isFragment });
    const top = 'path' in edit ? edit.path?.split('>')[0].trim() : undefined;

    if ('problem' in result && composed && top) {
      const parsed = parseSageIni([...composed], schema);
      const source = findDefinitionBlock(parsed, composedAddress);
      const tagged = source?.children.find((child) => child.moduleTag?.toLowerCase() === top.toLowerCase() || child.keyword.toLowerCase() === top.split(/\s+/)[0].toLowerCase());

      if (tagged?.moduleTag) {
        const copied = applySageIniEdit(current, schema, address, { action: 'addBlock', text: composed.slice(tagged.startLine, tagged.endLine + 1).join('\n') }, { isFragment });

        result = 'lines' in copied ? applySageIniEdit(copied.lines, schema, address, edit, { isFragment }) : copied;
      }
    }
    if ('problem' in result) {
      return { problem: `Change ${at + 1} (${describeChange(edit)}): ${result.problem}` };
    }
    current = result.lines;
  }
  return { lines: current };
};

const readComposedSource = async (context: AgentToolContext, source: string, from: Uri): Promise<{ lines: string[]; keyword: string } | undefined> => {
  const winner = context.index.findDefinitions('Object', source, from)[0];
  const composed = winner && (await context.composeEffectiveObject(winner.uri, winner.line));

  return composed === undefined ? undefined : { lines: composed.split(/\r?\n/), keyword: winner.keyword };
};

const planNewObject = async (
  context: AgentToolContext,
  input: NewObjectInput,
  token: CancellationToken,
): Promise<PlannedChanges & { folder?: string; edits?: SageIniEdit[] }> => {
  const title = l10n.t('Create {0} from {1}', input.name, input.source);

  if (!NAME_PATTERN.test(input.name)) {
    return { title, files: [], refusal: `"${input.name}" is not one word of letters, digits and _.` };
  }

  const edits = readChanges(input.changes ?? []);

  if (typeof edits === 'string') {
    return { title, files: [], refusal: edits };
  }

  const folders = context.listWriteTargets().filter(({ kind }) => kind === 'folder');
  const place = input.target ? resolveToolTarget(context, input.target) : (folders.find(({ isKept }) => isKept) ?? folders[0] ?? resolveToolTarget(context));

  if (place.kind !== 'folder') {
    return { title, files: [], refusal: `${place.label} is an archive; a new object goes into a mod folder. Give a folder as target.` };
  }

  const read = resolveToolFolder(context, place.source.baseUri.fsPath);

  await waitForIndex(context, token);
  if (context.index.findDefinitions('Object', input.name, read.from).length) {
    return { title, files: [], refusal: `${input.name} exists already in the load order of ${read.source.label}. Choose another name.` };
  }
  if (!context.index.findDefinitions('Object', input.source, read.from).length) {
    return { title, files: [], refusal: `No object ${input.source} in the load order of ${read.source.label}. Find one with bigfs_listDefinitions kind=Object.` };
  }
  if (edits.length) {
    const composed = await readComposedSource(context, input.source, read.from);
    const address = { keyword: composed?.keyword ?? 'Object', name: input.source };
    const tried = composed && applyChanges(composed.lines, await context.getSchema(), address, edits, undefined, address, false);

    if (tried && 'problem' in tried) {
      return { title, files: [], refusal: `${tried.problem} (tried on ${input.source} as the game composes it)` };
    }
  }

  const answer = await context.runNewObject({ ...input, folder: place.fsPath, dryRun: true });

  if (!answer) {
    return { title, files: [], refusal: 'The new object wizard gave no plan.' };
  }
  if ('error' in answer) {
    return { title, files: [], refusal: answer.error };
  }
  return {
    title,
    files: answer.files.map(({ uri, change }) => ({ path: context.describeFile(uri).address, change, uri })),
    notes: [
      ...answer.left.map((left) => `Left to do by hand: ${left}`),
      ...(edits.length ? [`Then changes ${input.name}: ${edits.map(describeChange).join('; ')}.`] : []),
    ],
    folder: place.fsPath,
    edits,
  };
};

const findNewObjectFile = async (
  context: AgentToolContext,
  schema: SageIniSchema,
  files: readonly { uri: Uri }[],
  name: string,
): Promise<{ uri: Uri; lines: string[]; eol: string; keyword: string } | undefined> => {
  for (const { uri } of files.filter((file) => /\.ini$/i.test(file.uri.path))) {
    const text = await context.readText(uri).catch(() => '');
    const lines = text.split(/\r?\n/);
    const block = findDefinitionBlock(parseSageIni(lines, schema, { isFragment: isFragmentPath(uri.path) }), { keyword: 'Object', name });

    if (block) {
      return { uri, lines, eol: text.includes('\r\n') ? '\r\n' : '\n', keyword: block.keyword };
    }
  }
  return undefined;
};

const newObject = defineAgentTool<NewObjectInput>({
  name: 'bigfs_newObject',
  displayName: 'New Unit, Hero or Building',
  toolReferenceName: 'bigfsNewObject',
  userDescription: "Creates a new object from an existing one, with its build button and name, as bigFS's wizard does. Asks first.",
  modelDescription:
    'Creates a new unit, hero or building in a mod from an existing object, as bigFS\'s "New Unit, Hero or Building" wizard does: the object (a ChildObject that inherits, or a full copy), a copy of the button that builds the original placed in the chosen command set, and the name players see in a string table. ' +
    'changes edits the new object in the same call, as bigfs_editIni edits do (setFields, removeFields, addBlock, replaceBlock, removeBlock with a block path), e.g. [{"action":"setFields","fields":{"BuildCost":"450","SelectPortrait":"MyPortrait"}},{"action":"setFields","path":"Body","fields":{"MaxHealth":"300"}}]; in a ChildObject a path into an inherited module copies that module first. ' +
    'Game files are never changed: what cannot be written in the mod is returned as a list of what is left to do. dryRun=true lists every file it would create or change and tries the changes on the source; a real run asks the user first. The answer ends with the check of the files written and the change id for bigfs_revertChange.',
  tags: ['bigfs', 'sage-ini', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string', description: 'Name of the existing Object to start from.', minLength: 1, maxLength: 200 },
      name: { type: 'string', description: 'Name of the new object: one word of letters, digits and _.', minLength: 1, maxLength: 200 },
      mode: { type: 'string', description: '"inherit" writes a ChildObject holding only what differs; "copy" writes a full independent copy.', enum: ['inherit', 'copy'] },
      text: { type: 'string', description: 'The name players see in the game.', minLength: 1, maxLength: 200 },
      commandSet: { type: 'string', description: 'CommandSet whose button builds the original, to add the new button to. Leave out for no build button. bigfs_findReferences on the source shows the buttons and sets.', maxLength: 200 },
      changes: {
        type: 'array',
        description: 'Edits of the new object once written, in order: each an editIni edit without kind, name or file.',
        items: {
          type: 'object',
          properties: {
            action: { ...INI_EDIT_ITEM.properties.action, description: 'setFields (fields), removeFields (remove), addBlock (text), replaceBlock (path, text) or removeBlock (path).', enum: CHANGE_ACTIONS },
            path: INI_EDIT_ITEM.properties.path,
            fields: INI_EDIT_ITEM.properties.fields,
            remove: INI_EDIT_ITEM.properties.remove,
            text: INI_EDIT_ITEM.properties.text,
          },
          required: ['action'],
          additionalProperties: false,
        },
        minItems: 1,
        maxItems: CHANGE_MAX,
      },
      target: { ...TARGET_INPUT, description: 'Mod folder the new object goes into, by the name bigfs_writeTargets lists. Default: the kept place when it is a folder, else the first mod folder.' },
      dryRun: DRY_RUN_INPUT,
    },
    required: ['source', 'name', 'mode', 'text'],
    additionalProperties: false,
  },
  isReadOnly: false,
  isDestructive: true,
  narrowHint: '',
  describeInvocation: ({ name, source, dryRun }) =>
    dryRun ? l10n.t('Planning {0} from {1}', name, source) : l10n.t('Creating {0} from {1}', name, source),
  planChanges: (input, context, token) => planNewObject(context, input, token),
  run: async (input, context, token) => {
    const plan = await planNewObject(context, input, token);

    if (input.dryRun) {
      return formatDryRun(plan);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }
    if (plan.refusal || !plan.folder) {
      throw new AgentToolError(`Nothing created: ${plan.refusal}`);
    }

    const folder = plan.folder;
    const edits = plan.edits ?? [];
    let answer = undefined as NewObjectAnswer | undefined;
    let changeProblem = undefined as string | undefined;
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_newObject' }, plan.files, async () => {
      answer = await context.runNewObject({ ...input, folder, dryRun: false });
      if (!answer || 'error' in answer) {
        return undefined;
      }

      const touched = answer.files.map(({ uri, change }): TouchedFile => ({ uri, change }));

      if (!edits.length) {
        return touched;
      }

      const schema = await context.getSchema();
      const file = await findNewObjectFile(context, schema, answer.files, input.name);

      if (!file) {
        changeProblem = `${input.name} was not found in the files written.`;
        return touched;
      }

      const read = resolveToolFolder(context, folder);
      const composed = input.mode === 'inherit' ? await readComposedSource(context, input.source, read.from) : undefined;
      const changed = applyChanges(
        file.lines,
        schema,
        { keyword: file.keyword, name: input.name },
        edits,
        composed?.lines,
        { keyword: composed?.keyword ?? 'Object', name: input.source },
        isFragmentPath(file.uri.path),
      );

      if ('problem' in changed) {
        changeProblem = changed.problem;
      } else if (!(await context.writeFileStates([{ uri: file.uri, state: { text: changed.lines.join(file.eol) } }], plan.title))) {
        changeProblem = 'the editor refused the change.';
      }
      return touched;
    });

    if (!answer) {
      throw new AgentToolError('Nothing created: the new object wizard stopped.');
    }
    if ('error' in answer) {
      throw new AgentToolError(`Nothing created: ${answer.error}`);
    }
    return {
      text: [
        `Created ${input.name} from ${input.source}. Files written (edits to loose files go through the editor and may be unsaved: save all before testing in game):`,
        ...answer.files.map(({ uri, change }) => `  ${formatChange({ path: context.describeFile(uri).address, change })}`),
        ...(edits.length ? [changeProblem ? `The changes were not applied: ${changeProblem} Make them with bigfs_editIni.` : `Changes applied: ${edits.map(describeChange).join('; ')}.`] : []),
        ...(answer.left.length ? ['Left to do by hand:', ...answer.left.map((left) => `  - ${left}`)] : ['Nothing is left to do by hand.']),
        `Read it back with bigfs_readDefinition name=${input.name} effective=true.`,
      ].join('\n'),
      files: recorded?.files,
      changeId: recorded?.changeId,
    };
  },
});

export const WRITE_TOOLS = [writeTargets, copyToMod, newObject];
