import { Uri, window, workspace, l10n } from 'vscode';
import type { Memento, QuickPickItem } from 'vscode';
import type { ModelWriteTarget } from '../../game/modelExchange/planModelWrites';
import type { ArchiveModel } from '../../services/archives/archiveModel';

const LAST_TARGET_KEY = 'bigfs.modelBridge.lastTarget';

interface TargetItem extends QuickPickItem {
  target?: ModelWriteTarget;
}

const describeTarget = (target: ModelWriteTarget) => (target.kind === 'folder' ? target.folder : target.archive);

const isWritable = (archives: ArchiveModel, target: ModelWriteTarget): boolean => {
  if (target.kind === 'folder') {
    return true;
  }
  const archive = archives.getArchiveByPath(target.archive);

  return !!archive && !archives.isReadOnly(archive);
};

export const pickModelWriteTarget = async (archives: ArchiveModel, state: Memento): Promise<ModelWriteTarget | undefined> => {
  const remembered = state.get<ModelWriteTarget>(LAST_TARGET_KEY);
  const last = remembered && isWritable(archives, remembered) ? remembered : undefined;
  const archiveItems: TargetItem[] = archives
    .getArchiveRoots()
    .filter((root) => !archives.isReadOnly(root.archive))
    .map((root) => ({
      label: l10n.t('$(file-zip) {0}', root.archive.name),
      description: root.archive.archivePath,
      target: { kind: 'archive', archive: root.archive.archivePath, isReadOnly: false },
    }));
  const folderItems: TargetItem[] = (workspace.workspaceFolders ?? []).map((folder) => ({
    label: l10n.t('$(folder) {0}', folder.name),
    description: folder.uri.fsPath,
    target: { kind: 'folder', folder: folder.uri.fsPath },
  }));
  const lastItems: TargetItem[] = last
    ? [{ label: l10n.t('$(history) {0}', describeTarget(last)), description: l10n.t('picked last time'), target: last }]
    : [];
  const picked = await window.showQuickPick<TargetItem>(
    [...lastItems, ...archiveItems, ...folderItems, { label: l10n.t('$(folder-opened) Choose a folder…') }],
    {
      title: l10n.t('Write the edited model into which mod?'),
      placeHolder: l10n.t('Files land at their game paths, overriding the game\'s; the game\'s own archives are not offered'),
      matchOnDescription: true,
    },
  );

  if (!picked) {
    return undefined;
  }
  let target = picked.target;

  if (!target) {
    const [folder] =
      (await window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        defaultUri: workspace.workspaceFolders?.[0]?.uri ?? Uri.file(process.cwd()),
        openLabel: l10n.t('Write Here'),
        title: l10n.t('Folder of the mod the edited model is written into'),
      })) ?? [];

    target = folder && { kind: 'folder', folder: folder.fsPath };
  }
  if (target) {
    await state.update(LAST_TARGET_KEY, target);
  }
  return target;
};
