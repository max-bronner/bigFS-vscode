import type { CancellationToken, Uri } from 'vscode';
import { describeError } from '../../core/errors';
import { l10n } from '../../core/l10n';
import { decodeWindows1252 } from '../../core/windows1252';
import { parseDat } from '../../formats/apt/aptGeometry';
import { checkMovie } from '../../formats/apt/aptIntegrity';
import type { Problem } from '../../formats/apt/aptIntegrity';
import { parseAptMovie, parseConst } from '../../formats/apt/aptMovie';
import { getImageTextures } from '../../formats/apt/aptTextureUses';
import { movieToText } from '../../formats/apt/text/fromMovie';
import { createScriptReader } from '../../formats/apt/text/movieText';
import { parseMovieText } from '../../formats/apt/text/parser';
import { printMovieText } from '../../formats/apt/text/printer';
import { saveMovieText } from '../../formats/apt/text/save/saveMovieText';
import { TextSaveError } from '../../formats/apt/text/save/textSaveError';
import { AddressedEditError, applyAddressedAptEdit } from '../../formats/apt/writer/applyAddressedAptEdit';
import type { AddressedAptEdit } from '../../formats/apt/writer/applyAddressedAptEdit';
import { AptImage } from '../../formats/apt/writer/aptImage';
import { findGameNode } from '../../game/install/gameView';
import type { GameViewNode } from '../archives/gameViewModel';
import type { ModCopy } from '../archives/modCopies';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentToolContext, AgentWriteTarget, PlannedChanges, PlannedFile, TouchedFile } from './agentTool';
import { recordChange } from './changeJournal';
import { createGameMovieAccess, findMovieFiles } from './findMovieFiles';
import type { MovieFiles } from './findMovieFiles';
import { formatChange, formatDryRun } from './formatToolResult';
import { DRY_RUN_INPUT, TARGET_INPUT, resolveToolFolder, resolveToolTarget } from './resolveToolFolder';
import { CANCELLED } from './waitForIndex';

const EDIT_MAX = 50;

const TEXT_EDIT_MAX = 20;

const TEXT_EDIT_LENGTH = 50_000;

const QUOTED_LINES = 1;

const KINDS = [
  'setText',
  'setPlacement',
  'placeObject',
  'removeObject',
  'setButtonRecord',
  'addFrameLabel',
  'renameFrameLabel',
  'removeFrameLabel',
  'motion',
  'setConstant',
] as const;

const REQUIRED: Record<(typeof KINDS)[number], readonly string[]> = {
  setText: ['character'],
  setPlacement: ['frame', 'depth'],
  placeObject: ['frame', 'depth', 'character'],
  removeObject: ['frame', 'depth'],
  setButtonRecord: ['button', 'record'],
  addFrameLabel: ['frame', 'label'],
  renameFrameLabel: ['label', 'to'],
  removeFrameLabel: ['label'],
  motion: ['script'],
  setConstant: ['index'],
};

interface AptEditInput {
  kind: (typeof KINDS)[number];
  timeline?: number;
  frame?: number;
  depth?: number;
  character?: number;
  button?: number;
  record?: number;
  x?: number;
  y?: number;
  scaleX?: number;
  scaleY?: number;
  rotation?: number;
  alpha?: number;
  name?: string;
  text?: string;
  variable?: string;
  label?: string;
  to?: string;
  script?: string;
  index?: number;
  value?: string;
  number?: number;
}

interface TextEditInput {
  old: string;
  new: string;
}

interface EditAptInput {
  movie: string;
  edits?: AptEditInput[];
  textEdits?: TextEditInput[];
  target?: string;
  dryRun?: boolean;
}

interface MovieWrite {
  uri: Uri;
  change: 'create' | 'change';
  bytes: Uint8Array;
  from?: Uri;
}

interface AptEditPlan extends PlannedChanges {
  writes?: MovieWrite[];
  target?: AgentWriteTarget;
  movie?: string;
}

