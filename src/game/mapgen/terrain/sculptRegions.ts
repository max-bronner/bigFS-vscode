import { CELL_SIZE } from '../../../formats/map/mapGround';
import { getValueNoise } from '../noise';
import type { FarmZone } from '../farmZones';
import { BANK_WIDTH } from '../plan/planLayoutGraph';
import { measureChamfer, measureSignedDistance } from '../plan/planGrid';
import { NATURAL_SHARES, sampleNaturalField } from '../plan/naturalFields';
import { PAD_MARGIN, SLOPE_BAND_GRADIENT } from '../plan/layTerraces';
import { forEachInDisc, forEachInRamp, holdRampLayers } from '../plan/planTerraces';
import { RIM_STYLES, type RimStyle } from '../archetypes/archetypeTypes';
import type { MapPlan } from '../plan/planMap';
import { getEdgeKey } from '../plan/planRegions';

const CLIFF_FALL: [number, number] = [14, 30];
const BROKEN_FALL: [number, number] = [10, 60];

const BANK_GRADIENT = 0.75;

const RAMP_FLARE = 0.45;
const RAMP_WANDER = 12;

const getRampHalfWidth = (ramp: { width: number; length: number; centre: readonly [number, number] }, along: number, side: number): number => {
  const end = Math.min(1, Math.abs((2 * along) / Math.max(1, ramp.length)));

  return (ramp.width / 2) * (1 + RAMP_FLARE * end * end) + RAMP_WANDER * (getValueNoise(along, side * 977 + ramp.centre[0], 90, Math.round(ramp.centre[1])) - 0.5) * 2;
};


const LEDGE: [number, number] = [36, 56];
const STEP_FALL = 12;

const RIM_JAG: Record<RimStyle, number> = { cliff: 9, steepBank: 6, brokenCliff: 14, slopeBand: 0, steppedTerraces: 6, woodedBank: 6 };

const STYLE_REACH = 30;

const ROLL_HEIGHT = 6;
const KNOLL_HEIGHT = 5;

const RIM_CALM = 50;
const RAMP_CALM = 60;
const PAD_CALM = 80;

const WATER_CALM = 200;




export interface SculptedTerrain {
  heights: Float32Array;
  layers: Uint8Array;
  wild: Uint8Array;
  barriers: Uint8Array;
  rimStyles: Uint8Array;
  farms: FarmZone[];
}

const getRimShare = (style: RimStyle, step: number, edge: number, noise: number): number => {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));

  switch (style) {
    case 'slopeBand':
      return clamp(0.5 + (edge * SLOPE_BAND_GRADIENT) / step);
    case 'steepBank':
    case 'woodedBank':
      return clamp(0.5 + (edge * BANK_GRADIENT) / step);
    case 'brokenCliff':
      return clamp(0.5 + edge / (BROKEN_FALL[0] + (BROKEN_FALL[1] - BROKEN_FALL[0]) * noise * noise));
    case 'steppedTerraces': {
      const ledge = (LEDGE[0] + (LEDGE[1] - LEDGE[0]) * noise) / 2;

      return 0.5 * clamp(0.5 + (edge + ledge) / STEP_FALL) + 0.5 * clamp(0.5 + (edge - ledge) / STEP_FALL);
    }
    default:
      return clamp(0.5 + edge / (CLIFF_FALL[0] + (CLIFF_FALL[1] - CLIFF_FALL[0]) * noise));
  }
};

