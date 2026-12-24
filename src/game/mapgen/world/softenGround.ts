import { toPlainAnchors } from '../layoutAnchors';
import { createPlanGrid, sampleField } from '../plan/planGrid';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { BRIDGED_CONTRAST, BRIDGE_SHARE, measureContrast, measureMismatch, type GroundSet } from './groundSets';
import { GROUND_PARTS, mergeSpeckles, type GroundPlan } from './planGroundTypes';

const BAND_REACH: [number, number] = [1, 3.4];

const NARROW_BAND = 0.55;

const BAND_SCALE = 110;

const BAND_ROUNDS = 3;

const THIN_ROUNDS = 6;

const CLIFF = GROUND_PARTS.indexOf('cliff');
const BED = GROUND_PARTS.indexOf('bed');
const FORD = GROUND_PARTS.indexOf('ford');

const isFixed = (part: number) => part === CLIFF || part === BED || part === FORD;

const isWet = (part: number) => part === BED || part === FORD;

type Colour = readonly [number, number, number];

export const bridgeContrasts = (plan: GroundPlan, terrain: ShapedTerrain, sets: readonly GroundSet[]): GroundPlan => {
  const { width, height } = plan;
  const known = sets.find((set) => set.colours)?.colours;

  if (!known) {
    return plan;
  }
  const names = [...plan.names];
  const types = Uint16Array.from(plan.types);
  const parts = Uint8Array.from(plan.parts);
  const count = width * height;
  const toIndex = (name: string) => {
    const index = names.indexOf(name);

    return index >= 0 ? index : names.push(name) - 1;
  };
  const dryPool = [
    ...new Set(sets.flatMap((set) => [...set.bridge, ...set.grass.map(([name]) => name), ...set.dirt, ...set.path, ...set.floor, ...set.shore, ...set.beach, ...set.wetSand, ...set.drySand, ...set.grassySand])),
  ].filter((name) => known.has(name.toLowerCase()));
  const wetPool = [...new Set(sets.flatMap((set) => [...set.shelf, ...set.shore, ...set.beach, ...set.wetSand, ...set.bed, ...set.seabed]))].filter((name) => known.has(name.toLowerCase()));
  const colourOf = (type: number): Colour | undefined => known.get(names[type].toLowerCase());
  const contrasts = new Map<number, number>();
  const contrastOf = (a: number, b: number): number => {
    const key = Math.min(a, b) * 0x10000 + Math.max(a, b);
    let contrast = contrasts.get(key);

    if (contrast === undefined) {
      const [from, to] = [colourOf(a), colourOf(b)];

      contrast = from && to ? measureContrast(from, to) : 0;
      contrasts.set(key, contrast);
    }
    return contrast;
  };
  const bridges = new Map<number, number>();
  const getBridge = (a: number, b: number, isUnderWater: boolean): number => {
    const key = (Math.min(a, b) * 0x10000 + Math.max(a, b)) * 2 + Number(isUnderWater);
    let bridge = bridges.get(key);

    if (bridge === undefined) {
      const ends = [colourOf(a)!, colourOf(b)!];
      const contrast = contrastOf(a, b);
      let least = Infinity;
      let found: string | undefined;

      for (const name of isUnderWater ? wetPool : dryPool) {
        const colour = known.get(name.toLowerCase())!;
        const cost = Math.max(...ends.map((end) => measureMismatch(end, colour)));

        if (cost < least && ends.every((end) => measureContrast(end, colour) <= contrast * BRIDGE_SHARE)) {
          least = cost;
          found = name;
        }
      }
      bridge = found === undefined ? -1 : toIndex(found);
      bridges.set(key, bridge);
    }
    return bridge;
  };
  const grid = createPlanGrid(width, height, terrain.settings.border);
  const noise = sampleField(grid, toPlainAnchors(terrain.graph.anchors), { scale: BAND_SCALE, seed: (terrain.settings.seed | 0) ^ 0x2be1, octaves: 3 });
  const bridged = new Uint8Array(count);
  const isUnder = (a: number, b: number): boolean => {
    const [partA, partB] = [parts[a], parts[b]];

    if (partA === CLIFF) {
      return false;
    }
    if (isWet(partA) !== isWet(partB)) {
      return isWet(partA) && partB !== CLIFF;
    }
    if (!!bridged[a] !== !!bridged[b]) {
      return !bridged[a];
    }
    return partA < partB || (partA === partB && types[a] < types[b]);
  };

  for (let round = 1; round <= BAND_ROUNDS; round++) {
    const nearest = new Float32Array(count).fill(Infinity);
    const chosen = new Int32Array(count).fill(-1);

    for (let at = 0; at < count; at++) {
      const x = at % width;
      const y = (at - x) / width;

      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (next < 0 || next >= count || types[next] === types[at] || parts[next] === CLIFF || contrastOf(types[at], types[next]) <= BRIDGED_CONTRAST || !isUnder(at, next)) {
          continue;
        }
        const isNarrow = parts[next] === parts[at];
        const share = Math.min(1, Math.max(0, 0.5 + (noise[at] - 0.5) * 2));
        const reach = (BAND_REACH[0] + BAND_REACH[1] * share) * (isNarrow ? NARROW_BAND : 1);
        const cells = Math.floor(reach);

        for (let dy = -cells; dy <= cells; dy++) {
          for (let dx = -cells; dx <= cells; dx++) {
            const cell = at + dy * width + dx;
            const distance = Math.hypot(dx, dy);

            if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height || distance > reach || distance >= nearest[cell]) {
              continue;
            }
            if ((cell === at || isUnder(cell, next)) && contrastOf(types[cell], types[next]) > BRIDGED_CONTRAST) {
              const bridge = getBridge(types[cell], types[next], isWet(parts[cell]));

              if (bridge >= 0) {
                nearest[cell] = distance;
                chosen[cell] = bridge;
              }
            }
          }
        }
      }
    }
    let laid = 0;

    for (let at = 0; at < count; at++) {
      if (chosen[at] >= 0 && chosen[at] !== types[at]) {
        types[at] = chosen[at];
        bridged[at] = round;
        laid++;
      }
    }
    if (!laid) {
      break;
    }
  }
  return { ...plan, names, types, parts };
};