const toAddressedEdit = (edit: AptEditInput): AddressedAptEdit | string => {
  const missing = REQUIRED[edit.kind].filter((field) => edit[field as keyof AptEditInput] === undefined);

  if (missing.length) {
    return `${edit.kind} needs ${missing.join(', ')}.`;
  }

  const timeline = edit.timeline ?? 0;

  switch (edit.kind) {
    case 'setText':
      return { kind: 'setText', character: edit.character!, text: edit.text, variable: edit.variable };
    case 'setPlacement':
      return {
        kind: 'setPlacement',
        timeline,
        frame: edit.frame!,
        depth: edit.depth!,
        character: edit.character,
        x: edit.x,
        y: edit.y,
        scaleX: edit.scaleX,
        scaleY: edit.scaleY,
        rotation: edit.rotation,
        alpha: edit.alpha,
        name: edit.name,
      };
    case 'placeObject':
      return { kind: 'placeObject', timeline, frame: edit.frame!, depth: edit.depth!, character: edit.character!, x: edit.x, y: edit.y, name: edit.name };
    case 'removeObject':
      return { kind: 'removeObject', timeline, frame: edit.frame!, depth: edit.depth! };
    case 'setButtonRecord':
      return { kind: 'setButtonRecord', button: edit.button!, record: edit.record!, character: edit.character, x: edit.x, y: edit.y };
    case 'addFrameLabel':
      return { kind: 'addFrameLabel', timeline, frame: edit.frame!, label: edit.label! };
    case 'renameFrameLabel':
      return { kind: 'renameFrameLabel', timeline, label: edit.label!, to: edit.to! };
    case 'removeFrameLabel':
      return { kind: 'removeFrameLabel', timeline, label: edit.label! };
    case 'motion':
      return { kind: 'motion', timeline, script: edit.script! };
    case 'setConstant':
      return (edit.value === undefined) === (edit.number === undefined)
        ? 'setConstant needs value (a string) or number, one of them.'
        : { kind: 'setConstant', index: edit.index!, value: edit.value ?? edit.number! };
  }
};

const describeEdit = (edit: AptEditInput): string =>
  `${edit.kind}${Object.entries(edit)
    .filter(([key, value]) => key !== 'kind' && value !== undefined && key !== 'script')
    .map(([key, value]) => ` ${key}=${typeof value === 'string' ? JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value) : String(value)}`)
    .join('')}`;

const printMovie = (apt: Uint8Array, constBytes: Uint8Array, name: string) => {
  const constFile = parseConst(constBytes);
  const model = movieToText(apt, constBytes, createScriptReader(apt, constFile.items), { movie: parseAptMovie(apt, constFile.movieOffset), constFile });

  return { model, text: printMovieText(model, name) };
};

const quoteLines = (text: string, line: number): string =>
  text
    .split('\n')
    .slice(Math.max(0, line - QUOTED_LINES), line + QUOTED_LINES + 1)
    .map((each, at) => `  ${Math.max(0, line - QUOTED_LINES) + at + 1}: ${each}`)
    .join('\n');

const applyTextEdits = (apt: Uint8Array, constBytes: Uint8Array, printed: ReturnType<typeof printMovie>, edits: readonly TextEditInput[]): { apt: Uint8Array; constBytes: Uint8Array } | string => {
  let text = printed.text;

  for (const [at, edit] of edits.entries()) {
    const first = text.indexOf(edit.old);

    if (!edit.old || first < 0) {
      return `Text edit ${at + 1}: old is not in the movie's text form. Read it with bigfs_describeAsset kind=apt view=text and copy the lines exactly, indentation included.`;
    }
    if (text.indexOf(edit.old, first + 1) >= 0) {
      return `Text edit ${at + 1}: old occurs more than once; include more of the lines round it, such as the character or frame line above.`;
    }
    text = text.slice(0, first) + edit.new + text.slice(first + edit.old.length);
  }

  const parsed = parseMovieText(text);

  if (parsed.problems.length) {
    const [problem] = parsed.problems;

    return `The edited text does not read, line ${problem.line + 1}: ${problem.message}\n${quoteLines(text, problem.line)}${parsed.problems.length > 1 ? `\n(${parsed.problems.length - 1} more problems)` : ''}`;
  }
  try {
    const saved = saveMovieText(apt, constBytes, printed.model, parsed.movie);

    return { apt: saved.apt, constBytes: saved.constBytes };
  } catch (error) {
    return error instanceof TextSaveError
      ? `The edited text cannot be saved, line ${error.line + 1}: ${error.message}\n${quoteLines(text, error.line)}`
      : `The edited text cannot be saved: ${describeError(error)}`;
  }
};