export const sculptRegions = (plan: MapPlan, layerHeights: readonly number[], regionLayers: readonly number[], seed: number): SculptedTerrain => {
  const { grid, graph, roles, anchors, rims, routes, rules } = plan;
  const { width, height } = grid;
  const count = width * height;
  const field = (scale: number, salt: number, octaves = 2, isRidged = false) => sampleNaturalField(grid, anchors, { scale, seed: seed ^ salt, octaves, isRidged }, NATURAL_SHARES.terraces);
  const layers = Uint8Array.from(plan.terraces.layers);
  const isWild = Uint8Array.from(plan.terraces.wild);
  const { farms } = plan;

  for (const ramp of routes.ramps) {
    holdRampLayers(grid, layers, ramp);
  }

  const findRimStyle = (a: number, layerA: number, b: number, layerB: number): RimStyle => {
    const direct = rims.byEdge.get(getEdgeKey(a, b));

    if (direct) {
      return direct.style;
    }
    for (const region of a === b ? [a] : [a, b]) {
      const other = regionLayers[region] === layerA ? layerB : layerA;

      for (const next of graph.regions[region].neighbours) {
        const rim = regionLayers[next] === other ? rims.byEdge.get(getEdgeKey(region, next)) : undefined;

        if (rim) {
          return rim.style;
        }
      }
    }
    return rims.styles[0] ?? 'cliff';
  };

  const rimStyles = new Uint8Array(count);
  const queue = new Int32Array(count);
  const reached = new Int16Array(count).fill(-1);
  let head = 0;
  let tail = 0;

  for (let at = 0; at < count; at++) {
    const x = at % width;

    for (const next of [x < width - 1 ? at + 1 : -1, at + width < count ? at + width : -1, x > 0 ? at - 1 : -1, at >= width ? at - width : -1]) {
      if (next >= 0 && layers[next] !== layers[at]) {
        rimStyles[at] = RIM_STYLES.indexOf(findRimStyle(graph.labels[at], layers[at], graph.labels[next], layers[next])) + 1;
        reached[at] = 0;
        queue[tail++] = at;
        break;
      }
    }
  }
  while (head < tail) {
    const at = queue[head++];
    const x = at % width;

    if (reached[at] >= STYLE_REACH) {
      continue;
    }
    for (const next of [x < width - 1 ? at + 1 : -1, at + width < count ? at + width : -1, x > 0 ? at - 1 : -1, at >= width ? at - width : -1]) {
      if (next >= 0 && reached[next] < 0) {
        reached[next] = reached[at] + 1;
        rimStyles[next] = rimStyles[at];
        queue[tail++] = next;
      }
    }
  }

  const rimNoise = field(240, 0x0d1f);
  const jagNoise = field(60, 0x2e8a);
  const heights = new Float32Array(count).fill(layerHeights[0]);
  const rimDistance = new Float32Array(count).fill(Infinity);
  const barriers = new Uint8Array(count);

  for (let layer = 1; layer < layerHeights.length; layer++) {
    const step = layerHeights[layer] - layerHeights[layer - 1];
    const distance = measureSignedDistance(Uint8Array.from(layers, (value) => (value >= layer ? 1 : 0)), width, height);
    const rise = new Float32Array(count);

    for (let at = 0; at < count; at++) {
      const style = RIM_STYLES[(rimStyles[at] || 1) - 1];
      const edge = distance[at] * CELL_SIZE + (jagNoise[at] - 0.5) * 2 * RIM_JAG[style];

      rise[at] = step * getRimShare(style, step, edge, rimNoise[at]);
      rimDistance[at] = Math.min(rimDistance[at], Math.abs(distance[at] * CELL_SIZE));
      if ((style === 'steepBank' || style === 'woodedBank') && Math.abs(edge) < (step / BANK_GRADIENT) * 0.4) {
        barriers[at] = 1;
      }
    }
    for (const ramp of routes.ramps) {
      const part = layer - 1 - ramp.lower;

      if (part >= 0 && part < ramp.rise) {
        forEachInRamp(grid, ramp, (ramp.width / 2) * RAMP_FLARE + RAMP_WANDER, (at, along, across) => {
          if (Math.abs(across) <= getRampHalfWidth(ramp, along, Math.sign(across)) && Math.abs(along) <= ramp.length / 2) {
            rise[at] = step * Math.min(1, Math.max(0, (0.5 + along / ramp.length) * ramp.rise - part));
            barriers[at] = 0;
          }
        });
      }
    }
    for (let at = 0; at < count; at++) {
      heights[at] += rise[at];
    }
  }

  for (const ramp of routes.ramps) {
    const top = layerHeights[ramp.lower + ramp.rise] - layerHeights[ramp.lower];
    const flank = top / BANK_GRADIENT;

    forEachInRamp(grid, ramp, flank + (ramp.width / 2) * RAMP_FLARE + RAMP_WANDER, (at, along, across) => {
      const side = Math.abs(across) - getRampHalfWidth(ramp, along, Math.sign(across));

      if (side <= 0 || Math.abs(along) > ramp.length / 2) {
        return;
      }
      const incline = layerHeights[ramp.lower] + top * Math.min(1, Math.max(0, 0.5 + along / ramp.length));
      const bank = incline - side * BANK_GRADIENT;

      if (bank > heights[at] + 1) {
        heights[at] = bank;
        barriers[at] = 1;
      }
    });
  }

  const level = Float32Array.from(rimDistance, (distance) => Math.min(1, Math.max(0, (distance - 10) / RIM_CALM)));
  const calm = (centre: readonly [number, number], radius: number, floor = 0) =>
    forEachInDisc(grid, [centre[0], centre[1]], radius + PAD_CALM, (at, distance) => {
      level[at] = Math.min(level[at], Math.max(floor, (distance - radius) / PAD_CALM));
    });

  for (const ramp of routes.ramps) {
    forEachInRamp(grid, ramp, RAMP_CALM, (at) => (level[at] = 0));
  }
  roles.starts.forEach((start) => calm(start, rules.castleRadius + PAD_MARGIN));
  farms.forEach((farm) => calm(farm.centre, farm.radius, 0.4));
  const wet = new Uint8Array(count);
  const lakeRegions = new Set(plan.water.lakes.flatMap((lake) => lake.regions));

  for (const course of plan.water.courses) {
    for (const { point, halfWidth } of course.stations) {
      forEachInDisc(grid, point, halfWidth + BANK_WIDTH, (at) => (wet[at] = 1));
    }
  }
  graph.labels.forEach((label, at) => lakeRegions.has(label) && (wet[at] = 1));
  if (plan.water.courses.length || lakeRegions.size) {
    const fromWater = measureChamfer(wet, width, height, 1);

    for (let at = 0; at < count; at++) {
      level[at] = Math.min(level[at], (fromWater[at] * CELL_SIZE) / WATER_CALM);
    }
  }
  const rolls = field(320, 0x51a3, 3);
  const knolls = field(200, 0x2c4d, 1);

  for (let at = 0; at < count; at++) {
    heights[at] += ((rolls[at] - 0.5) * 2 * ROLL_HEIGHT + (knolls[at] - 0.5) * 2 * KNOLL_HEIGHT) * level[at];
  }

  return { heights, layers, wild: isWild, barriers, rimStyles, farms };
};
