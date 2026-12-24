import * as vscode from 'vscode';
import type { FileEdit } from '../../core/fileEdits';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { chainLineEdits, editLines, trimTrailingEmptyLines } from '../../core/lineEdit';
import type { LineEdit } from '../../core/lineEdit';
import { EFFECT_KEYWORDS, REFERENCE_KEYWORDS, buildComposedEffect, findEffectDefinition, getEffectDefinitionId, listDefinitionFields } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect, EffectDefinition, EffectDefinitionKind, EffectLookup } from '../../game/fx/composedEffect';
import { describeFlatForm, getEffectKeyword, planEffectEdit, planEffectWire, writeEffectTemplate } from '../../game/fx/composedEffectEdits';
import type { EffectAction, EffectContentAction, EffectPlanningFile, EffectWire } from '../../game/fx/composedEffectEdits';
import type { ObjectSnapshot, PlannedObjectEdit } from '../../game/objects/objectBlockEdits';
import { planDefinitionCopy } from '../../game/objects/planDefinitionCopy';
import { getGamePath } from '../archives/findFileVersions';
import { openModGame } from '../archives/modGame';
import type { ModGame } from '../archives/modGame';
import { writeModEdits } from '../archives/writeModEdits';
import type { WriteTarget } from '../archives/writeTargets';
import { confirmPlacement, pickWriteTarget, readOwnedFile } from '../definitions/copyDefinitionIntoMod';
import type { CopyOutcome, UnwrittenOutcome } from '../definitions/copyDefinitionIntoMod';
import { openEditedFile, toAppliedOutcome, writeFileEdits } from '../definitions/definitionEdits';
import type { DefinitionEditServices } from '../definitions/definitionEdits';
import type { FxDraft } from './fxDraft';
import { placeNewDefinition } from '../definitions/createDefinition';
import { getTargetPrefix } from '../definitions/writeTarget';
import { findWriteTarget } from '../archives/writeTargets';
import { createFxFiles } from './createFxFiles';
import type { FxFile, FxFiles } from './createFxFiles';
import { applyDraftAction, describeContentAction } from './draftEffect';
import type { DraftEffectContext } from './draftEffect';
import { NEW_DEFINITIONS_URI } from './fxDraft';

export const createEffectLookup = (
  services: Pick<DefinitionEditServices, 'archives' | 'index' | 'documents' | 'draft' | 'fxFiles'>,
  from: vscode.Uri,
): EffectLookup => {
  const { archives, index, draft } = services;
  const files = services.fxFiles ?? createFxFiles(services);

  const findNew = async (kind: EffectDefinitionKind, name: string) => {
    if (!draft?.has(NEW_DEFINITIONS_URI)) {
      return undefined;
    }

    const file = await files.read(vscode.Uri.parse(NEW_DEFINITIONS_URI));
    const header = EFFECT_KEYWORDS[kind].map((keyword) => file.findHeader(keyword, name)).find(Boolean);

    return (
      header && {
        file: {
          uri: NEW_DEFINITIONS_URI,
          path: '',
          isReadOnly: false,
          isNew: true,
          lines: file.lines,
          parsed: await file.parseAt(header.startLine),
        },
        line: header.startLine,
      }
    );
  };

  const describe = async (uri: vscode.Uri, file: FxFile, line: number) => ({
    file: {
      uri: uri.toString(),
      path: getGamePath(archives, uri) ?? uri.path,
      isReadOnly: archives.isReadOnlyUri(uri),
      lines: file.lines,
      parsed: await file.parseAt(line),
    },
    line,
  });

  const findSaved = async (kind: EffectDefinitionKind, name: string) => {
    for (const held of draft?.trackedUris ?? []) {
      if (held === NEW_DEFINITIONS_URI) {
        continue;
      }

      const uri = vscode.Uri.parse(held);
      const file = await files.read(uri).catch(() => undefined);
      const header = file && EFFECT_KEYWORDS[kind].map((keyword) => file.findHeader(keyword, name)).find(Boolean);

      if (header) {
        return describe(uri, file, header.startLine);
      }
    }
    return undefined;
  };

  return {
    async findDefinition(kind, name) {
      const made = await findNew(kind, name);

      if (made) {
        return made;
      }
      for (const keyword of EFFECT_KEYWORDS[kind]) {
        const [definition] = index.findDefinitions(keyword, name, from);
        const file: FxFile | undefined = definition && (await files.read(definition.uri).catch(() => undefined));

        if (file) {
          const isDrafted = draft?.has(definition.uri.toString());
          const line = isDrafted ? file.findHeader(keyword, name)?.startLine : definition.line;

          if (line === undefined) {
            continue;
          }

          return describe(definition.uri, file, line);
        }
      }
      return findSaved(kind, name);
    },
  isDefined(references, name) {
    const keywords = REFERENCE_KEYWORDS[references];

    return keywords && keywords.some((keyword) => index.findDefinitions(keyword, name, from).length > 0);
  },
  };
};

