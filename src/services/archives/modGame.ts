import * as vscode from 'vscode';
import type { GameFile } from '../../game/install/gameView';
import { LEGEND_GAME_PATHS, readLegendLoads } from '../../game/install/legendLoads';
import type { LegendLoads } from '../../game/install/legendLoads';
import type { CopyTarget } from '../../game/objects/planDefinitionCopy';
import { readEntryText } from '../ini/archiveText';
import type { SageIniIndex } from '../ini/sageIniIndex';
import { readWorkspaceText } from '../ini/workspaceText';
import type { ArchiveModel } from './archiveModel';
import { getGamePath } from './findFileVersions';
import type { GameFileRef, GameViewModel, GameViewNode } from './gameViewModel';
import { getNodeUri } from './nodeAddress';
import { getTargetUri } from './writeTargets';
import type { WriteTarget } from './writeTargets';

export interface ModServices {
  archives: ArchiveModel;
  gameView: GameViewModel;
  index: SageIniIndex;
}

const SAMPLED_NAMES = 400;

export const findCommonGamePath = ({ archives, index }: Pick<ModServices, 'archives' | 'index'>, namespace: string, from: vscode.Uri): string | undefined => {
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

export const openModGame = async ({ archives, gameView }: Pick<ModServices, 'archives' | 'gameView'>, mod: WriteTarget) => ({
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

export const readModLoads = async ({ root }: ModGame): Promise<LegendLoads> => {
  const legend = LEGEND_GAME_PATHS.map((gamePath) => findGameNode(root, gamePath)?.winner).find(Boolean);

  return legend ? readLegendLoads(await readWorkspaceText(getFileUri(legend))) : { initFiles: new Set(), initPaths: [], excludePaths: [] };
};