const subtractProblems = (after: readonly Problem[], before: readonly Problem[]): Problem[] => {
  const left = new Map<string, number>();
  const key = ({ severity, message }: Problem) => `${severity}|${message}`;

  before.forEach((problem) => left.set(key(problem), (left.get(key(problem)) ?? 0) + 1));
  return after.filter((problem) => {
    const count = left.get(key(problem)) ?? 0;

    left.set(key(problem), count - 1);
    return count <= 0;
  });
};

const listMovieTextures = (files: MovieFiles, apt: Uint8Array, constBytes: Uint8Array, dat: Uint8Array | undefined): string[] => {
  if (!dat) {
    return [];
  }
  try {
    const movie = parseAptMovie(apt, parseConst(constBytes).movieOffset);

    return [...new Set(getImageTextures(files.name, movie.characters, parseDat(decodeWindows1252(dat))).values())].map((path) => (files.folder ? `${files.folder}/${path}` : path));
  } catch {
    return [];
  }
};

const planAptEdit = async (context: AgentToolContext, input: EditAptInput, token: CancellationToken): Promise<AptEditPlan> => {
  const place = resolveToolTarget(context, input.target);
  const edits = input.edits ?? [];
  const textEdits = input.textEdits ?? [];
  const title = l10n.t('Edit APT movie {0} in {1}', input.movie, place.label);
  const refuse = (refusal: string): AptEditPlan => ({ title, files: [], refusal });

  if (!edits.length === !textEdits.length) {
    return refuse('Give either edits (structured) or textEdits (replacements in the text form), not both and not neither.');
  }

  const folder = resolveToolFolder(context, place.source.baseUri.fsPath);
  const root = await context.getGameRoot(folder.from);
  const files = findMovieFiles(root, input.movie);

  if (!files) {
    return refuse(`No movie "${input.movie}" (.apt) in the load order of ${place.label}. bigfs_listGameFiles path="*.apt" lists the movies.`);
  }
  if (!files.constFile) {
    return refuse(`${files.stem}.apt has no ${files.name}.const beside it, which holds its entry point; the movie cannot be read.`);
  }

  const [apt, constBytes, dat] = await Promise.all([
    context.readGameFile(files.apt.winner!.ref),
    context.readGameFile(files.constFile.winner!.ref),
    files.dat ? context.readGameFile(files.dat.winner!.ref) : undefined,
  ]);

  if (!apt || !constBytes) {
    return refuse(`${files.stem}.apt or .const could not be read.`);
  }

  let printed: ReturnType<typeof printMovie>;

  try {
    printed = printMovie(apt, constBytes, files.name);
  } catch (error) {
    return refuse(`${files.stem}.apt does not read as an APT movie: ${describeError(error)}`);
  }

  let afterApt = apt;
  let afterConst = constBytes;
  const notes: string[] = [];

  if (edits.length) {
    const image = new AptImage(apt);
    const movieOffset = parseConst(constBytes).movieOffset;

    for (const [at, edit] of edits.entries()) {
      const addressed = toAddressedEdit(edit);

      if (typeof addressed === 'string') {
        return refuse(`Edit ${at + 1} (${edit.kind}): ${addressed}`);
      }
      try {
        const result = applyAddressedAptEdit(image, afterConst, movieOffset, addressed);

        afterConst = result.constBytes;
        notes.push(...result.notes);
      } catch (error) {
        return refuse(`Edit ${at + 1} (${describeEdit(edit)}): ${error instanceof AddressedEditError ? error.message : describeError(error)}`);
      }
    }
    afterApt = image.bytes;
  } else {
    const saved = applyTextEdits(apt, constBytes, printed, textEdits);

    if (typeof saved === 'string') {
      return refuse(saved);
    }
    afterApt = saved.apt;
    afterConst = saved.constBytes;
  }

  let afterText: string;

  try {
    afterText = printMovie(afterApt, afterConst, files.name).text;
  } catch (error) {
    return refuse(`The edited movie does not read back, so nothing is written: ${describeError(error)}`);
  }
  if (afterText === printed.text) {
    return refuse('The edits change nothing: the movie already holds every value.');
  }
  if (token.isCancellationRequested) {
    return refuse(CANCELLED);
  }

  const kept = new Map<string, Promise<Uint8Array | undefined>>();
  const constName = `${files.name}.const`.toLowerCase();
  const checked = await Promise.all([
    checkMovie(createGameMovieAccess(context, root, files, apt, new Map([[constName, constBytes]]), kept)),
    checkMovie(createGameMovieAccess(context, root, files, afterApt, new Map([[constName, afterConst]]), kept)),
  ]);
  const added = subtractProblems(checked[1], checked[0]);
  const errors = added.filter(({ severity }) => severity === 'error');

  if (errors.length) {
    return refuse(`The edit would break the movie in game (integrity check): ${errors.slice(0, 5).map(({ message }) => message).join('; ')}${errors.length > 5 ? `; … ${errors.length - 5} more` : ''}.`);
  }
  notes.push(...added.map(({ severity, message }) => `Check: ${severity}: ${message}`));

  const plan = await placeMovieFiles(context, root, place, files, { apt: afterApt, constBytes: afterConst }, listMovieTextures(files, apt, constBytes, dat));

  if (typeof plan === 'string') {
    return refuse(plan);
  }

  const [aptWrite, constWrite, ...copies] = plan;
  const planned: PlannedFile[] = [
    { path: context.describeFile(aptWrite.uri).address, change: aptWrite.change, uri: aptWrite.uri, before: printed.text, after: afterText },
    ...(constWrite.bytes === constBytes && constWrite.change === 'change' ? [] : [{ path: context.describeFile(constWrite.uri).address, change: constWrite.change, uri: constWrite.uri }]),
    ...copies.map((copy) => ({ path: context.describeFile(copy.uri).address, change: copy.change, uri: copy.uri })),
  ];
  const writes = [aptWrite, ...(constWrite.bytes === constBytes && constWrite.change === 'change' ? [] : [constWrite]), ...copies];

  if (aptWrite.from) {
    notes.unshift(`${files.stem}.apt is copied from ${context.describeFile(aptWrite.from).container} into ${place.label} first, with ${writes.length - 1} ${writes.length === 2 ? 'file' : 'files'} the editor reads beside it (.const, .dat, geometry, textures), where it replaces the game's movie, then edited.`);
  }
  return {
    title,
    files: planned,
    notes: [...notes, `Edits: ${edits.length ? edits.map(describeEdit).join('; ') : `${textEdits.length} text ${textEdits.length === 1 ? 'replacement' : 'replacements'}`}.`],
    writes,
    target: place,
    movie: files.stem,
  };
};