export const dropThinParts = (plan: Pick<GroundPlan, 'width' | 'height' | 'types' | 'parts'>): number => {
  const { width, height, types, parts } = plan;
  let dropped = 0;

  for (let round = 0; round < THIN_ROUNDS; round++) {
    let changed = 0;

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const at = y * width + x;
        const isLike = (dx: number, dy: number) => types[at + dy * width + dx] === types[at];

        if (isFixed(parts[at]) || [-1, 1].some((dx) => [-1, 1].some((dy) => isLike(dx, 0) && isLike(0, dy) && isLike(dx, dy)))) {
          continue;
        }
        const around = new Map<number, { cells: number; part: number }>();

        for (const [dx, dy, weight] of [[1, 0, 2], [-1, 0, 2], [0, 1, 2], [0, -1, 2], [1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -1, 1]]) {
          const next = at + dy * width + dx;

          if (types[next] !== types[at] && !isFixed(parts[next])) {
            around.set(types[next], { cells: (around.get(types[next])?.cells ?? 0) + weight, part: parts[next] });
          }
        }
        const [most] = [...around].sort((a, b) => b[1].cells - a[1].cells || a[0] - b[0]);

        if (most) {
          types[at] = most[0];
          parts[at] = most[1].part;
          changed++;
        }
      }
    }
    dropped += changed;
    if (!changed) {
      break;
    }
  }
  return dropped;
};

export const softenGround = (plan: GroundPlan, terrain: ShapedTerrain, sets: readonly GroundSet[]): GroundPlan => {
  const bridged = bridgeContrasts(plan, terrain, sets);
  const softened: GroundPlan = { ...bridged, types: Uint16Array.from(bridged.types), parts: Uint8Array.from(bridged.parts) };

  dropThinParts(softened);
  mergeSpeckles(softened, (part) => !isFixed(part));
  return { ...softened, ranks: Uint8Array.from(softened.parts, (part) => part + 1) };
};
