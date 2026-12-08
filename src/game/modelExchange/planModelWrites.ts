import { isContainedPath } from '../../core/paths';
import { l10n } from '../../core/l10n';

export type ModelWriteTarget =
  | { kind: 'folder'; folder: string }
  | {
      kind: 'archive';
      archive: string;
      isReadOnly: boolean;
    };

export interface PlannedModelWrite {
  gamePath: string;
  path: string;
}

export type ModelWritePlan = { writes: PlannedModelWrite[] } | { refusal: string };

export const planModelWrites = (target: ModelWriteTarget, gamePaths: readonly string[]): ModelWritePlan => {
  if (target.kind === 'archive' && target.isReadOnly) {
    return {
      refusal: l10n.t('{0} came with the game, and bigFS keeps the game\'s own archives read-only, so nothing was written to {1}. Pick your mod\'s archive or folder.', getBaseName(target.archive), target.archive),
    };
  }
  const outside = gamePaths.find((gamePath) => !gamePath || !isContainedPath(gamePath));

  if (outside !== undefined) {
    return { refusal: l10n.t('{0} would land outside {1}, so nothing was written.', outside || l10n.t('An empty path'), describeModelWriteTarget(target)) };
  }

  return {
    writes: gamePaths.map((gamePath) => {
      const entryPath = gamePath.replace(/\\/g, '/');

      return {
        gamePath: entryPath,
        path: target.kind === 'folder' ? `${target.folder.replace(/[\\/]+$/, '')}/${entryPath}` : entryPath,
      };
    }),
  };
};

const getBaseName = (diskPath: string) => diskPath.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, '');

export const describeModelWriteTarget = (target: ModelWriteTarget): string => getBaseName(target.kind === 'folder' ? target.folder : target.archive);
