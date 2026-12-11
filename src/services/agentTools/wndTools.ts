import type { CancellationToken, Uri } from 'vscode';
import { l10n } from '../../core/l10n';
import { applyWndEdits } from '../../formats/wnd/applyWndEdits';
import type { WndEdit } from '../../formats/wnd/applyWndEdits';
import { findGameNode, indexByName } from '../../game/install/gameView';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentToolContext, AgentWriteTarget, PlannedChanges, TouchedFile } from './agentTool';
import { recordChange } from './changeJournal';
import { formatChange, formatDryRun } from './formatToolResult';
import { DRY_RUN_INPUT, TARGET_INPUT, resolveToolFolder, resolveToolTarget } from './resolveToolFolder';
import { CANCELLED } from './waitForIndex';

const EDIT_MAX = 50;

const ACTIONS = ['setFields', 'removeFields', 'moveWindow', 'replaceWindow', 'addWindow', 'removeWindow'] as const;

interface WndEditInput {
  action: (typeof ACTIONS)[number];
  window?: string;
  parent?: string;
  fields?: Record<string, unknown>;
  keys?: string[];
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
}

interface EditWndInput {
  layout: string;
  edits: WndEditInput[];
  target?: string;
  dryRun?: boolean;
}

interface WndEditPlan extends PlannedChanges {
  write?: { uri: Uri; change: 'create' | 'change'; text: string; from?: Uri };
  target?: AgentWriteTarget;
}

const toWndEdit = (edit: WndEditInput): WndEdit | string => {
  const needs = (...fields: (keyof WndEditInput)[]) => {
    const missing = fields.filter((field) => edit[field] === undefined);

    return missing.length ? `${edit.action} needs ${missing.join(', ')}.` : undefined;
  };

  switch (edit.action) {
    case 'setFields': {
      const entries = Object.entries(edit.fields ?? {});
      const wrong = entries.find(([, value]) => typeof value !== 'string' && typeof value !== 'number');

      return (
        needs('window', 'fields') ??
        (!entries.length ? 'setFields needs fields, e.g. {"TEXT": "GUI:MyLabel"}.' : undefined) ??
        (wrong ? `The value of ${wrong[0]} must be text or a number.` : undefined) ?? {
          action: 'setFields',
          window: edit.window!,
          fields: Object.fromEntries(entries.map(([key, value]) => [key, String(value)])),
        }
      );
    }
    case 'removeFields':
      return needs('window', 'keys') ?? { action: 'removeFields', window: edit.window!, keys: edit.keys! };
    case 'moveWindow':
      return needs('window', 'x', 'y') ?? { action: 'moveWindow', window: edit.window!, x: edit.x!, y: edit.y!, width: edit.width, height: edit.height };
    case 'replaceWindow':
      return needs('window', 'text') ?? { action: 'replaceWindow', window: edit.window!, text: edit.text! };
    case 'addWindow':
      return needs('text') ?? { action: 'addWindow', parent: edit.parent, text: edit.text! };
    case 'removeWindow':
      return needs('window') ?? { action: 'removeWindow', window: edit.window! };
  }
};

const planWndEdit = async (context: AgentToolContext, input: EditWndInput): Promise<WndEditPlan> => {
  const place = resolveToolTarget(context, input.target);
  const title = l10n.t('Edit WND layout {0} in {1}', input.layout, place.label);
  const refuse = (refusal: string): WndEditPlan => ({ title, files: [], refusal });
  const edits: WndEdit[] = [];

  for (const [at, edit] of input.edits.entries()) {
    const read = toWndEdit(edit);

    if (typeof read === 'string') {
      return refuse(`Edit ${at + 1} (${edit.action}): ${read}`);
    }
    edits.push(read);
  }

  const folder = resolveToolFolder(context, place.source.baseUri.fsPath);
  const root = await context.getGameRoot(folder.from);
  const clean = input.layout.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/(\.wnd)?$/i, '.wnd');
  const node = clean.includes('/') ? findGameNode(root, clean) : indexByName(root).get(clean.toLowerCase());
  const winner = node?.winner;

  if (!winner) {
    return refuse(`No layout "${clean}" in the load order of ${place.label}. bigfs_listGameFiles path="*.wnd" lists them.`);
  }

  const winnerUri = context.getRefUri(winner.ref);
  const isInPlace = context.describeFile(winnerUri).sourceId === place.source.id;
  const planned = isInPlace ? undefined : await context.planCopies([{ gamePath: winner.entryPath, source: winner.ref }], place);

  if (planned?.existing.length) {
    return refuse(`${place.label} holds ${winner.entryPath} already, but the game loads another copy (${context.describeFile(winnerUri).container}); edit that one, or choose another target.`);
  }

  const uri = isInPlace ? winnerUri : planned?.files[0]?.uri;

  if (!uri) {
    return refuse(`${winner.entryPath} has no place in ${place.label}.`);
  }

  const before = await context.readText(winnerUri);
  const result = applyWndEdits(before, edits);

  if ('problem' in result) {
    return refuse(result.problem);
  }
  if (result.text === before) {
    return refuse('The edits change nothing: the layout already holds every value.');
  }
  return {
    title,
    files: [{ path: context.describeFile(uri).address, change: isInPlace ? 'change' : 'create', uri, before, after: result.text }],
    notes: [
      ...(isInPlace ? [] : [`${winner.entryPath} is copied from ${context.describeFile(winnerUri).container} into ${place.label} first, where it replaces the game's layout, then edited.`]),
      ...result.notes,
      'Read back: the layout parses as the engine\'s reader reads it, with no new problem.',
    ],
    write: { uri, change: isInPlace ? 'change' : 'create', text: result.text, from: isInPlace ? undefined : winnerUri },
    target: place,
  };
};