const placeMovieFiles = async (
  context: AgentToolContext,
  root: GameViewNode,
  place: AgentWriteTarget,
  files: MovieFiles,
  written: { apt: Uint8Array; constBytes: Uint8Array },
  textures: readonly string[],
): Promise<MovieWrite[] | string> => {
  const isInTarget = (node: GameViewNode) => context.describeFile(context.getRefUri(node.winner!.ref)).sourceId === place.source.id;
  const isCopied = !isInTarget(files.apt);
  const besides = isCopied
    ? [files.dat, ...files.geometry, ...textures.map((path) => findGameNode(root, path))].filter((node): node is GameViewNode => !!node?.winner)
    : [];
  const nodes = [files.apt, files.constFile!, ...besides];
  const toCopy = nodes.filter((node) => !isInTarget(node));
  const copies: ModCopy[] = toCopy.map((node) => ({ gamePath: node.winner!.entryPath, source: node.winner!.ref }));
  const planned = copies.length ? await context.planCopies(copies, place) : { files: [], existing: [] };

  if (planned.existing.length) {
    return `${place.label} holds ${planned.existing.slice(0, 3).join(', ')} already, but the game loads another copy; edit that one, or choose another target.`;
  }

  const writes: MovieWrite[] = [];

  for (const node of nodes) {
    const from = context.getRefUri(node.winner!.ref);
    const landing = toCopy.includes(node) ? planned.files.find(({ copy }) => copy.source === node.winner!.ref)?.uri : from;

    if (!landing) {
      return `${node.winner!.entryPath} has no place in ${place.label}.`;
    }

    const bytes = node === files.apt ? written.apt : node === files.constFile ? written.constBytes : await context.readGameFile(node.winner!.ref);

    if (!bytes) {
      return `${node.winner!.entryPath} could not be read to copy it.`;
    }
    writes.push({ uri: landing, change: landing === from ? 'change' : 'create', bytes, from: landing === from ? undefined : from });
  }
  return writes;
};

