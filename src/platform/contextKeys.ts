import { commands } from 'vscode';

const KEYS = {
  scanned: 'bigfs.scanned',
  hasArchives: 'bigfs.hasArchives',
  gameView: 'bigfs.gameView',
  hasClipboard: 'bigfs.hasClipboard',
  canUndoArchiveDelete: 'bigfs.canUndoArchiveDelete',
  restorableAssetCatalogues: 'bigfs.restorableAssetCatalogues',
  hasGameData: 'bigfs.hasGameData',
  untitledMap: 'bigfs.map.isUntitledActive',
} as const;

export type ContextKey = keyof typeof KEYS;

export const setContextKey = async (
  key: ContextKey,
  value: boolean | readonly string[],
): Promise<void> => {
  await commands.executeCommand('setContext', KEYS[key], value);
};
