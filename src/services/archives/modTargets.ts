import path from 'path';

export interface ModTarget {
  kind: 'folder' | 'archive';
  fsPath: string;
}

export interface ModTargetCandidates {
  last?: ModTarget;
  folders: readonly string[];
  archives: readonly string[];
  isReadOnlyArchive: (archivePath: string) => boolean;
}

const toPathKey = (fsPath: string): string => path.resolve(fsPath).toLowerCase();

export const listModTargets = ({
  last,
  folders,
  archives,
  isReadOnlyArchive,
}: ModTargetCandidates): ModTarget[] => {
  const seen = new Set<string>();
  const targets: ModTarget[] = [
    ...(last ? [last] : []),
    ...folders.map((fsPath): ModTarget => ({ kind: 'folder', fsPath })),
    ...archives.map((fsPath): ModTarget => ({ kind: 'archive', fsPath })),
  ];

  return targets.filter((target) => {
    const key = toPathKey(target.fsPath);

    if (seen.has(key) || (target.kind === 'archive' && isReadOnlyArchive(target.fsPath))) {
      return false;
    }

    seen.add(key);

    return true;
  });
};
