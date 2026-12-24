import type { Archetype } from './archetypeTypes';
import { l10n } from '../../../core/l10n';

export const RIVER_VALLEY: Archetype = {
  id: 'riverValley',
  label: l10n.t('River valley'),
  summary: l10n.t('Two banks a step above a river valley, crossed at fords'),
  players: [2, 4],
  typicalPlayers: 2,
  symmetries: ['rotational', 'mirror'],
  layouts: ['corners', 'ring', 'lines'],
  roles: [
    { role: 'base', share: [0.24, 0.34], depth: [0, 0.6], clumping: 0.75 },
    { role: 'water', share: [0.07, 0.13], depth: [0.7, 1], clumping: 0.9, shape: 'course' },
    { role: 'wild', share: [0.1, 0.18], edge: [0, 330], clumping: 0.6 },
    { role: 'wild', share: [0.02, 0.05], lateral: [0.75, 1], depth: [0.25, 0.75], clumping: 0.8, players: [3, 8] },
    { role: 'expansion', share: [0.05, 0.1], depth: [0.45, 0.82], perPlayer: 1, clumping: 0.8 },
    { role: 'contested', share: [0.04, 0.09], depth: [0.75, 1], centre: [0, 0.6], clumping: 0.7 },
    { role: 'flank', share: [0.04, 0.1], depth: [0.3, 0.8], lateral: [0.45, 1], clumping: 0.6 },
  ],
  layers: {
    count: [1, 2],
    defaultCount: 2,
    steps: [50, 60, 70],
    byRole: { base: 1, expansion: 1, flank: 1, open: 1, highland: 1, wild: 1, contested: 0, water: 0 },
    baseSpan: 0,
  },
  routes: { entrances: [2, 3], defaultEntrances: 2, chokes: 'normal' },
  rims: { weights: { cliff: 3, steepBank: 2, brokenCliff: 1, slopeBand: 1 } },
  mountains: 'medium',
  water: { crossings: 3, crossingKind: 'fords', ponds: [0, 1], pondLayer: 1, streams: 2, chances: { river: { none: 1 }, forms: {}, confluence: 0, lake: 0.36, lakeForms: { oxbow: 3, marsh: 2, chain: 1, large: 1, isle: 0.7, tarn: 0.5 }, secondLake: 0.2 } },
  biomes: ['temperate', 'rohan', 'ithilien', 'shire', 'dunland', 'woodland'],
  trails: 0.4,
  references: ['Fords of Isen II', 'Argonath', 'Weathertop', 'Rhun'],
};
