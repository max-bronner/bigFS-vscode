import * as vscode from 'vscode';
import path from 'path';
import { findFileEditConflict } from '../../core/fileEdits';
import type { FileEdit } from '../../core/fileEdits';
import { formatCount } from '../../core/messages';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import type { GameFile } from '../../game/install/gameView';
import { getGameFiles } from '../../game/install/gameView';
import { LEGEND_GAME_PATHS, findLoadingFolder, readLegendLoads } from '../../game/install/legendLoads';
import type { LegendLoads } from '../../game/install/legendLoads';
import { findSeenBlock } from '../../game/objects/objectBlockEdits';
import type { ObjectSnapshot } from '../../game/objects/objectBlockEdits';
import { getDefinitionNodeId, getPinnedKey, listNodeRows } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphNode, GraphPort } from '../../game/objects/objectGraph';
import {
  checkCopyName,
  countNamingDefinitions,
  describePlacement,
  isNameInLines,
  listCopyPlacements,
  planDefinitionCopy,
  suggestCopyName,
} from '../../game/objects/planDefinitionCopy';
import type { CopyTarget, PlacementHolder, PlacementSource, RewiredFile } from '../../game/objects/planDefinitionCopy';
import { applyFileEdits } from '../../platform/applyFileEdits';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { getGamePath } from '../../services/archives/findFileVersions';
import type { GameFileRef, GameViewModel, GameViewNode } from '../../services/archives/gameViewModel';
import { getNodeUri } from '../../services/archives/nodeAddress';
import { readEntryText } from '../../services/ini/archiveText';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import type { ParseCache } from '../../services/ini/workspaceText';
import { readWorkspaceText } from '../../services/ini/workspaceText';
import { findMissingAccess } from '../../node/fileAccess';
import { createPermissionRefusal } from '../../node/writeRefusedError';
import { showErrorWithActions } from '../../platform/errorActions';
import { askWriteTarget, getTargetPrefix } from './writeTarget';
import { checkTargetWins, findWriteTarget, getTargetUri, isInTarget } from '../../services/archives/writeTargets';
import type { WriteTarget, WriteTargetStore } from '../../services/archives/writeTargets';

export interface CopyServices {
  archives: ArchiveModel;
  gameView: GameViewModel;
  index: SageIniIndex;
  parses: ParseCache;
  targets: WriteTargetStore;
  isDryRun?: boolean;
}

export interface CopyRequest {
  node?: string;
  source?: { namespace: string; name: string };
  port?: string;
  name?: string;
}

export type CopyOutcome =
  | {
      kind: 'applied';
      text: string;
      where?: string;
      edits: readonly FileEdit[];
      flash: { uri: string; line: number };
      node?: string;
      pin?: string;
    }
  | { kind: 'refused'; reason: string }
  | { kind: 'stale' }
  | { kind: 'cancelled' };

export type UnwrittenOutcome = Exclude<CopyOutcome, { kind: 'applied' }>;

const refuse = (reason: string): UnwrittenOutcome => ({ kind: 'refused', reason });

const SAMPLED_NAMES = 400;

