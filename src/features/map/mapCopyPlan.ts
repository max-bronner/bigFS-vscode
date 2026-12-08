import { splitPath } from '../../core/paths';
import { l10n } from '../../core/l10n';

export interface MapCopyFolder {
  name: string;
  isReadOnly: boolean;
}

export type MapCopyPlan = { kind: 'copy'; relativePath: string } | { kind: 'refused'; reason: string };

export const getMapCopyPath = (sourcePath: string): string => {
  const segments = splitPath(sourcePath.replace(/\\/g, '/')).filter((segment) => segment !== '.' && segment !== '..');
  const file = segments[segments.length - 1] ?? 'map.map';
  const maps = segments.map((segment) => segment.toLowerCase()).lastIndexOf('maps');

  if (maps >= 0 && maps < segments.length - 1) {
    return segments.slice(maps).join('/');
  }
  return `maps/${file.replace(/\.[^.]*$/, '')}/${file}`;
};

export const planMapCopy = (sourcePath: string, folder: MapCopyFolder): MapCopyPlan =>
  folder.isReadOnly
    ? {
        kind: 'refused',
        reason: l10n.t('{0} is part of a game install, which bigFS never writes to. Copy the map into another workspace folder.', folder.name),
      }
    : { kind: 'copy', relativePath: getMapCopyPath(sourcePath) };
