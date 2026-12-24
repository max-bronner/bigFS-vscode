import { l10n } from '../../../core/l10n';
import type { Archetype } from './archetypeTypes';

export const FOREST_REALM: Archetype = {
  id: 'forestRealm',
  label: l10n.t('Forest realm'),
  summary: l10n.t('Bases in clearings among dense woods, glades and winding paths'),
  players: [2, 8],
  typicalPlayers: 4,
  symmetries: ['rotational', 'mirror'],
  layouts: ['ring', 'corners', 'lines'],
  roles: [
    { role: 'base', share: [0.24, 0.32], depth: [0, 0.55], clumping: 0.8 },
    { role: 'wild', share: [0.05, 0.1], edge: [0, 240], clumping: 0.6 },
    { role: 'expansion', share: [0.06, 0.1], depth: [0.45, 0.8], perPlayer: 1, clumping: 0.85 },
    { role: 'contested', share: [0.05, 0.1], depth: [0.8, 1], centre: [0, 0.6], clumping: 0.8 },
    { role: 'flank', share: [0.08, 0.16], depth: [0.3, 1], lateral: [0.4, 1], clumping: 0.5 },
  ],
  layers: {
    count: [1, 2],
    defaultCount: 2,
    steps: [25, 30, 40],
    byRole: { base: 1, expansion: 1, flank: 1, highland: 1, wild: 1, open: 'between', contested: 0, water: 0 },
    baseSpan: 0.3,
  },
  routes: { entrances: [2, 3], defaultEntrances: 2, chokes: 'normal' },
  rims: { weights: { woodedBank: 4, steepBank: 2, slopeBand: 1 }, dominant: 'woodedBank' },
  mountains: 'low',
  water: { crossings: 2, crossingKind: 'fords', ponds: [2, 4], pondLayer: 0, streams: 3, chances: { river: { none: 0.52, narrow: 0.3, wide: 0.18 }, forms: { brook: 3, winding: 3, broad: 2, braided: 0.5 }, confluence: 0.35, lake: 0.36, lakeForms: { marsh: 3.5, large: 1, isle: 1.5, chain: 2, oxbow: 2 }, secondLake: 0.35 } },
  forests: { level: 'deep', denseWoods: 5 },
  biomes: ['woodland', 'fangorn', 'lorien', 'mirkwood', 'ithilien', 'shire'],
  trails: 0.5,
  references: ['Fangorn', 'Lorien', 'Mirkwood'],
};
