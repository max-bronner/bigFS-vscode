import { planFarmZones, type FarmZone, type FarmZoneRules } from '../farmZones';
import type { LayoutAnchors } from '../layoutAnchors';
import type { PlanGrid } from './planGrid';
import { forEachInDisc } from './planTerraces';
import type { RolePlan } from './growRoles';
import type { RegionGraph } from './planRegions';

export const FARMS_WANTED = 4;

const FARM_HOLD = 0.95;

export const planFarms = (grid: PlanGrid, anchors: LayoutAnchors, graph: RegionGraph, roles: RolePlan, rules: Pick<FarmZoneRules, 'castleRadius' | 'farmRadius'>, players: number): FarmZone[] => {
  if (!players) {
    return [];
  }
  return planFarmZones(anchors, {
    castleRadius: rules.castleRadius,
    farmRadius: rules.farmRadius,
    wanted: FARMS_WANTED,
    isOpen: (centre, radius) => {
      const nearest = roles.starts.map(([x, y]) => Math.hypot(x - centre[0], y - centre[1]));
      const start = nearest.indexOf(Math.min(...nearest));
      let isClear = true;

      forEachInDisc(grid, centre, radius * FARM_HOLD, (at) => {
        const region = graph.labels[at];

        isClear &&= roles.roles[region] !== 'water' && roles.roles[region] !== 'contested' && !(roles.roles[region] === 'base' && roles.owners[region] !== start);
      });
      return isClear;
    },
  });
};
