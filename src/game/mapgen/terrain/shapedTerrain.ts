import type { ShapedFall } from './dressFalls';
import type { RiverNature } from '../plan/riverNature';
import type { SketchMasks } from '../sketch/sketchPlan';
import type { CarvedWater } from './carveWater';
import type { CliffShore } from './listCliffShores';
import type { BarrierPlan } from '../plan/planBarriers';
import type { LayoutGraph, PlanRules } from '../plan/planLayoutGraph';
import type { TerracePlan } from '../plan/planTerraces';
import type { TerrainPlanSettings } from './terrainPlanSettings';
import type { GroundWater, MapGround } from '../../../formats/map/mapGround';

export const HEIGHT_STEP = 10 / 256;

export interface ShapedTerrain {
  settings: TerrainPlanSettings;
  rules: PlanRules;
  graph: LayoutGraph;
  terraces: TerracePlan;
  barriers: BarrierPlan;
  water: CarvedWater;
  samples: Uint16Array;
  planes: Uint8Array;
  unreachable: number;
  ground: MapGround;
  walked: MapGround;
  hasNaturalDetails?: boolean;
  hasRouteTrails?: boolean;
  sea?: Uint8Array;
  cliffShores?: CliffShore[];
  falls?: readonly ShapedFall[];
  river?: { nature: RiverNature; seed: number };
  sketch?: SketchMasks;
}

export const listGroundWater = (water: CarvedWater): GroundWater[] => [
  ...water.standing.map(({ height, points }) => ({ height, points })),
  ...water.ribbons.flatMap(({ height, lines }) => lines.slice(1).map(({ a, b }, at): GroundWater => ({ height, points: [lines[at].a, a, b, lines[at].b] }))),
];