export const readComposedEffect = async (
  services: DefinitionEditServices,
  root: { kind: EffectDefinitionKind; name: string },
  from: vscode.Uri,
): Promise<BuiltComposedEffect | string> => {
  await services.index.whenReady();
  services.fxFiles?.expire();

  return (
    (await buildComposedEffect(root, createEffectLookup(services, from))) ??
    vscode.l10n.t('No {0} named {1} is defined', getEffectKeyword(root.kind), root.name)
  );
};

export interface EffectEditOutcome {
  outcome: CopyOutcome;
  rootName?: string;
  built?: BuiltComposedEffect | string;
}

export type CreatedOutcome = UnwrittenOutcome | (Extract<CopyOutcome, { kind: 'applied' }> & { name: string });

export interface EffectEditRequest {
  isAsking: boolean;
}

const refuse = (reason: string): UnwrittenOutcome => ({ kind: 'refused', reason });

const toUnwritten = (planned: Exclude<PlannedObjectEdit, { kind: 'edit' }>): UnwrittenOutcome =>
  planned.kind === 'stale' ? { kind: 'stale' } : refuse(planned.reason);

const holdsSnapshot = (lines: readonly string[], snapshot: ObjectSnapshot) =>
  snapshot.lines.every((line, at) => lines[snapshot.startLine + at] === line);

export interface OpenedDefinitionFile extends EffectPlanningFile {
  uri: vscode.Uri;
  version?: number;
  isReadOnly: boolean;
}

export const openDefinitionFile = async (services: DefinitionEditServices, uri: vscode.Uri, at?: ObjectSnapshot): Promise<OpenedDefinitionFile | undefined> => {
  if (at) {
    const isNew = uri.toString() === NEW_DEFINITIONS_URI;
    const isReadOnly = !isNew && services.archives.isReadOnlyUri(uri);
    const version = isReadOnly || isNew ? undefined : (await vscode.workspace.openTextDocument(uri)).version;
    const file = await (services.fxFiles ?? createFxFiles(services)).read(uri).catch(() => undefined);

    return file && { uri, ...(version === undefined ? {} : { version }), lines: file.lines, parsed: await file.parseAt(at.startLine), isReadOnly };
  }

  const file = await openFileAsWritten(services, uri);

  if (!file || !services.draft?.has(uri.toString())) {
    return file;
  }

  const lines = services.draft.apply(uri.toString(), file.lines);

  return { ...file, lines, parsed: parseSageIni(lines, await services.documents.getSchema()) };
};

const openFileAsWritten = async (services: DefinitionEditServices, uri: vscode.Uri): Promise<OpenedDefinitionFile | undefined> => {
  if (!services.archives.isReadOnlyUri(uri)) {
    const opened = await openEditedFile(services, uri);

    return { uri, version: opened.version, lines: opened.lines, parsed: opened.parsed, isReadOnly: false };
  }

  const file = await services.parses.getFile(uri);

  return file && { uri, lines: [...file.lines], parsed: file.parsed, isReadOnly: true };
};

const planOwnedEdit = async (
  services: DefinitionEditServices,
  mod: WriteTarget,
  game: ModGame,
  file: OpenedDefinitionFile,
  snapshot: ObjectSnapshot,
  edit: LineEdit,
): Promise<{ uri: string; lines: string[] } | UnwrittenOutcome> => {
  const owned = await readOwnedFile(services.archives, mod, game, file.uri);

  if (owned === 'stale' || (typeof owned !== 'string' && (owned.lines.length !== file.lines.length || !holdsSnapshot(owned.lines, snapshot)))) {
    return { kind: 'stale' };
  }
  if (typeof owned === 'string') {
    return refuse(owned);
  }
  return { uri: owned.uri, lines: editLines(owned.lines, edit) };
};

