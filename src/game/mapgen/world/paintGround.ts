import type { MapBlendRecord, MapTextureClass } from '../../../formats/map/mapBlendTiles';
import { NEIGHBOURS, createBlendRecordIndex, getBlendShape } from '../../terrain/blendGenerate';
import { getStampedTile } from '../../terrain/tileLayout';
import type { GroundPlan } from './planGroundTypes';

export interface PaintedGround {
  tiles: Uint16Array;
  blends: Uint32Array;
  extraBlends: Uint32Array;
  records: MapBlendRecord[];
  merged: number;
}

const CORNERS = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
] as const;

const getBit = (dx: number, dy: number) => 1 << NEIGHBOURS.findIndex((neighbour) => neighbour.dx === dx && neighbour.dy === dy);
const [EAST, NORTH, WEST, SOUTH] = [getBit(1, 0), getBit(0, 1), getBit(-1, 0), getBit(0, -1)];

const CORNER_NEIGHBOURS: Readonly<Record<number, number>> = {
  1: getBit(-1, -1),
  2: getBit(1, -1),
  4: getBit(-1, 1),
  8: getBit(1, 1),
  3: SOUTH,
  5: WEST,
  10: EAST,
  12: NORTH,
  7: SOUTH | WEST,
  11: SOUTH | EAST,
  13: NORTH | WEST,
  14: NORTH | EAST,
};

const OPPOSITE = [9, 6];

const EVERY_CORNER = 15;

interface CornerTypes {
  types: Uint16Array;
  ranks: Uint8Array;
}

const chooseCorners = (plan: GroundPlan, cliffs?: ArrayLike<number>): CornerTypes => {
  const { width, height } = plan;
  const columns = width + 1;
  const types = new Uint16Array(columns * (height + 1));
  const ranks = new Uint8Array(types.length);
  const isLocked = new Uint8Array(types.length);

  for (let y = 0; y <= height; y++) {
    for (let x = 0; x <= width; x++) {
      const corner = y * columns + x;
      let best = -1;

      for (let cy = Math.max(0, y - 1); cy <= Math.min(height - 1, y); cy++) {
        for (let cx = Math.max(0, x - 1); cx <= Math.min(width - 1, x); cx++) {
          const at = cy * width + cx;
          const order = (cliffs?.[at] ? 1 << 24 : 0) + (plan.ranks[at] << 16) + plan.types[at];

          best = Math.max(best, order);
        }
      }
      types[corner] = best & 0xffff;
      ranks[corner] = (best >> 16) & 0xff;
      isLocked[corner] = best >> 24;
    }
  }
  const orderOf = (corner: number) => (ranks[corner] << 16) + types[corner];
  let changed = true;

  while (changed) {
    changed = false;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const around = CORNERS.map(([dx, dy]) => (y + dy) * columns + x + dx);

        if (new Set(around.map((corner) => types[corner])).size <= 3) {
          continue;
        }
        const ordered = [...around].sort((a, b) => orderOf(a) - orderOf(b));
        const lowest = ordered.find((corner) => !isLocked[corner]);
        const highest = ordered[3];

        if (lowest !== undefined && lowest !== highest) {
          types[lowest] = types[highest];
          ranks[lowest] = ranks[highest];
          changed = true;
        }
      }
    }
  }
  return { types, ranks };
};

export const paintGround = (plan: GroundPlan, classes: readonly MapTextureClass[], recordLimit = 0xffffffff, cliffs?: ArrayLike<number>): PaintedGround => {
  const { width, height, types, ranks, parts } = plan;
  const count = width * height;
  const tiles = new Uint16Array(count);
  const blends = new Uint32Array(count);
  const extraBlends = new Uint32Array(count);
  const records: MapBlendRecord[] = [];
  const index = createBlendRecordIndex(records, recordLimit);
  const corners = chooseCorners(plan, cliffs);
  let merged = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;

      if (!cliffs?.[at]) {
        const shown = new Map<number, { mask: number; rank: number }>();

        CORNERS.forEach(([dx, dy], corner) => {
          const point = (y + dy) * (width + 1) + x + dx;
          const type = corners.types[point];

          shown.set(type, { mask: (shown.get(type)?.mask ?? 0) | (1 << corner), rank: corners.ranks[point] });
        });
        const ordered = [...shown].sort(([a, { rank: rankA }], [b, { rank: rankB }]) => rankA - rankB || a - b);

        if (!shown.has(types[at])) {
          const [type, { rank }] = ordered[0];

          types[at] = type;
          ranks[at] = rank;
          parts[at] = rank - 1;
          merged++;
        }
        const own = shown.get(types[at])!.mask;
        const layers: { type: number; mask: number }[] = [];
        const over = ordered.filter(([type]) => type !== types[at]);

        for (const [type, { mask }] of over) {
          if (!OPPOSITE.includes(mask)) {
            layers.push({ type, mask });
          } else if (over.length === 1) {
            layers.push(...[0, 1, 2, 3].filter((corner) => mask & (1 << corner)).map((corner) => ({ type, mask: 1 << corner })));
          } else {
            layers.unshift({ type, mask: EVERY_CORNER & ~own });
          }
        }
        const [blend = 0, extraBlend = 0] = layers.map(({ type, mask }) =>
          index.find({ tile: getStampedTile(classes[type], x, y), ...getBlendShape(CORNER_NEIGHBOURS[mask])!, customEdgeClass: -1 }),
        );

        blends[at] = blend;
        extraBlends[at] = extraBlend;
      }
      tiles[at] = getStampedTile(classes[types[at]], x, y);
    }
  }
  return { tiles, blends, extraBlends, records, merged };
};
