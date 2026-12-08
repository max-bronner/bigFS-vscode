import type { CancellationToken } from 'vscode';
import { l10n } from '../../core/l10n';
import { findGameNode, getGameFiles } from '../../game/install/gameView';
import type { ModCopy } from '../archives/modCopies';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentToolContext, AgentWriteTarget, PlannedChanges } from './agentTool';
import { formatChange, formatDryRun, formatMoreLine } from './formatToolResult';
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
    'Use it before changing a file that comes from the game\'s archives; never edit the game\'s archives. Into a mod folder the copy is a loose file to edit with ordinary file edits. ' +
    'It never replaces a file the place holds, and never writes into a game install or an archive the game ships. dryRun=true lists the files it would create; a real run asks the user first. Returns the files written.',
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

    const written = await context.writeCopies(plan.copies, plan.target);

    if (!written) {
      throw new AgentToolError(`Nothing copied: a file appeared in ${plan.target.label} meanwhile, and the tools never replace one.`);
    }
    return [
      `Copied ${written.length} ${written.length === 1 ? 'file' : 'files'} into ${plan.target.label}; each now overrides the game's copy:`,
      ...written.slice(0, 50).map((uri) => `  ${context.describeFile(uri).address}`),
      formatMoreLine(Math.min(50, written.length), written.length, ''),
      plan.target.kind === 'folder'
        ? 'Edit them there with ordinary file edits, then run bigfs_checkIni on each INI file.'
        : 'Edit them through their bigfs: addresses, then run bigfs_checkIni on each INI file.',
    ]
      .filter(Boolean)
      .join('\n');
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

interface NewObjectInput {
  source: string;
  name: string;
  mode: 'inherit' | 'copy';
  text: string;
  commandSet?: string;
  target?: string;
  dryRun?: boolean;
}

const planNewObject = async (
  context: AgentToolContext,
  input: NewObjectInput,
  token: CancellationToken,
): Promise<PlannedChanges & { folder?: string }> => {
  const title = l10n.t('Create {0} from {1}', input.name, input.source);

  if (!NAME_PATTERN.test(input.name)) {
    return { title, files: [], refusal: `"${input.name}" is not one word of letters, digits and _.` };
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

  const answer = await context.runNewObject({ ...input, folder: place.fsPath, dryRun: true });

  if (!answer) {
    return { title, files: [], refusal: 'The new object wizard gave no plan.' };
  }
  if ('error' in answer) {
    return { title, files: [], refusal: answer.error };
  }
  return {
    title,
    files: answer.files.map(({ uri, change }) => ({ path: context.describeFile(uri).address, change })),
    notes: answer.left.map((left) => `Left to do by hand: ${left}`),
    folder: place.fsPath,
  };
};

const newObject = defineAgentTool<NewObjectInput>({
  name: 'bigfs_newObject',
  displayName: 'New Unit, Hero or Building',
  toolReferenceName: 'bigfsNewObject',
  userDescription: "Creates a new object from an existing one, with its build button and name, as bigFS's wizard does. Asks first.",
  modelDescription:
    'Creates a new unit, hero or building in a mod from an existing object, as bigFS\'s "New Unit, Hero or Building" wizard does: the object (a ChildObject that inherits, or a full copy), a copy of the button that builds the original placed in the chosen command set, and the name players see in a string table. ' +
    'Game files are never changed: what cannot be written in the mod is returned as a list of what is left to do. dryRun=true lists every file it would create or change; a real run asks the user first. ' +
    'Afterwards adjust the new object with ordinary edits (copy game files into the mod with bigfs_copyToMod first) and check with bigfs_checkIni.',
  tags: ['bigfs', 'sage-ini', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string', description: 'Name of the existing Object to start from.', minLength: 1, maxLength: 200 },
      name: { type: 'string', description: 'Name of the new object: one word of letters, digits and _.', minLength: 1, maxLength: 200 },
      mode: { type: 'string', description: '"inherit" writes a ChildObject holding only what differs; "copy" writes a full independent copy.', enum: ['inherit', 'copy'] },
      text: { type: 'string', description: 'The name players see in the game.', minLength: 1, maxLength: 200 },
      commandSet: { type: 'string', description: 'CommandSet whose button builds the original, to add the new button to. Leave out for no build button. bigfs_findReferences on the source shows the buttons and sets.', maxLength: 200 },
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

    const answer = await context.runNewObject({ ...input, folder: plan.folder, dryRun: false });

    if (!answer) {
      throw new AgentToolError('Nothing created: the new object wizard stopped.');
    }
    if ('error' in answer) {
      throw new AgentToolError(`Nothing created: ${answer.error}`);
    }
    return [
      `Created ${input.name} from ${input.source}. Files written (edits to loose files go through the editor and may be unsaved: save all before testing in game):`,
      ...answer.files.map(({ uri, change }) => `  ${formatChange({ path: context.describeFile(uri).address, change })}`),
      ...(answer.left.length ? ['Left to do by hand:', ...answer.left.map((left) => `  - ${left}`)] : ['Nothing is left to do by hand.']),
      `Read it back with bigfs_readDefinition name=${input.name} effective=true, and run bigfs_checkIni on the files.`,
    ].join('\n');
  },
});

export const WRITE_TOOLS = [writeTargets, copyToMod, newObject];
