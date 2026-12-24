import type { Archetype } from './archetypeTypes';
import { l10n } from '../../../core/l10n';

export const OPEN_STEPPE: Archetype = {
  id: 'openSteppe',
  label: l10n.t('Open steppe'),
  summary: l10n.t('Wide open ground with mesas for cover and few chokes'),
  players: [2, 8],
  typicalPlayers: 4,
  symmetries: ['rotational', 'mirror'],
  layouts: ['ring', 'corners', 'lines'],
  roles: [
    { role: 'base', share: [0.26, 0.36], depth: [0, 0.6], clumping: 0.85 },
    { role: 'wild', share: [0.06, 0.12], edge: [0, 260], clumping: 0.6 },
    { role: 'wild', share: [0.03, 0.06], depth: [0.6, 1], lateral: [0.35, 1], edge: [500, Infinity], clumping: 1, clusterRegions: 1 },
    { role: 'contested', share: [0.06, 0.12], depth: [0.75, 1], centre: [0, 0.6], clumping: 0.7 },
    { role: 'expansion', share: [0.05, 0.1], depth: [0.45, 0.85], perPlayer: 1, clumping: 0.8 },
    { role: 'highland', share: [0.02, 0.06], depth: [0.4, 1], lateral: [0.5, 1], clumping: 0.8, clusterRegions: 2 },
  ],
  layers: {
    count: [1, 2],
    defaultCount: 1,
    steps: [25, 30, 40],
    byRole: { highland: 1, wild: 1, base: 0, expansion: 0, contested: 0, flank: 0, open: 0, water: 0 },
    baseSpan: 0,
  },
  routes: { entrances: [3, 6], defaultEntrances: 4, chokes: 'open' },
  rims: { weights: { slopeBand: 3, steepBank: 1, brokenCliff: 1 } },
  mountains: 'medium',
  innerBarriers: 'mesas',
  water: { crossings: 2, crossingKind: 'fords', ponds: [1, 3], pondLayer: 0, streams: 1, chances: { river: { none: 0.54, narrow: 0.15, wide: 0.31 }, forms: { winding: 2, brook: 1, broad: 3, braided: 3 }, confluence: 0.35, lake: 0.3, lakeForms: { large: 2, marsh: 1.5, oxbow: 3, chain: 1.5, isle: 1 }, secondLake: 0.3 } },
  biomes: ['rhun', 'dry', 'rohan', 'harad', 'wasteland', 'mordor'],
  trails: 0.5,
  references: ['Tournament Hills', 'Rhun', 'Brown Lands'],
};
