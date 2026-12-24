import type * as vscode from 'vscode';
import { getGamePath } from '../archives/findFileVersions';
import { findWriteTarget, getTargetUri } from '../archives/writeTargets';
import type { CopyServices } from './copyDefinitionIntoMod';

export const findViewUri = (services: Pick<CopyServices, 'archives' | 'targets'>, uri: vscode.Uri): vscode.Uri => {
  const { archives } = services;
  const mod = findWriteTarget(archives, services.targets, uri);
  const gamePath = mod && getGamePath(archives, uri);

  if (!mod || !gamePath || archives.loadOrder.findSource(uri)?.id === mod.source.id) {
    return uri;
  }
  return getTargetUri(mod, gamePath);
};