const APT_EDIT_ITEM = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      description:
        'setText (character; text and/or variable), setPlacement (frame, depth; any of character, x, y, scaleX, scaleY, rotation, alpha, name), placeObject (frame, depth, character; x, y, name), removeObject (frame, depth), setButtonRecord (button, record; character, x, y), addFrameLabel (frame, label), renameFrameLabel (label, to), removeFrameLabel (label), motion (script), setConstant (index; value or number).',
      enum: KINDS,
    },
    timeline: { type: 'integer', description: 'Timeline: 0 for the movie itself (default), else the id of a sprite.', minimum: 0 },
    frame: { type: 'integer', description: 'Frame of the timeline, from 0.', minimum: 0 },
    depth: { type: 'integer', description: 'Depth of the placement in its timeline.' },
    character: { type: 'integer', description: 'Character id: the edit text setText changes, or the character a placement or button record shows.', minimum: 0 },
    button: { type: 'integer', description: 'setButtonRecord: id of the button character.', minimum: 0 },
    record: { type: 'integer', description: 'setButtonRecord: index of the record in the button, from 0.', minimum: 0 },
    x: { type: 'number', description: 'Position in the parent timeline\'s units (pixels of the movie\'s screen at the root).' },
    y: { type: 'number', description: 'Position, y down.' },
    scaleX: { type: 'number', description: 'Horizontal scale, 1 is natural size.' },
    scaleY: { type: 'number', description: 'Vertical scale.' },
    rotation: { type: 'number', description: 'Rotation in degrees.' },
    alpha: { type: 'number', description: 'Opacity 0 to 1; 0 hides it while it keeps running.', minimum: 0, maximum: 1 },
    name: { type: 'string', description: 'Instance name scripts address the placement by; empty removes it.', maxLength: 200 },
    text: { type: 'string', description: 'setText: the literal text; "$KEY" shows the string table label APT:KEY (else KEY). Empty removes it.', maxLength: 4000 },
    variable: { type: 'string', description: 'setText: the variable the field shows, e.g. "_parent.buttonName"; empty removes the binding.', maxLength: 400 },
    label: { type: 'string', description: 'Frame label to add, rename or remove.', minLength: 1, maxLength: 200 },
    to: { type: 'string', description: 'renameFrameLabel: the new label.', minLength: 1, maxLength: 200 },
    script: {
      type: 'string',
      description: 'motion: motion script lines, e.g. "depth 3, frames 0-20: x 0 -> 120 easeOut; alpha 1 -> 0", "depth 5, frames 10-15: hide", "frames 30-40: retime 20".',
      minLength: 1,
      maxLength: 8000,
    },
    index: { type: 'integer', description: 'setConstant: index of the .const item.', minimum: 0 },
    value: { type: 'string', description: 'setConstant: the new string of a string item.', maxLength: 4000 },
    number: { type: 'number', description: 'setConstant: the new whole number of a number item; of a boolean (0 or 1), float or integer item, its new value, which keeps the type.' },
  },
  required: ['kind'],
  additionalProperties: false,
} as const;

