import { Uri, DataTransfer, DataTransferItem, FileType, window, l10n } from 'vscode';
import type { TreeDragAndDropController } from 'vscode';
import { importFromDisk, transferNodes } from './fileActions';
import { copyArchivesInto } from './archiveFileActions';
import { formatCount } from '../../core/messages';
import { describeError } from '../../core/errors';
import { WriteRefusedError } from '../../node/writeRefusedError';
import { showErrorWithActions } from '../../platform/errorActions';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { VirtualNode } from '../../services/archives/virtualNode';
import {
  isFolderRow,
  isGameRow,
  isSourceRow,
  isVirtualNode,
} from '../../services/archives/explorerRow';
import type { ExplorerRow } from '../../services/archives/explorerRow';

export class BigDragAndDropController implements TreeDragAndDropController<ExplorerRow> {
  readonly dropMimeTypes = [
    'application/vnd.code.tree.bigArchiveExplorer',
    'text/uri-list',
  ];
  readonly dragMimeTypes = ['application/vnd.code.tree.bigArchiveExplorer'];

  constructor(private archiveModel: ArchiveModel) {}

  async handleDrag(
    source: readonly ExplorerRow[],
    dataTransfer: DataTransfer,
  ): Promise<void> {
    dataTransfer.set(
      this.dragMimeTypes[0],
      new DataTransferItem(source.filter(isVirtualNode)),
    );
  }

  async handleDrop(
    target: ExplorerRow | undefined,
    dataTransfer: DataTransfer,
  ): Promise<void> {
    if (target && isGameRow(target)) {
      window.showWarningMessage(
        l10n.t('The game view only shows what the game loads, so nothing is dragged in or out of it. To take files from it, use Copy on them here and Paste into an archive in the archive view.'),
      );

      return;
    }

    try {
      if (target && (isSourceRow(target) || isFolderRow(target))) {
        await this.dropOnDiskFolder(target, dataTransfer);

        return;
      }

      const directory =
        target && isVirtualNode(target)
          ? this.resolveDropDirectory(target)
          : undefined;

      if (directory) {
        await this.dropIntoArchive(directory, dataTransfer);
      }
    } catch (error) {
      void showErrorWithActions(
        error instanceof WriteRefusedError
          ? error.message
          : l10n.t('Drop failed: {0}', describeError(error)),
        error,
      );
    }
  }

  private async dropOnDiskFolder(
    target: ExplorerRow,
    dataTransfer: DataTransfer,
  ): Promise<void> {
    const copied = await copyArchivesInto(
      this.archiveModel,
      target,
      this.readDroppedUris(dataTransfer),
    );

    if (copied) {
      window.showInformationMessage(l10n.t('Copied {0}.', formatCount(copied, l10n.t('archive'), l10n.t('archives'))));
    }
  }

  private async dropIntoArchive(
    directory: VirtualNode,
    dataTransfer: DataTransfer,
  ): Promise<void> {
    const internalData = dataTransfer.get(this.dropMimeTypes[0]);

    if (internalData) {
      const { transferred, moved } = await transferNodes(
        this.archiveModel,
        internalData.value as VirtualNode[],
        directory,
        'move',
      );

      if (transferred) {
        window.showInformationMessage(
          l10n.t('{0} {1} to {2}.', moved ? l10n.t('Moved') : l10n.t('Copied'), formatCount(transferred, l10n.t('file'), l10n.t('files')), directory.name),
        );
      }

      return;
    }

    const sourceUris = this.readDroppedUris(dataTransfer);

    if (!sourceUris.length) {
      return;
    }

    const imported = await importFromDisk(
      this.archiveModel,
      sourceUris,
      directory,
    );

    if (imported) {
      window.showInformationMessage(
        l10n.t('Added {0} to {1}.', formatCount(imported, l10n.t('file'), l10n.t('files')), directory.name),
      );
    }
  }

  private readDroppedUris(dataTransfer: DataTransfer): Uri[] {
    const value = dataTransfer.get(this.dropMimeTypes[1])?.value;

    return String(value ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => Uri.parse(line));
  }

  private resolveDropDirectory(target: VirtualNode): VirtualNode | undefined {
    if (target.type === FileType.Directory) {
      return target;
    }

    return target.parent;
  }
}
