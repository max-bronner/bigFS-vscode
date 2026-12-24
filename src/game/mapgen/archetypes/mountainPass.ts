import { l10n } from '../../../core/l10n';
import type { Archetype } from './archetypeTypes';

export const MOUNTAIN_PASS: Archetype = {
  id: 'mountainPass',
  label: l10n.t('Mountain pass'),
  summary: l10n.t('Bases in basins walled by high ranges, joined by narrow passes'),
  players: [2, 6],
  typicalPlayers: 2,
  symmetries: ['rotational', 'mirror'],
  layouts: ['corners', 'lines', 'ring'],
  roles: [
    { role: 'base', share: [0.18, 0.24], depth: [0, 0.5], clumping: 0.85 },
    { role: 'contested', share: [0.03, 0.05], depth: [0.85, 1], lateral: [0, 0.15], clumping: 1 },
    { role: 'wild', share: [0.2, 0.28], edge: [0, 480], clumping: 0.7 },
    { role: 'wild', share: [0.16, 0.24], depth: [0.55, 1], lateral: [0.15, 1], clumping: 0.9 },
    { role: 'expansion', share: [0.04, 0.08], depth: [0.35, 0.7], lateral: [0, 0.5], perPlayer: 1, clumping: 0.85 },
    { role: 'flank', share: [0.02, 0.05], depth: [0.35, 0.7], lateral: [0.4, 0.8], clumping: 0.6 },
  ],
  layers: {
    count: [2, 3],
    defaultCount: 2,
    steps: [40, 50, 60],
    byRole: { base: 0, expansion: 0, open: 0, water: 0, flank: 1, contested: 1, highland: 1, wild: 1 },
    baseSpan: 0,
  },
  routes: { entrances: [1, 2], defaultEntrances: 1, chokes: 'narrow' },
  rims: { weights: { cliff: 3, brokenCliff: 2, steepBank: 2 } },
  mountains: 'high',
  water: { crossings: 1, crossingKind: 'mixed', ponds: [1, 2], pondLayer: 0, streams: 4, chances: { river: { none: 0.54, narrow: 0.31, wide: 0.15 }, forms: { gorge: 4, brook: 2, winding: 1, braided: 2 }, confluence: 0.25, lake: 0.35, lakeForms: { tarn: 5, chain: 2, large: 1.5, isle: 1 }, secondLake: 0.3 } },
  forests: { level: 'sparse', denseWoods: 0 },
  biomes: ['mistyMountains', 'alpine', 'dunland', 'dale', 'angmar', 'rohan'],
  trails: 0.45,
  references: ['Redhorn Pass', 'High Pass', 'Grey Mountains'],
};