export const writeDefinitionEdit = async (
  services: DefinitionEditServices,
  file: OpenedDefinitionFile,
  snapshot: ObjectSnapshot,
  edit: LineEdit,
  definitionName: string,
  text: string,
  from: vscode.Uri,
  request: EffectEditRequest,
): Promise<CopyOutcome> => {
  if (!file.isReadOnly) {
    const edits: FileEdit[] = [{ kind: 'edit', uri: file.uri.toString(), version: file.version!, edit }];
    const written = await writeFileEdits(services, edits, text);

    return written === 'applied' ? toAppliedOutcome(edits, text) : written;
  }

  const picked = await pickWriteTarget(services, from, request.isAsking);

  if (!('mod' in picked)) {
    return picked;
  }

  const game = await openModGame(services, picked.mod);
  const entryPath = getGamePath(services.archives, file.uri);

  if (!entryPath) {
    return refuse(vscode.l10n.t('{0} is not at a path the game loads', file.uri.path));
  }

  const owned = await planOwnedEdit(services, picked.mod, game, file, snapshot, edit);

  if ('kind' in owned) {
    return owned;
  }
  if (request.isAsking && !(await confirmPlacement(game, entryPath, definitionName))) {
    return { kind: 'cancelled' };
  }

  const edits: FileEdit[] = [{ kind: 'create', uri: owned.uri, lines: trimTrailingEmptyLines(owned.lines) }];
  const written = await writeModEdits(services, picked.mod, edits, text, request.isAsking);

  return written === 'applied'
    ? { kind: 'applied', text, where: vscode.l10n.t("{0} (a new copy of the game's file)", entryPath), edits, flash: { uri: owned.uri, line: edit.line } }
    : written;
};

const createDefinedCheck = (services: DefinitionEditServices, from: vscode.Uri) => (kind: EffectDefinitionKind, name: string) =>
  EFFECT_KEYWORDS[kind].some((keyword) => services.index.findDefinitions(keyword, name, from).length > 0);

const applyContentAction = async (
  services: DefinitionEditServices,
  built: BuiltComposedEffect,
  action: EffectContentAction,
  from: vscode.Uri,
  request: EffectEditRequest,
): Promise<CopyOutcome> => {
  const definition = findEffectDefinition(built.effect, action.definition);
  const snapshot = definition && built.snapshots[definition.id];

  if (!definition || !snapshot) {
    return refuse(vscode.l10n.t('That definition is not part of the effect'));
  }

  const file = await openDefinitionFile(services, vscode.Uri.parse(definition.source.uri), snapshot);

  if (!file) {
    return { kind: 'stale' };
  }

  const planned = planEffectEdit(file, snapshot, action, createDefinedCheck(services, from));

  if (planned.kind !== 'edit') {
    return toUnwritten(planned);
  }

  return writeDefinitionEdit(services, file, snapshot, planned.edit, definition.name, describeContentAction(definition, action), from, request);
};

export const createDraftEffectContext = (services: DefinitionEditServices & { draft: FxDraft }, from: vscode.Uri): DraftEffectContext => {
  const { draft, index } = services;
  const files: FxFiles = services.fxFiles ?? createFxFiles(services);
  const mod = findWriteTarget(services.archives, services.targets, from);
  const isDefined = (kind: EffectDefinitionKind, name: string) =>
    EFFECT_KEYWORDS[kind].some((keyword) => draft.isNew(keyword, name) || index.findDefinitions(keyword, name, from).length > 0);

  return {
    draft,
    lookup: createEffectLookup(services, from),
    isDefined,
    isTaken: (name) => [...EFFECT_KEYWORDS.fxList, ...EFFECT_KEYWORDS.particleSystem].some((keyword) => draft.isNew(keyword, name) || index.findDefinitions(keyword, name).length > 0),
    prefix: mod ? getTargetPrefix(mod) : 'Mod',
    async openFile(uri, snapshot) {
      const file = await openDefinitionFile({ ...services, fxFiles: files }, vscode.Uri.parse(uri), snapshot);

      if (file && uri !== NEW_DEFINITIONS_URI && !draft.has(uri)) {
        draft.sync(uri, file.lines);
      }
      return file;
    },
  };
};

