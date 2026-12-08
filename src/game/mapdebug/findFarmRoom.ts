import { countFarmSpots, findFarmSpots, type BuildRule } from '../../formats/map/mapCheck';
import type { MapGround } from '../../formats/map/mapGround';
import type { DebugCheckResult } from './debugFinding';
import type { DebugStart } from './findCrowdedStarts';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

export interface FarmRule extends BuildRule {
  castleRadius: number;
  farmRadius: number;
  claimCellSize: number;
}

export const findFarmRoom = (ground: MapGround, starts: readonly DebugStart[], rule: FarmRule): DebugCheckResult => {
  if (!(rule.farmRadius > 0)) {
    return { id: 'farmSpots', findings: [] };
  }
  const spots = findFarmSpots(starts, ground, rule, rule.castleRadius, rule.farmRadius, rule.claimCellSize);
  const counts = countFarmSpots(spots, starts.length);
  const fewest = Math.min(...counts);
  const most = Math.max(...counts);

  return {
    id: 'farmSpots',
    findings: [
      { severity: 'note', message: l10n.t('{0} on the map (radius {1})', formatCount(spots.length, l10n.t('farm spot'), l10n.t('farm spots')), rule.farmRadius), at: [ground.playable[0]?.[0] / 2 || 0, ground.playable[0]?.[1] / 2 || 0] },
      ...starts.map((start, at) => ({
        severity: counts[at] < most - 1 && counts[at] === fewest ? ('warning' as const) : ('note' as const),
        message: l10n.t('{0}: {1} in its area', start.name, formatCount(counts[at], l10n.t('farm spot'), l10n.t('farm spots'))),
        at: [start.x, start.y] as [number, number],
      })),
    ],
    points: spots.map((spot) => [spot.x, spot.y]),
  };
};
