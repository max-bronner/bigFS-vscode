import { l10n } from '../../../core/l10n';
import type { Archetype } from './archetypeTypes';

export const COAST_AND_ISLES: Archetype = {
  id: 'coastAndIsles',
  label: l10n.t('Coast and isles'),
  summary: l10n.t('A sea on one to three sides with waves on its beaches, deep bays and isles off the shore'),
  players: [2, 6],
  typicalPlayers: 2,
  symmetries: ['rotational', 'mirror'],
  layouts: ['ring', 'corners', 'lines'],
  roles: [
    { role: 'base', share: [0.22, 0.3], depth: [0, 0.55], edge: [420, Infinity], clumping: 0.8 },
    { role: 'water', share: [0.3, 0.42], clumping: 1, shape: 'coast' },
    { role: 'wild', share: [0.03, 0.06], edge: [250, 650], lateral: [0.6, 1], clumping: 0.8, clusterRegions: 3 },
    { role: 'expansion', share: [0.05, 0.1], depth: [0.45, 0.8], perPlayer: 1, clumping: 0.8 },
    { role: 'contested', share: [0.04, 0.08], depth: [0.75, 1], centre: [0, 0.6], clumping: 0.7 },
    { role: 'flank', share: [0.03, 0.08], depth: [0.3, 0.8], lateral: [0.45, 1], clumping: 0.6 },
  ],
  layers: {
    count: [1, 2],
    defaultCount: 2,
    steps: [30, 40, 50],
    byRole: { base: 0, expansion: 0, contested: 0, open: 0, water: 0, flank: 1, highland: 1, wild: 1 },
    baseSpan: 0,
  },
  routes: { entrances: [2, 3], defaultEntrances: 2, chokes: 'normal' },
  rims: { weights: { slopeBand: 3, cliff: 2, steepBank: 2 } },
  mountains: 'low',
  water: { crossings: 2, crossingKind: 'mixed', ponds: [0, 1], pondLayer: 1, streams: 2, sea: 420, chances: { river: { none: 0.42, narrow: 0.21, wide: 0.17, delta: 0.2 }, forms: { winding: 3, brook: 1.5, broad: 2, braided: 1.2 }, confluence: 0.25, lake: 0.3, lakeForms: { large: 1.5, isle: 1, chain: 1.5, marsh: 2, tarn: 0.7 }, secondLake: 0.25, cliffs: 0.35, cliffRiver: { none: 0.55, narrow: 0.3, wide: 0.1, delta: 0.05 } } },
  biomes: ['belfalas', 'temperate', 'ithilien', 'forochel', 'harad', 'dry'],
  trails: 0.4,
  references: ['Umbar', 'Harlindon', 'Grey Havens', 'Belfalas'],
};
