import path from 'path';
import * as vscode from 'vscode';
import { ProtectedArchiveError } from '../../services/archives/archivePolicy';
import { listWorkspaceModTargets } from '../../services/archives/listWorkspaceModTargets';
import type { ModTarget } from '../../services/archives/modTargets';
import { isOnDisk, type MapTargetArchives } from '../../services/map/writeNewMap';

export const LAST_MAP_TARGET_KEY = 'bigfs.map.lastTarget';

export const MAP_CACHE_CHOICE_KEY = 'bigfs.map.addToMapCache';

export const readMapCacheChoice = (state: vscode.Memento): boolean => state.get<unknown>(MAP_CACHE_CHOICE_KEY) !== false;

type TargetItem = vscode.QuickPickItem & { target?: ModTarget; action?: 'folder' | 'archive' | 'newArchive' | 'mapCache' };

export interface MapTargetChoice {
  target: ModTarget;
  addToMapCache: boolean;
}

const toMapCacheItem = (isOn: boolean): TargetItem => ({
  label: `$(${isOn ? 'pass-filled' : 'circle-large-outline'}) ${vscode.l10n.t('Add to the map cache')}`,
  description: isOn ? vscode.l10n.t('on') : vscode.l10n.t('off'),
  detail: vscode.l10n.t('Writes the map into MapCache.ini so the game lists it; maps in the user data folder need none.'),
  alwaysShow: true,
  action: 'mapCache',
});

export const askMapTarget = async (title: string, archives: MapTargetArchives, last?: ModTarget, addToMapCache = true): Promise<MapTargetChoice | undefined> => {
  let isCacheOn = addToMapCache;
  let picked: TargetItem | undefined;

  do {
    picked = await vscode.window.showQuickPick([...listTargetItems(archives, last), { label: '', kind: vscode.QuickPickItemKind.Separator }, toMapCacheItem(isCacheOn)], {
      title,
      placeHolder: vscode.l10n.t('Where the map goes: a folder on disk or a mod archive'),
    });
    if (picked?.action === 'mapCache') {
      isCacheOn = !isCacheOn;
    }
  } while (picked?.action === 'mapCache');

  const target = await resolveTargetItem(title, archives, picked);

  return target && { target, addToMapCache: isCacheOn };
};

const listTargetItems = (archives: MapTargetArchives, last: ModTarget | undefined): TargetItem[] => [
  ...listWorkspaceModTargets(archives, last).map((target, at): TargetItem => ({
    label: `$(${target.kind === 'folder' ? 'folder' : 'file-zip'}) ${path.basename(target.fsPath)}`,
    description: last && at === 0 ? vscode.l10n.t('last used') : target.kind === 'archive' ? 'archive' : 'folder',
    detail: target.fsPath,
    target,
  })),
  { label: vscode.l10n.t('$(folder-opened) Choose Folder…'), action: 'folder' },
  { label: vscode.l10n.t('$(file-zip) Choose Archive…'), action: 'archive' },
  { label: vscode.l10n.t('$(new-file) New Archive…'), action: 'newArchive' },
];

const resolveTargetItem = async (title: string, archives: MapTargetArchives, picked: TargetItem | undefined): Promise<ModTarget | undefined> => {
  if (!picked || picked.target) {
    return picked?.target;
  }
  const defaultUri = vscode.workspace.workspaceFolders?.[0]?.uri;

  if (picked.action === 'newArchive') {
    const chosen = await vscode.window.showSaveDialog({ title, defaultUri, filters: { 'BIG archive': ['big'] }, saveLabel: vscode.l10n.t('Create Archive') });

    if (!chosen) {
      return undefined;
    }
    if (archives.isReadOnlyUri(chosen)) {
      throw new ProtectedArchiveError(path.basename(chosen.fsPath));
    }
    if (await isOnDisk(chosen.fsPath)) {
      throw new Error(vscode.l10n.t('{0} is already there. Pick Choose Archive… to add the map to it, or give the new archive another name.', path.basename(chosen.fsPath)));
    }
    return { kind: 'archive', fsPath: chosen.fsPath };
  }
  const isFolder = picked.action === 'folder';
  const [chosen] =
    (await vscode.window.showOpenDialog({
      title,
      defaultUri,
      canSelectFiles: !isFolder,
      canSelectFolders: isFolder,
      canSelectMany: false,
      filters: isFolder ? undefined : { 'BIG archive': ['big'] },
      openLabel: vscode.l10n.t('Create Map Here'),
    })) ?? [];

  return chosen && { kind: isFolder ? 'folder' : 'archive', fsPath: chosen.fsPath };
};

export const askReplace = async (at: string): Promise<boolean> =>
  (await vscode.window.showWarningMessage(vscode.l10n.t('{0} is already there.', at), { modal: true }, vscode.l10n.t('Replace'))) === vscode.l10n.t('Replace');
