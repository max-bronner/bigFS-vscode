import { CELL_SIZE } from '../../../formats/map/mapGround';
import { getFractalNoise, getValueNoise, smoothstep } from '../noise';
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
const BROKEN_FALL: [number, number] = [12, 30];

const BANK_GRADIENT = 0.75;

const RAMP_FLARE = 0.45;
const RAMP_WANDER = 20;

const RAMP_BEND = 26;
const RAMP_SAG = 0.13;
const RAMP_CANT = 7;
const RAMP_ROLL = 2.6;
const RAMP_ROLL_SCALE = 75;

const RAMP_END_WANDER = 17;
const RAMP_END_SCALE = 70;
const RAMP_EASE = 0.38;

const FLANK_GRADIENTS: [number, number] = [0.32, 0.95];
const FLANK_SCALE = 130;

const CUT_REACH = 110;

const WALKED_FLANK = 0.6;

const getRampHalfWidth = (ramp: { width: number; length: number; centre: readonly [number, number] }, along: number, side: number): number => {
  const end = Math.min(1, Math.abs((2 * along) / Math.max(1, ramp.length)));

  return (ramp.width / 2) * (1 + RAMP_FLARE * end * end) + RAMP_WANDER * (getValueNoise(along, side * 977 + ramp.centre[0], 90, Math.round(ramp.centre[1])) - 0.5) * 2;
};


const getRampBend = (ramp: { length: number; centre: readonly [number, number] }, along: number): number => {
  const share = Math.min(1, Math.max(0, 0.5 + along / ramp.length));

  return Math.sin(Math.PI * share) * RAMP_BEND * (getValueNoise(ramp.centre[0], ramp.centre[1], 37, 0x2be) - 0.5) * 2;
};

const getRampClimb = (ramp: { width: number; length: number; centre: readonly [number, number] }, climb: number, along: number, across: number): number => {
  const wander = (getValueNoise(across, Math.sign(along) * 331, RAMP_END_SCALE, 0x5ad ^ Math.round(ramp.centre[0])) - 0.5) * 2 * RAMP_END_WANDER * Math.min(1, (4 * Math.abs(along)) / ramp.length);
  const even = Math.min(1, Math.max(0, 0.5 + (along + wander) / (ramp.length - 2 * RAMP_END_WANDER)));
  const share = even - (RAMP_EASE * Math.sin(2 * Math.PI * even)) / (2 * Math.PI);
  const own = (salt: number) => (getValueNoise(ramp.centre[0], ramp.centre[1], 37, salt) - 0.5) * 2;
  const free = Math.sin(Math.PI * even);
  const side = (2 * across) / ramp.width;
  const sag = free * RAMP_SAG * (own(0x5a9) * 0.7 + (getValueNoise(along, across, ramp.length * 0.45, 0x5aa ^ Math.round(ramp.centre[0])) - 0.5) * 1.3);
  const roll = (getFractalNoise(along, across, RAMP_ROLL_SCALE, 0x5ab ^ Math.round(ramp.centre[1]), 2) - 0.5) * 2 * RAMP_ROLL;

  return climb * (share + sag) + free * (own(0x5ac) * RAMP_CANT * side + roll);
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

const RAMP_FLAT = 20;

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
        forEachInRamp(grid, ramp, (ramp.width / 2) * RAMP_FLARE + RAMP_WANDER + RAMP_BEND, (at, along, off) => {
          const across = off - getRampBend(ramp, along);

          if (Math.abs(across) <= getRampHalfWidth(ramp, along, Math.sign(across)) && Math.abs(along) <= ramp.length / 2) {
            rise[at] = part ? 0 : getRampClimb(ramp, layerHeights[ramp.lower + ramp.rise] - layerHeights[ramp.lower], along, across);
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
    const flank = top / FLANK_GRADIENTS[0];

    forEachInRamp(grid, ramp, flank + (ramp.width / 2) * RAMP_FLARE + RAMP_WANDER + RAMP_BEND, (at, along, off) => {
      const across = off - getRampBend(ramp, along);
      const side = Math.abs(across) - getRampHalfWidth(ramp, along, Math.sign(across));

      if (side <= 0 || Math.abs(along) > ramp.length / 2) {
        return;
      }
      const edge = Math.sign(across) * getRampHalfWidth(ramp, along, Math.sign(across));
      const incline = layerHeights[ramp.lower] + getRampClimb(ramp, top, along, edge);
      const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
      const gradient = FLANK_GRADIENTS[0] + (FLANK_GRADIENTS[1] - FLANK_GRADIENTS[0]) * getFractalNoise(x, y, FLANK_SCALE, seed ^ 0xf1a, 2);
      const bank = incline - side * gradient;

      const shoulder = incline + side * gradient;

      if (heights[at] > shoulder + 1 && !isWild[at] && side < CUT_REACH) {
        heights[at] = shoulder + (heights[at] - shoulder) * smoothstep(CUT_REACH * 0.6, CUT_REACH, side);
        barriers[at] = gradient > WALKED_FLANK ? 1 : 0;
      } else if (bank > heights[at] + 1) {
        heights[at] = bank;
        barriers[at] = gradient > WALKED_FLANK ? 1 : 0;
      }
    });
  }

  const level = Float32Array.from(rimDistance, (distance) => Math.min(1, Math.max(0, (distance - 10) / RIM_CALM)));
  const calm = (centre: readonly [number, number], radius: number, floor = 0) =>
    forEachInDisc(grid, [centre[0], centre[1]], radius + PAD_CALM, (at, distance) => {
      level[at] = Math.min(level[at], Math.max(floor, (distance - radius) / PAD_CALM));
    });

  for (const ramp of routes.ramps) {
    forEachInRamp(grid, ramp, RAMP_CALM * 2, (at, along, across) => {
      const distance = Math.hypot(Math.max(0, Math.abs(along) - ramp.length / 2), Math.max(0, Math.abs(across) - ramp.width / 2));

      level[at] = Math.min(level[at], Math.max(0, (distance - RAMP_FLAT) / (RAMP_CALM * 1.6)));
    });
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
