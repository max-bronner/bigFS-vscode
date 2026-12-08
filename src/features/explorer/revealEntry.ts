import type { TreeView, Uri } from 'vscode';
import { window, l10n } from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ExplorerRow } from '../../services/archives/explorerRow';
import { findGameNode } from '../../game/install/gameView';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import { isGameViewShown } from './treeDataProvider';


export const revealEntry = async (
  uri: Uri,
  treeView: TreeView<ExplorerRow>,
  archives: ArchiveModel,
  gameView: GameViewModel,
  asked = true,
): Promise<void> => {
  const node = await archives.resolveNode(uri);

  if (!node) {
    if (asked) {
      void window.showWarningMessage(l10n.t('That entry is not in a BIG archive.'));
    }
    return;
  }

  const row = isGameViewShown()
    ? await gameView.getRoot().then((root) => {
        const gameNode = findGameNode(root, node.entryPath);

        return gameNode && { kind: 'game' as const, node: gameNode };
      })
    : node;

  if (row) {
    await treeView.reveal(row, { select: true, focus: asked });
  }
};