const WND_EDIT_ITEM = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      description:
        'setFields (window, fields), removeFields (window, keys), moveWindow (window, x, y; width, height), replaceWindow (window, text), addWindow (text; parent, else a top window), removeWindow (window).',
      enum: ACTIONS,
    },
    window: { type: 'string', description: 'The window: its whole NAME ("MyMenu.wnd:ButtonOk") or the part after the colon ("ButtonOk").', minLength: 1, maxLength: 300 },
    parent: { type: 'string', description: 'addWindow: the window the new one becomes the last child of.', minLength: 1, maxLength: 300 },
    fields: {
      type: 'object',
      description:
        'setFields: each key and its value as written after "=", without the ";", e.g. {"TEXT": "GUI:MyLabel", "SYSTEMCALLBACK": "MyMenuSystem", "STATUS": "ENABLED+IMAGE", "ENABLEDDRAWDATA": "IMAGE: MyImage, COLOR: 255 255 255 255, BORDERCOLOR: 0 0 0 0"}. NAME, TEXT, TOOLTIPTEXT and callbacks are quoted for you.',
      properties: {},
    },
    keys: { type: 'array', description: 'removeFields: the keys.', items: { type: 'string', minLength: 1, maxLength: 100 }, minItems: 1, maxItems: 50 },
    x: { type: 'number', description: 'moveWindow: new left edge, in the layout\'s creation resolution.' },
    y: { type: 'number', description: 'moveWindow: new top edge.' },
    width: { type: 'number', description: 'moveWindow: new width; kept when left out.', minimum: 1 },
    height: { type: 'number', description: 'moveWindow: new height; kept when left out.', minimum: 1 },
    text: { type: 'string', description: 'replaceWindow and addWindow: one whole WINDOW … END block.', minLength: 1, maxLength: 20_000 },
  },
  required: ['action'],
  additionalProperties: false,
} as const;

const editWnd = defineAgentTool<EditWndInput>({
  name: 'bigfs_editWnd',
  displayName: 'Edit WND Layout',
  toolReferenceName: 'bigfsEditWnd',
  userDescription: 'Changes a WND window layout in your mod: fields, positions, windows added, replaced or removed, checked before it is written. Undoable; asks first.',
  modelDescription:
    'Edits a WND window layout in a mod by window name, never by line: setFields (TEXT, TOOLTIPTEXT, callbacks, STATUS, FONT, *DRAWDATA images and any window key), removeFields, moveWindow (writes SCREENRECT, children move along), replaceWindow, addWindow, removeWindow. ' +
    'Values are checked against the keys, window types and STATUS/STYLE flags the engine reads; the result is parsed again and a call that leaves a problem the layout did not hold is refused, writing nothing. ' +
    'A layout the target does not hold is copied into it at the same path first; the game\'s files are never written. Up to 50 edits in one call, applied in order. ' +
    'dryRun=true returns the diff, writing nothing; a real run asks the user first and is undone with Ctrl+Z or bigfs_revertChange.',
  tags: ['bigfs', 'wnd', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      layout: { type: 'string', description: 'The layout: a file name ("mymenu.wnd", "mymenu") or a game path.', minLength: 1, maxLength: 400 },
      edits: { type: 'array', description: 'The edits, applied in order.', items: WND_EDIT_ITEM, minItems: 1, maxItems: EDIT_MAX },
      target: TARGET_INPUT,
      dryRun: DRY_RUN_INPUT,
    },
    required: ['layout', 'edits'],
    additionalProperties: false,
  },
  isReadOnly: false,
  isDestructive: true,
  narrowHint: 'Make fewer edits per call.',
  describeInvocation: ({ layout, dryRun }) => (dryRun ? l10n.t('Planning an edit of the WND layout {0}', layout) : l10n.t('Editing the WND layout {0}', layout)),
  planChanges: (input, context) => planWndEdit(context, input),
  run: async (input, context, token: CancellationToken) => {
    const plan = await planWndEdit(context, input);

    if (input.dryRun) {
      return formatDryRun(plan);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }
    if (!plan.write || !plan.target) {
      throw new AgentToolError(`Nothing written: ${plan.refusal}`);
    }

    const write = plan.write;
    const touched: TouchedFile[] = [{ uri: write.uri, change: write.change, from: write.from }];
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_editWnd' }, plan.files, async () =>
      (await context.writeFileStates([{ uri: write.uri, state: { text: write.text } }], plan.title)) ? touched : undefined,
    );

    if (!recorded) {
      throw new AgentToolError('Nothing written: the editor refused the change, or a file changed meanwhile. Read it again and retry.');
    }
    return {
      text: [
        `Edited ${plan.target.label}: ${input.edits.length} ${input.edits.length === 1 ? 'edit' : 'edits'} (Ctrl+Z in the editor undoes it):`,
        ...plan.files.map((file) => `  ${formatChange(file)}`),
        ...(plan.notes ?? []),
      ].join('\n'),
      files: recorded.files,
      changeId: recorded.changeId,
    };
  },
});

export const WND_TOOLS = [editWnd];
