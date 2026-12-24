import type { ModelScene } from '../../../formats/w3d/w3dScene';
import { formatCount } from '../../../core/messages';
import { l10n } from '../../../core/l10n';

export interface ViewerModel extends ModelScene {
  shownOn?: string;
}

export const describeModel = ({
  shownOn,
  meshes,
  hierarchy,
  skeleton,
  missing,
  emitters,
  missingAggregates,
}: ViewerModel): string =>
  [
    ...(shownOn ? [l10n.t('shown on {0}, the model drawn on its skeleton', shownOn)] : []),
    formatCount(meshes.length, l10n.t('mesh'), l10n.t('meshes')),
    formatCount(meshes.reduce((total, mesh) => total + mesh.indices.length / 3, 0), l10n.t('triangle'), l10n.t('triangles')),
    ...(hierarchy && skeleton
      ? [l10n.t('skeleton {0} ({1})', hierarchy, formatCount(skeleton.parents.length, l10n.t('bone'), l10n.t('bones')))]
      : []),
    ...(emitters?.length ? [formatCount(emitters.length, l10n.t('particle emitter'), l10n.t('particle emitters'))] : []),
    ...(missingAggregates?.length ? [l10n.t('aggregates not found: {0}', missingAggregates.join(', '))] : []),
    ...(missing.length ? [l10n.t('textures not found: {0}', missing.join(', '))] : []),
  ].join(' · ');

export const describeDetailLevels = ({ hlod }: ViewerModel): string => {
  if (
    !hlod?.lods.length ||
    (hlod.lods.length < 2 && !hlod.skippedLodCount && !hlod.aggregates.length && !hlod.proxies.length)
  ) {
    return '';
  }

  const { lods, skippedLodCount, aggregates, proxies } = hlod;

  return [
    l10n.t('{0} of detail', formatCount(lods.length, l10n.t('level'), l10n.t('levels'))),
    ...(skippedLodCount
      ? [
          l10n.t('{0} in the file past the header\'s count, which the game does not read', formatCount(skippedLodCount, l10n.t('more LOD array'), l10n.t('more LOD arrays'))),
        ]
      : []),
    ...(aggregates.length ? [l10n.t('aggregates: {0}', aggregates.join(', '))] : []),
    ...(proxies.length ? [l10n.t('proxies: {0}', proxies.join(', '))] : []),
  ].join(' · ');
};
