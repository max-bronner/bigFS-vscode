import path from 'path';
import { commands, window, l10n } from 'vscode';
import { restoreRecycledFile } from '../../node/recycleBin';
import type { RecycledFile } from '../../node/recycleBin';
import { setContextKey } from '../../platform/contextKeys';

export interface DeleteStep {
  files: readonly RecycledFile[];
}

export const createArchiveDeleteUndo = () => {
  const steps: DeleteStep[] = [];
  const updateContextKey = () => void setContextKey('canUndoArchiveDelete', steps.length > 0);

  return {
    add(files: readonly RecycledFile[]): void {
      if (!files.length) {
        return;
      }

      const step: DeleteStep = { files };
      const message =
        files.length === 1
          ? l10n.t('Moved {0} to the trash.', path.basename(files[0].originalPath))
          : l10n.t('Moved {0} archives to the trash.', files.length);

      steps.push(step);
      updateContextKey();
      void window.showInformationMessage(message, l10n.t('Undo')).then(
        (choice) => choice && commands.executeCommand('bigfs.undoDeleteArchive', step),
      );
    },

    async undo(step = steps.at(-1)): Promise<void> {
      const index = step ? steps.indexOf(step) : -1;

      if (!step || index < 0) {
        return;
      }

      steps.splice(index, 1);
      updateContextKey();

      const remaining = new Set(step.files);
      const restored: string[] = [];

      try {
        for (const file of step.files) {
          const result = await restoreRecycledFile(file);
          const name = path.basename(file.originalPath);

          if (result === 'taken') {
            window.showWarningMessage(
              l10n.t('{0} was not restored, because there is a file with that name again. The deleted one is still in the trash.', name),
            );
            continue;
          }

          remaining.delete(file);

          if (result === 'gone') {
            window.showWarningMessage(l10n.t('{0} was not restored, because it is no longer in the trash.', name));
          } else {
            restored.push(name);
          }
        }
      } finally {
        if (remaining.size) {
          step.files = [...remaining];
          steps.splice(index, 0, step);
          updateContextKey();
        }
      }

      if (restored.length) {
        window.setStatusBarMessage(l10n.t('Restored from the trash: {0}', restored.join(', ')), 4000);
      }
    },
  };
};

export type ArchiveDeleteUndo = ReturnType<typeof createArchiveDeleteUndo>;
