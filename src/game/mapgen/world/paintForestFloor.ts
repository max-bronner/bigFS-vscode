import type { WorldPoint } from '../layoutAnchors';
import { createPlanGrid, blurField, sampleField } from '../plan/planGrid';
import { NATURAL_SHARES, sampleNaturalField } from '../plan/naturalFields';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { GroundSet } from './groundSets';
import { GROUND_PARTS, mergeSpeckles, type GroundPlan } from './planGroundTypes';

const DENSITY_RADIUS = 3;

const FLOOR_DENSITY = 0.032;

const FRAY_SCALE = 140;
const FRAY_SHARE = 0.4;

const AREA_SCALE = 1100;

export const paintForestFloor = (plan: GroundPlan, terrain: ShapedTerrain, trees: readonly WorldPoint[], sets: readonly GroundSet[]): GroundPlan => {
  const { width, height } = plan;
  const count = width * height;
  const grid = createPlanGrid(width, height, terrain.settings.border);
  const field = (scale: number, salt: number) => {
    const spec = { scale, seed: (terrain.settings.seed | 0) ^ salt, octaves: 2 };

    return terrain.hasNaturalDetails ? sampleNaturalField(grid, terrain.graph.anchors, spec, NATURAL_SHARES.ground) : sampleField(grid, terrain.graph.anchors, spec);
  };
  const trunks = new Float32Array(count);

  for (const [x, y] of trees) {
    const [column, row] = grid.toSample(x, y).map(Math.round);

    if (column >= 0 && row >= 0 && column < width && row < height) {
      trunks[row * width + column]++;
    }
  }
  const density = blurField(trunks, width, height, DENSITY_RADIUS);
  const fray = field(FRAY_SCALE, 0x0f1c);
  const area = field(AREA_SCALE, 0x0f2d);
  const names = [...plan.names];
  const types = Uint16Array.from(plan.types);
  const parts = Uint8Array.from(plan.parts);
  const floor = GROUND_PARTS.indexOf('floor');
  const dirt = GROUND_PARTS.indexOf('dirt');
  const toType = (name: string) => {
    const index = names.indexOf(name);

    return index >= 0 ? index : names.push(name) - 1;
  };

  for (let at = 0; at < count; at++) {
    if (parts[at] > dirt || density[at] < FLOOR_DENSITY * (1 - FRAY_SHARE + 2 * FRAY_SHARE * fray[at])) {
      continue;
    }
    const pool = sets[plan.biomes[at]]?.floor ?? [];

    if (pool.length) {
      types[at] = toType(pool[Math.min(pool.length - 1, Math.floor(area[at] * pool.length))]);
      parts[at] = floor;
    }
  }
  mergeSpeckles({ width, height, types, parts }, (part) => part <= dirt);
  return { ...plan, names, types, parts, ranks: Uint8Array.from(parts, (part) => part + 1) };
};
