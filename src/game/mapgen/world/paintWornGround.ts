import { createFieldWarp, warpField } from '../plan/naturalFields';
import { createPlanGrid, sampleField } from '../plan/planGrid';
import { forEachInDisc } from '../plan/planTerraces';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { GroundSet } from './groundSets';
import type { ObjectRole, WorldObject } from './objectSets';
import { GROUND_PARTS, mergeSpeckles, type GroundPlan } from './planGroundTypes';

const WORN_REACH: Partial<Record<ObjectRole, number>> = { house: 45, camp: 34, lumber: 30, capture: 85, creep: 95, tower: 45, ruin: 60 };

const WEAR_SHARES: Partial<Record<ObjectRole, number>> = { ruin: 0.25 };

const WEAR_FALLOFF = 1.7;
const WORN_LINE = (1 - 1 / WEAR_FALLOFF ** 2) ** 2;

const FRAY_SCALE = 80;
const FRAY_SHARE = 0.85;

const WARP_SCALE = 160;
const WARP_REACH = 2.5;

const MOTTLE_SCALE = 70;
const MOTTLE_LINE = 0.56;

export const paintWornGround = (plan: GroundPlan, terrain: ShapedTerrain, objects: readonly WorldObject[], sets: readonly GroundSet[]): GroundPlan => {
  const { width, height } = plan;
  const grid = createPlanGrid(width, height, terrain.settings.border);
  const field = (scale: number, salt: number, octaves: number) => sampleField(grid, toPlainAnchors(terrain.graph.anchors), { scale, seed: (terrain.settings.seed | 0) ^ salt, octaves });
  const fray = field(FRAY_SCALE, 0x3a17, 3).map((value) => Math.min(1, Math.max(0, 0.5 + (value - 0.5) * 1.8)));
  const mottle = field(MOTTLE_SCALE, 0x3a71, 2);
  const wear = new Float32Array(width * height);
  const names = [...plan.names];
  const types = Uint16Array.from(plan.types);
  const parts = Uint8Array.from(plan.parts);
  const dirt = GROUND_PARTS.indexOf('dirt');
  const toType = (name: string) => {
    const index = names.indexOf(name);

    return index >= 0 ? index : names.push(name) - 1;
  };

  for (const { role, x, y } of objects) {
    const reach = (WORN_REACH[role] ?? 0) * WEAR_FALLOFF;
    const share = WEAR_SHARES[role] ?? 1;
    const point: WorldPoint = [x, y];

    if (reach) {
      forEachInDisc(grid, point, reach, (at, distance) => {
        wear[at] += share * (1 - (distance / reach) ** 2) ** 2;
      });
    }
  }
  const warped = warpField(wear, createFieldWarp(field(WARP_SCALE, 0x3a5b, 2), width, height, WARP_REACH), width, height);

  for (let at = 0; at < wear.length; at++) {
    const pool = sets[plan.biomes[at]]?.dirt ?? [];

    if (pool.length && parts[at] < dirt && warped[at] > WORN_LINE * (1 - FRAY_SHARE + 2 * FRAY_SHARE * fray[at])) {
      types[at] = toType(pool[mottle[at] > MOTTLE_LINE ? Math.min(1, pool.length - 1) : 0]);
      parts[at] = dirt;
    }
  }
  mergeSpeckles({ width, height, types, parts }, (part) => part <= dirt);
  return { ...plan, names, types, parts, ranks: Uint8Array.from(parts, (part) => part + 1) };
};
