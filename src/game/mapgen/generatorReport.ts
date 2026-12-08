import type { ShapedTerrain } from './terrain/shapedTerrain';
import type { GeneratedWorld } from './world/populateWorld';
import type { TerrainValidation } from './terrain/validateTerrain';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

export interface GeneratorRun {
  terrain: ShapedTerrain;
  validation: TerrainValidation;
  retries: number;
}

const formatShare = (count: number, limit: number) => `${count.toLocaleString('en-US')}/${limit.toLocaleString('en-US')}`;

export const formatWorldReport = ({ counts, budget }: Pick<GeneratedWorld, 'counts' | 'budget'>): string =>
  [
    l10n.t('objects {0}', formatShare(counts.total, budget.total)),
    l10n.t('trees {0}', formatShare(counts.trees, budget.trees)),
    l10n.t('shrubs {0}', formatShare(counts.shrubs, budget.shrubs)),
    l10n.t('props {0}', formatShare(counts.props, budget.props)),
    l10n.t('models {0}/{1}/{2}', counts.treeModels, counts.shrubModels, counts.propModels),
    `${formatCount(counts.creeps, l10n.t('lair'), l10n.t('lairs'))}`,
    `${formatCount(counts.captures, l10n.t('capturable'), l10n.t('capturables'))}`,
  ].join(' · ');

export const formatGeneratorReport = ({ terrain, validation, retries }: GeneratorRun, world?: GeneratedWorld): string => {
  const { players } = terrain.settings;
  const parts = [l10n.t('seed {0}', terrain.settings.seed), `${formatCount(players, l10n.t('player'), l10n.t('players'))}`];

  if (players >= 2) {
    parts.push(l10n.t('fairness {0}', validation.fairness.toFixed(2)));
  }
  if (players >= 1) {
    parts.push(l10n.t('{0} farms min', Math.min(...validation.farms)));
  }
  parts.push(formatCount(retries, l10n.t('retry'), l10n.t('retries')), `${formatCount(terrain.terraces.layerHeights.length, l10n.t('layer'), l10n.t('layers'))}`);
  if (terrain.settings.hasRiver) {
    const fords = terrain.terraces.water.fords.length;
    const bridges = terrain.terraces.water.bridges.length;

    parts.push(terrain.terraces.water.courses.length ? `${formatCount(fords, l10n.t('ford'), l10n.t('fords'))}, ${formatCount(bridges, l10n.t('bridge'), l10n.t('bridges'))}` : l10n.t('no room for a river'));
  }
  if (world?.wood.length) {
    const fewest = Math.min(...world.wood);
    const most = Math.max(...world.wood);

    parts.push(fewest === most ? l10n.t('wood {0} per start', fewest) : l10n.t('wood {0} to {1} per start', fewest, most));
  }
  if (world) {
    parts.push(formatWorldReport(world));
  }

  const line = parts.join(' · ');

  return validation.failures.length ? l10n.t('{0} · failed: {1}', line, validation.failures.join('; ')) : line;
};
