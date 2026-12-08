import type { FileVersion, VersionCandidate, VersionLayer } from './listFileVersions';
import { l10n } from '../../core/l10n';

export interface VersionDescription {
  label: string;
  description: string;
  detail: string;
}

export interface VersionFacts {
  isRetailOriginal?: boolean;
  size?: number;
  modified?: Date;
}

const getGameName = ({ kind, base }: VersionLayer): string =>
  kind === 'rotwk' ? 'ROTWK' : kind === 'bfme2' ? 'BFME II' : base ? l10n.t('base game') : 'mod';

const getContainer = ({ archive, layer }: Pick<VersionCandidate<unknown>, 'archive' | 'layer'>): string =>
  archive ?? l10n.t('{0} folder', layer.label);

const toOrdinal = (place: number): string => {
  const suffix =
    place % 100 >= 11 && place % 100 <= 13
      ? 'th'
      : (['th', 'st', 'nd', 'rd'][place % 10] ?? 'th');

  return `${place}${suffix}`;
};

const formatSize = (size: number): string =>
  size < 1024
    ? l10n.t('{0} bytes', size)
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;

const describePlace = ({ place, stack, isOtherStack }: FileVersion<unknown>): string => {
  if (!isOtherStack) {
    return place === 1 ? 'wins' : l10n.t('{0} in load order', toOrdinal(place));
  }

  const stackName = stack.kind === 'mod' ? stack.label : getGameName(stack);

  return place === 1 ? l10n.t('wins in {0}', stackName) : l10n.t('{0} in {1}', toOrdinal(place), stackName);
};

export const describeFileVersion = (
  version: FileVersion<unknown>,
  facts: VersionFacts = {},
): VersionDescription => ({
  label: getContainer(version),
  description: [
    getGameName(version.layer),
    describePlace(version),
    ...(facts.isRetailOriginal ? [l10n.t('retail original')] : []),
  ].join(' · '),
  detail: [
    version.layer.label,
    ...(facts.size === undefined ? [] : [formatSize(facts.size)]),
    ...(facts.modified ? [facts.modified.toLocaleString()] : []),
  ].join(' · '),
});

export const getSideTitle = (
  fileName: string,
  side: Pick<VersionCandidate<unknown>, 'archive' | 'layer'>,
): string => `${fileName} (${getContainer(side)} · ${getGameName(side.layer)})`;