export interface NewDefinition {
  kind: EffectDefinitionKind;
  lines: readonly string[];
  suggestion: string;
  wire?: { definition: EffectDefinition; snapshot: ObjectSnapshot; place: EffectWire };
  label: (name: string) => string;
  describe: (name: string, where: string) => string;
  sourceUri?: vscode.Uri;
}

export const writeNewDefinition = async (
  services: DefinitionEditServices,
  from: vscode.Uri,
  given: string | undefined,
  request: EffectEditRequest,
  created: NewDefinition,
): Promise<CreatedOutcome> => {
  const keyword = getEffectKeyword(created.kind);
  const chosen = await placeNewDefinition(services, from, {
    namespace: keyword,
    keyword,
    name: given,
    isPicking: request.isAsking,
    title: created.label(created.suggestion),
    suggestion: created.suggestion,
    sourceUri: created.sourceUri,
  });

  if ('kind' in chosen) {
    return chosen;
  }

  const { mod, game, name, placement, isAsking } = chosen;
  let { target } = chosen;
  const extra: FileEdit[] = [];
  let wireEdit: { uri: string; edit: LineEdit; original: readonly string[] } | undefined;

  if (created.wire) {
    const { definition, snapshot, place } = created.wire;
    const file = await openDefinitionFile(services, vscode.Uri.parse(definition.source.uri), snapshot);

    if (!file) {
      return { kind: 'stale' };
    }

    const planned = planEffectWire(file, snapshot, place, name, created.kind);

    if (planned.kind !== 'edit') {
      return toUnwritten(planned);
    }
    if (file.isReadOnly) {
      const owned = await planOwnedEdit(services, mod, game, file, snapshot, planned.edit);

      if ('kind' in owned) {
        return owned;
      }
      if (target.kind === 'create' && target.uri === owned.uri) {
        target = { ...target, lines: owned.lines };
      } else {
        extra.push({ kind: 'create', uri: owned.uri, lines: trimTrailingEmptyLines(owned.lines) });
      }
    } else if (target.kind === 'append' && target.uri === file.uri.toString()) {
      wireEdit = { uri: target.uri, edit: planned.edit, original: target.lines };
      target = { ...target, lines: editLines(target.lines, planned.edit) };
    } else {
      extra.push({ kind: 'edit', uri: file.uri.toString(), version: file.version!, edit: planned.edit });
    }
  }

  const copied = planDefinitionCopy({
    mode: 'copy',
    name,
    definition: { lines: created.lines, startLine: 0, endLine: created.lines.length - 1 },
    target,
    rewired: [],
    isPinned: true,
  });

  if (typeof copied === 'string') {
    return refuse(copied);
  }

  const planned = [
    ...copied.map((each): FileEdit =>
      wireEdit && each.kind === 'edit' && each.uri === wireEdit.uri ? { ...each, edit: chainLineEdits(wireEdit.original, wireEdit.edit, each.edit) } : each,
    ),
    ...extra,
  ];
  const written = await writeModEdits(services, mod, planned, created.label(name), isAsking);

  if (written !== 'applied') {
    return written;
  }

  const where = target.kind === 'append' ? vscode.l10n.t("{0} (the mod's copy)", placement) : vscode.l10n.t('{0} (a new file)', placement);

  return {
    kind: 'applied',
    text: created.describe(name, where),
    edits: planned,
    flash: { uri: target.uri, line: 0 },
    node: getEffectDefinitionId(created.kind, name),
    name,
  };
};

const describeTemplateDefinition = (
  kind: EffectDefinitionKind,
  name: string | undefined,
  template: number | undefined,
  wire?: NewDefinition['wire'],
): NewDefinition => {
  const keyword = getEffectKeyword(kind);

  return {
    kind,
    lines: writeEffectTemplate(kind, name ?? `New${keyword}`, template),
    suggestion: `New${keyword}`,
    ...(wire ? { wire } : {}),
    label: (each) => vscode.l10n.t('New {0} {1}', keyword, each),
    describe: (each, where) =>
      wire ? vscode.l10n.t('Wrote the new {0} {1} into {2}; {3} names it', keyword, each, where, wire.definition.name) : vscode.l10n.t('Wrote the new {0} {1} into {2}', keyword, each, where),
  };
};

