import { l10n } from '../../../core/l10n';
import type { Archetype } from './archetypeTypes';

export const COAST_AND_ISLES: Archetype = {
  id: 'coastAndIsles',
  label: l10n.t('Coast and isles'),
  summary: l10n.t('Isles in a sea with waves on its beaches, joined by fords across the channels'),
  players: [2, 6],
  typicalPlayers: 2,
  symmetries: ['rotational', 'mirror'],
  layouts: ['ring', 'corners', 'lines'],
  roles: [
    { role: 'base', share: [0.22, 0.3], depth: [0, 0.55], edge: [420, Infinity], clumping: 0.8 },
    { role: 'water', share: [0.05, 0.09], depth: [0.75, 1], clumping: 0.9, shape: 'course' },
    { role: 'water', share: [0.18, 0.28], edge: [0, 420], clumping: 1 },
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
  water: { crossings: 2, crossingKind: 'mixed', ponds: [0, 1], pondLayer: 1, streams: 2, sea: 420 },
  biomes: ['belfalas', 'temperate', 'ithilien', 'forochel', 'harad', 'dry'],
  trails: 0.4,
  references: ['Umbar', 'Harlindon', 'Grey Havens', 'Belfalas'],
};