export const findCommonGamePath = ({ archives, index }: CopyServices, namespace: string, from: vscode.Uri): string | undefined => {
  const counts = new Map<string, number>();

  for (const name of index.getNames(namespace).slice(0, SAMPLED_NAMES)) {
    const [definition] = index.findDefinitions(namespace, name, from);
    const gamePath = definition && getGamePath(archives, definition.uri)?.toLowerCase();

    if (gamePath) {
      counts.set(gamePath, (counts.get(gamePath) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
};

export const findGameNode = (root: GameViewNode, entryPath: string): GameViewNode | undefined =>
  entryPath
    .toLowerCase()
    .split('/')
    .filter(Boolean)
    .reduce<GameViewNode | undefined>((node, segment) => node?.children?.get(segment), root);

export const getFileUri = ({ ref }: GameFile<GameFileRef>): vscode.Uri =>
  ref.kind === 'entry' ? getNodeUri(ref.node) : ref.uri;

export const countDefinitionUses = async (
  { index, parses }: CopyServices,
  namespace: string,
  name: string,
  from: vscode.Uri,
): Promise<number> => {
  const uses = index.findReferences(namespace, name, from);
  const blocks = new Map<string, { startLine: number; endLine: number }[]>();

  for (const uri of new Set(uses.map((use) => use.uri.toString()))) {
    blocks.set(uri, (await parses.get(vscode.Uri.parse(uri)))?.blocks ?? []);
  }
  return countNamingDefinitions(
    uses.map((use) => ({ uri: use.uri.toString(), line: use.line })),
    (uri, line) => blocks.get(uri)?.find((block) => block.startLine <= line && line <= block.endLine)?.startLine,
  );
};

export const findTakenName =
  ({ archives, index }: Pick<CopyServices, 'archives' | 'index'>, namespace: string) =>
  (name: string): string | undefined => {
    const [definition] = index.findDefinitions(namespace, name);

    if (!definition) {
      return undefined;
    }

    const file = path.posix.basename(getGamePath(archives, definition.uri) ?? definition.uri.path);
    const origin = archives.isReadOnlyUri(definition.uri) ? vscode.l10n.t('game') : (archives.loadOrder.describeOrigin(definition.uri) ?? vscode.workspace.asRelativePath(definition.uri));

    return vscode.l10n.t('{0} ({1})', file, origin);
  };

export const describeTakenNames = (
  services: Pick<CopyServices, 'archives' | 'index'>,
  names: readonly (readonly [namespace: string, name: string])[],
): string | undefined =>
  names
    .map(([namespace, name]) => {
      const where = findTakenName(services, namespace)(name);

      return where && vscode.l10n.t('{0} already exists in {1}', name, where);
    })
    .find(Boolean);

export const suggestFreeLabel = (label: string, isTaken: (label: string) => boolean): string => {
  let number = 1;

  while (isTaken(number === 1 ? label : `${label} ${number}`) && number < 100) {
    number += 1;
  }
  return number === 1 ? label : `${label} ${number}`;
};

export const checkTargetName = (target: CopyTarget, placement: string, namespace: string, name: string): string | undefined =>
  isNameInLines(target.lines, namespace, name) ? vscode.l10n.t('{0} already exists in {1}', name, path.posix.basename(placement)) : undefined;

interface CopiedSource {
  id?: string;
  namespace: string;
  title: string;
  uri: vscode.Uri;
  path: string;
  snapshot: ObjectSnapshot;
}

const listRewiredPorts = (
  { graph }: BuiltObjectGraph,
  copied: Pick<CopiedSource, 'id' | 'namespace' | 'title'>,
  asked: string | undefined,
): { owner: GraphNode; port: GraphPort }[] | string => {
  const ports = graph.nodes.flatMap((owner) =>
    owner.id === copied.id ? [] : listNodeRows(owner).flatMap((row) => row.ports.map((port) => ({ owner, port }))),
  );
  const namespace = toCanonicalNamespace(copied.namespace).toLowerCase();
  const canName = (port: GraphPort) =>
    copied.id === undefined
      ? port.namespaces.some((each) => toCanonicalNamespace(each).toLowerCase() === namespace)
      : port.target === copied.id;
  const asking = ports.filter(({ port }) => (asked === undefined ? copied.id !== undefined && port.target === copied.id : port.id === asked && canName(port)));

  if (asked !== undefined && !asking.length) {
    return copied.id === undefined
      ? vscode.l10n.t('That port cannot name a {0}', copied.namespace)
      : vscode.l10n.t('That port does not name the definition');
  }

  const writable = asking.filter(({ owner, port }) => owner.place && !port.file && (owner.place.isReadOnly || !port.locked));

  if (asking.length && !writable.length) {
    const locked = asking.find(({ port }) => port.locked)?.port.locked;

    return locked
      ? vscode.l10n.t('{0}, which names {1}, cannot be rewired ({2})', asking[0].owner.title, copied.title, locked)
      : vscode.l10n.t('{0}, which names {1}, cannot be rewired', asking[0].owner.title, copied.title);
  }
  return writable;
};

export const pickWriteTarget = async (
  { archives, targets }: Pick<CopyServices, 'archives' | 'targets'>,
  from: vscode.Uri,
  isAsking: boolean,
): Promise<{ mod: WriteTarget } | UnwrittenOutcome> => {
  const found = findWriteTarget(archives, targets, from);

  if (found) {
    return { mod: found };
  }
  if (!isAsking) {
    return refuse(vscode.l10n.t('No place to write into is chosen yet: choose one with Write to… in the View menu'));
  }

  const asked = await askWriteTarget(archives, targets, from);

  return typeof asked === 'string' ? refuse(asked) : asked ? { mod: asked } : { kind: 'cancelled' };
};

export const openModGame = async ({ archives, gameView }: Pick<CopyServices, 'archives' | 'gameView'>, mod: WriteTarget) => ({
  root: await gameView.getRoot(mod.source.baseUri),
  isModFile: (file: GameFile<GameFileRef>) =>
    (file.ref.kind === 'entry' ? file.ref.node.archive.sourceId : archives.loadOrder.findSource(file.ref.uri)?.id) === mod.source.id &&
    !archives.isReadOnlyUri(getFileUri(file)),
});

export type ModGame = Awaited<ReturnType<typeof openModGame>>;

export const readCopyTarget = async (
  mod: WriteTarget,
  { root, isModFile }: ModGame,
  placement: string,
  sourceUri?: vscode.Uri,
): Promise<CopyTarget | string> => {
  const winner = findGameNode(root, placement)?.winner;

  if (winner && isModFile(winner)) {
    const uri = getFileUri(winner);
    const document = await vscode.workspace.openTextDocument(uri);

    return { kind: 'append', uri: uri.toString(), version: document.version, lines: document.getText().split(/\r?\n/) };
  }
  if (!mod.archive && mod.source.baseUri.scheme !== 'file') {
    return vscode.l10n.t('{0} is not a folder on disk', mod.label);
  }

  const archive = mod.archive;

  if (archive && findGameNode(root, placement)?.shadowed?.some((file) => file.ref.kind === 'entry' && file.ref.node.archive.archivePath.toLowerCase() === archive.archivePath.toLowerCase())) {
    return vscode.l10n.t('{0} holds {1} already, but the game loads another copy of it; rename the archive so it sorts first', mod.label, placement);
  }

  const lines = winner ? (await readEntryText(getFileUri(winner))).split(/\r?\n/) : [];

  return {
    kind: 'create',
    uri: getTargetUri(mod, placement).toString(),
    lines,
    holdsDefinition: !!winner && getFileUri(winner).toString() === sourceUri?.toString(),
  };
};

interface LosingCreate {
  gamePath: string;
  winner: string;
  suggestion?: string;
}

const findLosingCreate = async (
  { archives, gameView }: Pick<CopyServices, 'archives' | 'gameView'>,
  mod: WriteTarget,
  planned: readonly FileEdit[],
): Promise<LosingCreate | undefined> => {
  const creates = planned.filter((each) => each.kind === 'create');

  if (!mod.archive || !creates.length) {
    return undefined;
  }

  const root = await gameView.getRoot(mod.source.baseUri);

  for (const each of creates) {
    const gamePath = archives.resolveUri(vscode.Uri.parse(each.uri))?.entryPath;
    const winner = gamePath ? findGameNode(root, gamePath)?.winner : undefined;

    if (!gamePath || !winner) {
      continue;
    }

    const winnerUri = getFileUri(winner);
    const checked = checkTargetWins(archives, mod, gamePath, winnerUri);

    if (!checked.wins) {
      return { gamePath, winner: archives.loadOrder.describeOrigin(winnerUri) ?? winner.origin, suggestion: checked.suggestion };
    }
  }
  return undefined;
};

const findArchiveRefusal = async (mod: WriteTarget, planned: readonly FileEdit[]): Promise<string | undefined> => {
  if (!mod.archive || !planned.some((each) => each.kind === 'create')) {
    return undefined;
  }

  const missing = await findMissingAccess(mod.fsPath);

  if (missing === 'busy') {
    return vscode.l10n.t('{0} is open in another program (the game?); close it and try again. Nothing was changed.', mod.label);
  }
  if (missing === 'readOnlyAttribute') {
    return vscode.l10n.t('{0} has its read-only attribute set; clear it under Properties in File Explorer and try again.', mod.label);
  }
  if (!missing.file && !missing.folder) {
    return undefined;
  }

  const refusal = createPermissionRefusal(mod.fsPath);

  void showErrorWithActions(refusal.message, refusal);
  return refusal.message;
};

export const writeModEdits = async (
  { archives, gameView, index, isDryRun }: CopyServices,
  mod: WriteTarget,
  planned: readonly FileEdit[],
  label: string,
  isAsking = false,
): Promise<'applied' | UnwrittenOutcome> => {
  const isProtected = (each: FileEdit) => {
    const uri = vscode.Uri.parse(each.uri);

    return archives.isReadOnlyUri(uri) || (each.kind === 'create' && !isInTarget(archives, mod, uri));
  };
  const blocked = planned.find(isProtected);

  if (blocked) {
    return refuse(vscode.l10n.t('{0} is read-only', vscode.workspace.asRelativePath(vscode.Uri.parse(blocked.uri))));
  }

  const losing = await findLosingCreate({ archives, gameView }, mod, planned);

  if (losing) {
    const message = losing.suggestion
      ? vscode.l10n.t('{0} loses to {1} at {2}, so the game would go on loading that copy. Renamed {3}, the archive would win.', mod.label, losing.winner, losing.gamePath, losing.suggestion)
      : vscode.l10n.t('{0} loses to {1} at {2}, so the game would go on loading that copy.', mod.label, losing.winner, losing.gamePath);

    if (!isAsking) {
      return refuse(message);
    }

    const writeAnyway = vscode.l10n.t('Write Anyway');

    if ((await vscode.window.showWarningMessage(message, { modal: true }, writeAnyway)) !== writeAnyway) {
      return { kind: 'cancelled' };
    }
  }
  if (isDryRun) {
    return findFileEditConflict(planned) ? refuse(vscode.l10n.t('The change could not be applied')) : 'applied';
  }

  const result = await applyFileEdits(planned, label);

  if (result === 'stale') {
    return { kind: 'stale' };
  }
  if (result !== 'applied') {
    return refuse((await findArchiveRefusal(mod, planned)) ?? vscode.l10n.t('The change could not be applied'));
  }
  for (const each of planned) {
    if (each.kind === 'create') {
      await index.readFile(vscode.Uri.parse(each.uri));
    }
  }
  if (planned.some((each) => each.kind === 'create')) {
    gameView.invalidate();
  }
  return 'applied';
};

export const readPlacementHolder = async (
  root: GameViewNode,
  entryPath: string,
  isModFile: (file: GameFile<GameFileRef>) => boolean,
): Promise<PlacementHolder> => {
  const winner = findGameNode(root, entryPath)?.winner;

  return !winner
    ? { kind: 'none' }
    : isModFile(winner)
      ? { kind: 'mod' }
      : { kind: 'game', lineCount: (await readEntryText(getFileUri(winner))).split(/\r?\n/).length };
};

export const readModLoads = async ({ root }: ModGame): Promise<LegendLoads> => {
  const legend = LEGEND_GAME_PATHS.map((gamePath) => findGameNode(root, gamePath)?.winner).find(Boolean);

  return legend ? readLegendLoads(await readWorkspaceText(getFileUri(legend))) : { initFiles: new Set(), initPaths: [], excludePaths: [] };
};

export const choosePlacement = async (
  { root, isModFile }: ModGame,
  source: PlacementSource,
  name: string,
  isAsking: boolean,
): Promise<string | undefined> => {
  const { loadingFolder } = source;
  const modEntryPaths = loadingFolder
    ? getGameFiles(findGameNode(root, loadingFolder) ?? root)
        .flatMap((each) => (each.winner && isModFile(each.winner) ? [each.winner.entryPath] : []))
        .slice(0, 200)
    : [];
  const placements = listCopyPlacements(source, name, 'copy', modEntryPaths);

  return placements.length > 1 && isAsking
    ? (
        await vscode.window.showQuickPick(
          await Promise.all(
            placements.map(async (each) => ({
              label: each,
              detail: describePlacement(each, await readPlacementHolder(root, each, isModFile)),
            })),
          ),
          { title: vscode.l10n.t('File the game loads {0} from', name) },
        )
      )?.label
    : placements[0];
};

export const confirmPlacement = async (game: ModGame, placement: string, name: string): Promise<boolean> => {
  const holder = await readPlacementHolder(game.root, placement, game.isModFile);

  return (
    holder.kind !== 'game' ||
    (await vscode.window.showWarningMessage(
      vscode.l10n.t("Copy the game's whole {0} into the mod?", path.posix.basename(placement)),
      { modal: true, detail: vscode.l10n.t('Writing {0} into the mod {1}.', name, describePlacement(placement, holder)) },
      vscode.l10n.t('Copy'),
    )) !== undefined
  );
};

const findCopiedSource = async (
  { archives, index, parses }: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: CopyRequest,
): Promise<CopiedSource | string> => {
  if (request.source) {
    const { namespace, name } = request.source;
    const [definition] = namespace.split('|').flatMap((each) => index.findDefinitions(each, name, from));
    const file = definition && (await parses.getFile(definition.uri));
    const block = file?.parsed.blocks.find(
      (each) => each.startLine === definition.line && each.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase(),
    );

    return file && block
      ? {
          namespace: toCanonicalNamespace(definition.keyword),
          title: definition.name,
          uri: definition.uri,
          path: getGamePath(archives, definition.uri) ?? definition.uri.path,
          snapshot: { startLine: block.startLine, lines: file.lines.slice(block.startLine, block.endLine + 1) },
        }
      : vscode.l10n.t('No {0} named {1} is defined', namespace, name);
  }

  const node = built.graph.nodes.find((each) => each.id === request.node && each.kind === 'definition');
  const snapshot = node && built.snapshots[node.id];

  return node?.place && node.namespace && snapshot
    ? { id: node.id, namespace: node.namespace, title: node.title, uri: vscode.Uri.parse(node.place.uri), path: node.place.path, snapshot }
    : vscode.l10n.t('That node is not a definition of the graph');
};

export interface OwnedFile {
  uri: string;
  lines: readonly string[];
}

export const readOwnedFile = async (
  archives: ArchiveModel,
  mod: WriteTarget,
  game: ModGame,
  uri: vscode.Uri,
): Promise<OwnedFile | 'stale' | string> => {
  const entryPath = getGamePath(archives, uri);

  if (!entryPath) {
    return vscode.l10n.t('{0} is not at a path the game loads', vscode.workspace.asRelativePath(uri));
  }

  const target = await readCopyTarget(mod, game, entryPath, uri);

  if (typeof target === 'string') {
    return target;
  }
  return target.kind === 'create' && target.holdsDefinition ? { uri: target.uri, lines: target.lines } : 'stale';
};

const readRewiredFiles = async (
  archives: ArchiveModel,
  mod: WriteTarget,
  game: ModGame,
  ports: readonly { owner: GraphNode; port: GraphPort }[],
): Promise<RewiredFile[] | UnwrittenOutcome> => {
  const rewired: RewiredFile[] = [];

  for (const fileUri of new Set(ports.map(({ owner }) => owner.place!.uri))) {
    const filePorts = ports.filter(({ owner }) => owner.place!.uri === fileUri);
    const uri = vscode.Uri.parse(fileUri);

    if (filePorts[0].owner.place!.isReadOnly) {
      const owned = await readOwnedFile(archives, mod, game, uri);

      if (owned === 'stale') {
        return { kind: 'stale' };
      }
      if (typeof owned === 'string') {
        return refuse(owned);
      }
      rewired.push({ ...owned, version: 0, ports: filePorts.map(({ port }) => port), isCreated: true });
      continue;
    }

    const document = await vscode.workspace.openTextDocument(uri);

    rewired.push({
      uri: fileUri,
      version: document.version,
      lines: document.getText().split(/\r?\n/),
      ports: filePorts.map(({ port }) => port),
    });
  }
  return rewired;
};

export const readPortRewires = async (
  archives: ArchiveModel,
  mod: WriteTarget,
  game: ModGame,
  built: BuiltObjectGraph,
  copied: { namespace: string; title: string },
  port: string | undefined,
): Promise<RewiredFile[] | UnwrittenOutcome> => {
  if (port === undefined) {
    return [];
  }

  const ports = listRewiredPorts(built, copied, port);

  return typeof ports === 'string' ? refuse(ports) : readRewiredFiles(archives, mod, game, ports);
};

export const describeRewires = (rewired: readonly RewiredFile[]): string =>
  vscode.l10n.t(
    '{0} in {1}',
    formatCount(
      rewired.reduce((sum, file) => sum + file.ports.length, 0),
      vscode.l10n.t('port'),
      vscode.l10n.t('ports'),
    ),
    rewired.map((file) => vscode.workspace.asRelativePath(vscode.Uri.parse(file.uri))).join(', '),
  );

export const copyDefinitionIntoMod = async (
  services: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: CopyRequest,
): Promise<CopyOutcome> => {
  const { archives } = services;
  const copied = await findCopiedSource(services, built, from, request);
  const isAsking = request.name === undefined;

  if (typeof copied === 'string') {
    return refuse(copied);
  }

  const { namespace, title, snapshot } = copied;
  const sourceUri = copied.uri;
  const isSourceAsSeen = async () => {
    const file = await services.parses.getFile(sourceUri);

    return file !== undefined && findSeenBlock(file.lines, file.parsed, snapshot) !== undefined;
  };

  if (!(await isSourceAsSeen())) {
    return { kind: 'stale' };
  }

  const ports = listRewiredPorts(built, copied, request.port);

  if (typeof ports === 'string') {
    return refuse(ports);
  }
  if (!ports.length && copied.id !== undefined) {
    return refuse(vscode.l10n.t('Nothing on the graph names {0}', title));
  }

  const picked = await pickWriteTarget(services, from, isAsking);

  if (!('mod' in picked)) {
    return picked;
  }

  const { mod } = picked;
  const entryPath = getGamePath(archives, sourceUri);

  if (!entryPath) {
    return refuse(vscode.l10n.t('{0} is not at a path the game loads', copied.path));
  }

  const game = await openModGame(services, mod);
  const loadingFolder = findLoadingFolder(entryPath, await readModLoads(game));
  const isTaken = findTakenName(services, namespace);
  const checkName = (value: string) => checkCopyName(value, namespace, isTaken, loadingFolder !== undefined);
  const name =
    request.name ??
    (await vscode.window.showInputBox({
      title: vscode.l10n.t('Editable copy of {0}', title),
      prompt: vscode.l10n.t('Name of the copy, a {0} of the mod; {1} itself stays as it is for every other user', namespace, title),
      value: suggestCopyName(title, getTargetPrefix(mod), isTaken),
      validateInput: checkName,
    }));

  if (!name) {
    return { kind: 'cancelled' };
  }

  const problem = checkName(name);

  if (problem) {
    return refuse(problem);
  }

  const placement = await choosePlacement(game, { entryPath, loadingFolder }, name, isAsking);

  if (!placement || (isAsking && !(await confirmPlacement(game, placement, name)))) {
    return { kind: 'cancelled' };
  }

  const winner = findGameNode(game.root, placement)?.winner;
  const target = await readCopyTarget(mod, game, placement, sourceUri);

  if (typeof target === 'string') {
    return refuse(target);
  }

  const held = checkTargetName(target, placement, namespace, name);

  if (held) {
    return refuse(held);
  }

  const rewired = await readRewiredFiles(archives, mod, game, ports);

  if (!Array.isArray(rewired)) {
    return rewired;
  }
  if (!(await isSourceAsSeen())) {
    return { kind: 'stale' };
  }

  const planned = planDefinitionCopy({
    mode: 'copy',
    name,
    definition: { lines: snapshot.lines, startLine: 0, endLine: snapshot.lines.length - 1 },
    target,
    rewired,
    isPinned: !ports.length,
  });

  if (typeof planned === 'string') {
    return refuse(planned);
  }

  const written = await writeModEdits(services, mod, planned, vscode.l10n.t('Editable copy of {0}', title), isAsking);

  if (written !== 'applied') {
    return written;
  }

  const where =
    target.kind === 'append'
      ? vscode.l10n.t("{0} (the mod's copy)", placement)
      : winner
        ? vscode.l10n.t("{0} (a new copy of the game's file)", placement)
        : vscode.l10n.t('{0} (a new file)', placement);
  const isOwning = rewired.some((file) => file.isCreated && file.uri !== target.uri);
  const text = !ports.length
    ? vscode.l10n.t('Copied {0} as {1} into {2}; it is pinned on the graph until something names it', title, name, where)
    : isOwning
      ? vscode.l10n.t("Copied {0} as {1} into {2}; {3} now name it, in the mod's own version of the game's file", title, name, where, describeRewires(rewired))
      : vscode.l10n.t('Copied {0} as {1} into {2}; {3} now name it', title, name, where, describeRewires(rewired));
  const firstRewire = planned.find((each) => each.kind === 'edit' && each.uri !== target.uri);
  const firstOwned = ports.find(({ owner }) => owner.place!.isReadOnly);
  const ownedUri = firstOwned && rewired.find((file) => file.isCreated)?.uri;

  return {
    kind: 'applied',
    text,
    edits: planned,
    flash:
      firstRewire?.kind === 'edit'
        ? { uri: firstRewire.uri, line: firstRewire.edit.line }
        : ownedUri
          ? { uri: ownedUri, line: firstOwned!.port.line }
          : { uri: target.uri, line: 0 },
    node: getDefinitionNodeId(namespace, name),
    pin: ports.length ? undefined : getPinnedKey(namespace, name),
  };
};