const editApt = defineAgentTool<EditAptInput>({
  name: 'bigfs_editApt',
  displayName: 'Edit APT Movie',
  toolReferenceName: 'bigfsEditApt',
  userDescription: "Changes an APT movie in your mod: texts, placements, button pictures, frame labels, motion, constants or any part of its text form, checked before it is written. Undoable; asks first.",
  modelDescription:
    'Edits an APT interface movie (.apt with its .const) in a mod, through the APT editor\'s own edits. Two routes, one per call: ' +
    'edits = structured edits addressed by character id, timeline (0 = movie, else a sprite id), frame, depth and label (setText, setPlacement, placeObject, removeObject, setButtonRecord, addFrameLabel, renameFrameLabel, removeFrameLabel, motion, setConstant); ' +
    'textEdits = exact replacements {old, new} in the movie\'s text form (bigfs_describeAsset kind=apt view=text prints it), saved as the apt: text view saves it; use it for scripts (the ```as fences), new characters, records and anything else. ' +
    'Every call is checked: the result is read back, printed again, and run through the integrity check; a new error refuses the call and nothing is written, warnings are listed. ' +
    'A movie the target does not hold is copied into it first with the files the editor reads beside it (.const, .dat, <name>_geometry/*.ru, its textures); the game\'s files are never written. ' +
    'dryRun=true returns the diff of the text form, writing nothing; a real run asks the user first and is undone with Ctrl+Z or bigfs_revertChange.',
  tags: ['bigfs', 'apt', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      movie: { type: 'string', description: 'The movie: a file name ("mainmenu", "MainMenu.apt") or a game path.', minLength: 1, maxLength: 400 },
      edits: { type: 'array', description: 'Structured edits, applied in order.', items: APT_EDIT_ITEM, minItems: 1, maxItems: EDIT_MAX },
      textEdits: {
        type: 'array',
        description: 'Replacements in the text form, applied in order; each old must occur exactly once, indentation included.',
        items: {
          type: 'object',
          properties: {
            old: { type: 'string', description: 'Lines of the text form as printed now.', minLength: 1, maxLength: TEXT_EDIT_LENGTH },
            new: { type: 'string', description: 'What they become.', maxLength: TEXT_EDIT_LENGTH },
          },
          required: ['old', 'new'],
          additionalProperties: false,
        },
        minItems: 1,
        maxItems: TEXT_EDIT_MAX,
      },
      target: TARGET_INPUT,
      dryRun: DRY_RUN_INPUT,
    },
    required: ['movie'],
    additionalProperties: false,
  },
  isReadOnly: false,
  isDestructive: true,
  narrowHint: 'Make fewer edits per call.',
  describeInvocation: ({ movie, dryRun }) => (dryRun ? l10n.t('Planning an edit of the APT movie {0}', movie) : l10n.t('Editing the APT movie {0}', movie)),
  planChanges: (input, context, token) => planAptEdit(context, input, token),
  run: async (input, context, token) => {
    const plan = await planAptEdit(context, input, token);

    if (input.dryRun) {
      return formatDryRun({ ...plan, files: plan.files.slice(0, 3) }, plan.files.length > 3 ? [`… and ${plan.files.length - 3} more files copied unchanged beside the movie.`] : []);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }
    if (!plan.writes || !plan.target) {
      throw new AgentToolError(`Nothing written: ${plan.refusal}`);
    }

    const writes = plan.writes;
    const touched = writes.map((write): TouchedFile => ({ uri: write.uri, change: write.change, from: write.from }));
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_editApt' }, plan.files, async () =>
      (await context.writeFileStates(
        writes.map((write) => ({ uri: write.uri, state: { bytes: write.bytes } })),
        plan.title,
      ))
        ? touched
        : undefined,
    );

    if (!recorded) {
      throw new AgentToolError('Nothing written: the editor refused the change, or a file changed meanwhile. Read it again and retry.');
    }

    const created = plan.files.filter((file) => file.change === 'create').length;

    return {
      text: [
        `Edited ${plan.movie}.apt in ${plan.target.label} (Ctrl+Z in the editor undoes it); read back and checked:`,
        ...plan.files.slice(0, 2).map((file) => `  ${formatChange(file)}`),
        ...(plan.files.length > 2 ? [`  … and ${plan.files.length - 2} more files${created ? ' created as copies' : ''}.`] : []),
        ...(plan.notes ?? []).slice(0, -1),
      ].join('\n'),
      files: recorded.files,
      changeId: recorded.changeId,
    };
  },
});

export const APT_TOOLS = [editApt];
