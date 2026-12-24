import * as vscode from 'vscode';
import { getGamePath } from '../../services/archives/findFileVersions';
import type { GraphOwnership } from '../../webview/objectGraph/protocol';
import { findGameNode, getFileUri, openModGame } from '../../services/archives/modGame';
import type { CopyServices } from '../../services/definitions/copyDefinitionIntoMod';
import { findWriteTarget, getTargetUri } from '../../services/archives/writeTargets';

export interface ModView {
  viewUri: vscode.Uri;
  ownership: GraphOwnership;
  modFile?: vscode.Uri;
}

export const readModView = async (services: Pick<CopyServices, 'archives' | 'gameView' | 'targets'>, uri: vscode.Uri): Promise<ModView> => {
  const { archives } = services;
  const canWrite = !archives.isReadOnlyUri(uri);
  const mod = findWriteTarget(archives, services.targets, uri);

  if (!mod) {
    return { viewUri: uri, ownership: { canWrite } };
  }

  const own = archives.loadOrder.findSource(uri);
  const gamePath = getGamePath(archives, uri);
  const ownership: GraphOwnership = { canWrite, mod: mod.label, ownPath: gamePath };

  if (!gamePath) {
    return { viewUri: uri, ownership };
  }

  const { root, isModFile } = await openModGame(services, mod);
  const winner = findGameNode(root, gamePath)?.winner;
  const winnerUri = winner && isModFile(winner) ? getFileUri(winner) : undefined;

  return {
    viewUri: own?.id === mod.source.id ? uri : getTargetUri(mod, gamePath),
    ownership,
    modFile: winnerUri?.toString() === uri.toString() ? undefined : winnerUri,
  };
};
