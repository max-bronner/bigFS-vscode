import type { Archetype } from './archetypeTypes';
import { l10n } from '../../../core/l10n';

export const LAKE_BASIN: Archetype = {
  id: 'lakeBasin',
  label: l10n.t('Lake basin'),
  summary: l10n.t('A ring of bases round a central lake inside a mountain ring'),
  players: [3, 8],
  typicalPlayers: 4,
  symmetries: ['rotational', 'mirror'],
  layouts: ['ring', 'corners'],
  roles: [
    { role: 'base', share: [0.22, 0.3], depth: [0, 0.6], centre: [0.45, 1], clumping: 0.8 },
    { role: 'water', share: [0.1, 0.18], centre: [0, 0.32], clumping: 1 },
    { role: 'wild', share: [0.14, 0.24], edge: [0, 360], clumping: 0.7 },
    { role: 'contested', share: [0.06, 0.12], centre: [0.2, 0.5], clumping: 0.8 },
    { role: 'expansion', share: [0.05, 0.1], centre: [0.3, 0.6], depth: [0.4, 1], perPlayer: 1, clumping: 0.8 },
    { role: 'flank', share: [0.03, 0.08], depth: [0.4, 1], lateral: [0.5, 1], clumping: 0.6 },
  ],
  layers: {
    count: [2, 2],
    defaultCount: 2,
    steps: [30, 40, 50],
    byRole: { base: 1, flank: 1, wild: 1, highland: 1, open: 'between', water: 0, contested: 0, expansion: 0 },
    baseSpan: 0,
  },
  routes: { entrances: [2, 3], defaultEntrances: 2, chokes: 'normal' },
  rims: { weights: { steepBank: 3, slopeBand: 2, cliff: 2, woodedBank: 1 } },
  mountains: 'high',
  water: { crossings: 2, crossingKind: 'fords', ponds: [0, 0], pondLayer: 1, streams: 4, chances: { river: { none: 0.5, narrow: 0.35, wide: 0.15 }, forms: { winding: 2, brook: 2, gorge: 1.5, broad: 1, braided: 1 }, confluence: 0, lake: 0 } },
  biomes: ['temperate', 'dale', 'snow', 'dunland', 'lorien'],
  trails: 0.25,
  references: ['Withered Heath', 'Evendim'],
};
