import type { Archetype } from './archetypeTypes';
import { l10n } from '../../../core/l10n';

export const HIGHLAND_PLATEAUS: Archetype = {
  id: 'highlandPlateaus',
  label: l10n.t('Highland plateaus'),
  summary: l10n.t('Bases on high plateaus stepping down to a contested lowland'),
  players: [2, 8],
  typicalPlayers: 4,
  symmetries: ['rotational', 'mirror'],
  layouts: ['ring', 'corners', 'lines'],
  roles: [
    { role: 'base', share: [0.22, 0.32], depth: [0, 0.55], clumping: 0.8 },
    { role: 'wild', share: [0.08, 0.16], edge: [0, 300], clumping: 0.6 },
    { role: 'contested', share: [0.07, 0.15], depth: [0.82, 1], centre: [0, 0.6], clumping: 0.8 },
    { role: 'expansion', share: [0.05, 0.1], depth: [0.4, 0.78], perPlayer: 1, clumping: 0.8 },
    { role: 'highland', share: [0.03, 0.08], depth: [0.3, 0.9], lateral: [0.6, 1], clumping: 0.7 },
    { role: 'flank', share: [0.04, 0.1], depth: [0.3, 0.85], lateral: [0.4, 1], clumping: 0.6 },
  ],
  layers: {
    count: [3, 4],
    defaultCount: 3,
    steps: [30, 40, 50],
    byRole: { base: 1, highland: 1, wild: 1, expansion: 'depth', flank: 'depth', open: 'depth', contested: 0, water: 0 },
    depthBands: [0.5, 0.9],
    baseSpan: 0.5,
    rimRise: 1,
  },
  routes: { entrances: [1, 3], defaultEntrances: 2, chokes: 'normal' },
  rims: { weights: { steepBank: 3, cliff: 2, brokenCliff: 1, woodedBank: 1 } },
  mountains: 'medium',
  water: { crossings: 2, crossingKind: 'fords', ponds: [2, 4], pondLayer: 0.5, streams: 3, chances: { river: { none: 0.54, narrow: 0.32, wide: 0.14 }, forms: { gorge: 3, winding: 2, brook: 2, broad: 1, braided: 0.5 }, confluence: 0.2, lake: 0.34, lakeForms: { tarn: 3, chain: 2, large: 1.5, isle: 1, marsh: 0.7 }, secondLake: 0.25 } },
  biomes: ['dry', 'dunland', 'rohan', 'dale', 'alpine', 'temperate'],
  trails: 0.3,
  references: ['Fall Back', 'Weather Hills', 'Anfalas', 'Dol Guldur'],
};