const findWireSource = (built: BuiltComposedEffect, id: string | undefined) => {
  const definition = id === undefined ? undefined : findEffectDefinition(built.effect, id);
  const snapshot = definition && built.snapshots[definition.id];

  return definition && snapshot ? { definition, snapshot } : vscode.l10n.t('That definition is not part of the effect');
};

const applyNewDefinitionAction = async (
  services: DefinitionEditServices,
  built: BuiltComposedEffect,
  action: Extract<EffectAction, { kind: 'createDefinition' | 'makeUnique' }>,
  from: vscode.Uri,
  request: EffectEditRequest,
): Promise<CopyOutcome> => {
  if (action.kind === 'createDefinition') {
    const source = action.wire ? findWireSource(built, action.definition) : undefined;

    if (typeof source === 'string') {
      return refuse(source);
    }

    const wire = source && action.wire ? { ...source, place: action.wire } : undefined;

    return writeNewDefinition(services, from, action.name, request, describeTemplateDefinition(action.definitionKind, action.name, action.template, wire));
  }

  const source = findWireSource(built, action.definition);

  if (typeof source === 'string') {
    return refuse(source);
  }

  const reference = listDefinitionFields(source.definition)
    .filter((field) => field.name.toLowerCase() === action.field.toLowerCase() && field.line !== undefined && (action.line === undefined || field.line === action.line))
    .flatMap((field) => field.references)
    .find((each) => each.target);
  const copied = reference?.target ? findEffectDefinition(built.effect, reference.target) : undefined;
  const copiedSnapshot = copied && built.snapshots[copied.id];

  if (!copied || !copiedSnapshot) {
    return refuse(vscode.l10n.t('{0} names no definition of the effect', action.field));
  }
  if (copied.form === 'flat') {
    return refuse(describeFlatForm(copied.name));
  }

  const copiedFile = await services.parses.getFile(vscode.Uri.parse(copied.source.uri));

  if (!copiedFile || !holdsSnapshot(copiedFile.lines, copiedSnapshot)) {
    return { kind: 'stale' };
  }
  return writeNewDefinition(services, from, action.name, request, {
    kind: copied.kind,
    lines: copiedSnapshot.lines,
    suggestion: copied.name,
    wire: { ...source, place: { kind: 'field', block: action.block, field: action.field, line: reference!.line } },
    sourceUri: vscode.Uri.parse(copied.source.uri),
    label: () => vscode.l10n.t('Editable copy of {0}', copied.name),
    describe: (name, where) => vscode.l10n.t('Copied {0} as {1} into {2}; {3} names the copy', copied.name, name, where, source.definition.name),
  });
};

export const applyEffectAction = async (
  services: DefinitionEditServices,
  built: BuiltComposedEffect,
  action: EffectAction,
  from: vscode.Uri,
  request: EffectEditRequest,
): Promise<EffectEditOutcome> => {
  services.fxFiles?.expire();

  const root = findEffectDefinition(built.effect, built.effect.root)!;
  let outcome: CopyOutcome;
  let rootName: string | undefined;

  if (services.draft) {
    const applied = await applyDraftAction(createDraftEffectContext({ ...services, draft: services.draft }, from), built, action);

    if (applied.kind === 'applied') {
      const { renamed, ...rest } = applied;

      rootName = renamed?.from === root.id ? renamed.to : undefined;
      outcome = { ...rest, edits: [] };
    } else {
      outcome = applied;
    }
  } else if (action.kind === 'copyLayer' || action.kind === 'rename') {
    outcome = refuse(vscode.l10n.t('Only the FX editor does that'));
  } else {
    outcome =
      action.kind === 'createDefinition' || action.kind === 'makeUnique'
        ? await applyNewDefinitionAction(services, built, action, from, request)
        : await applyContentAction(services, built, action, from, request);
  }

  if (outcome.kind !== 'applied' && outcome.kind !== 'stale') {
    return { outcome };
  }

  if (outcome.kind === 'applied' && !services.isDryRun) {
    await services.index.syncOpenDocuments();
    for (const each of outcome.edits) {
      services.parses.delete(vscode.Uri.parse(each.uri));
    }
  }
  return { outcome, ...(rootName ? { rootName } : {}), built: await readComposedEffect(services, { kind: root.kind, name: rootName ?? root.name }, from) };
};
