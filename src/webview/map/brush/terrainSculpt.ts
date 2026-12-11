import type { MapCliffRecord, MapTextureClass } from '../../../formats/map/mapBlendTiles';
import { isSameCliffRecord } from '../../../formats/map/mapCliffRecords';
import type { TerrainPatch } from '../../../formats/map/mapTerrain';
import type { MapEdit } from '../../../formats/map/mapEdit';
import { getMapCliffClass } from '../../../game/terrain/cellCliff';
import { rebuildCliffRecords, setCliffTexture } from '../../../game/terrain/cliffRecords';
import type { TileLayout } from '../../../game/terrain/tileLayout';
import type { BrushFootprint, CellRect } from './brushCore';

export interface SculptGrid {
  width: number;
  height: number;
  samples: { [index: number]: number; readonly length: number };
  max: number;
}

export const clampSample = (value: number, max: number): number => Math.min(Math.max(Math.round(value), 0), max);

const forEachWeighted = (grid: SculptGrid, { rect, weights }: BrushFootprint, visit: (index: number, weight: number, x: number, y: number) => void) => {
  for (let row = 0; row < rect.height; row++) {
    for (let column = 0; column < rect.width; column++) {
      const weight = weights[row * rect.width + column];

      if (weight > 0) {
        const x = rect.x + column;
        const y = rect.y + row;

        visit(y * grid.width + x, weight, x, y);
      }
    }
  }
};

export const raiseSamples = (grid: SculptGrid, footprint: BrushFootprint, amount: number): CellRect => {
  forEachWeighted(grid, footprint, (index, weight) => {
    grid.samples[index] = clampSample(grid.samples[index] + amount * weight, grid.max);
  });
  return footprint.rect;
};

export interface FlattenBand {
  low: number;
  high: number;
}

export const flattenSamples = (grid: SculptGrid, footprint: BrushFootprint, target: number, rate: number, band?: FlattenBand): CellRect => {
  const goal = Math.round(target);

  forEachWeighted(grid, footprint, (index, weight) => {
    const current = grid.samples[index];
    const step = (goal - current) * Math.min(rate * weight, 1);
    let next = current + (step > 0 ? Math.ceil(step) : Math.floor(step));

    if (band) {
      next = Math.min(Math.max(next, band.low), band.high);
    }
    grid.samples[index] = clampSample(next, grid.max);
  });
  return footprint.rect;
};

export const getBuildableBand = (target: number, variation: number, max: number): FlattenBand => {
  const half = Math.max(Math.floor((variation - 1) / 2), 0);

  return { low: clampSample(target - half, max), high: clampSample(target + half, max) };
};

export const smoothSamples = (grid: SculptGrid, footprint: BrushFootprint, rate: number): CellRect => {
  const { rect } = footprint;
  const x0 = Math.max(rect.x - 1, 0);
  const y0 = Math.max(rect.y - 1, 0);
  const x1 = Math.min(rect.x + rect.width, grid.width - 1);
  const y1 = Math.min(rect.y + rect.height, grid.height - 1);
  const copyWidth = x1 - x0 + 1;
  const copy = new Float64Array(copyWidth * (y1 - y0 + 1));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      copy[(y - y0) * copyWidth + x - x0] = grid.samples[y * grid.width + x];
    }
  }
  forEachWeighted(grid, footprint, (index, weight, x, y) => {
    let sum = 0;
    let count = 0;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;

        if (nx >= x0 && nx <= x1 && ny >= y0 && ny <= y1) {
          sum += copy[(ny - y0) * copyWidth + nx - x0];
          count++;
        }
      }
    }

    const current = grid.samples[index];

    grid.samples[index] = clampSample(current + (sum / count - current) * Math.min(rate * weight, 1), grid.max);
  });
  return footprint.rect;
};

const hashLattice = (x: number, y: number, seed: number): number => {
  let hash = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);

  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0xffffffff;
};

export const getValueNoise = (x: number, y: number, scale: number, seed: number): number => {
  const fx = x / Math.max(scale, 0.0001);
  const fy = y / Math.max(scale, 0.0001);
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const bottom = hashLattice(ix, iy, seed) * (1 - sx) + hashLattice(ix + 1, iy, seed) * sx;
  const top = hashLattice(ix, iy + 1, seed) * (1 - sx) + hashLattice(ix + 1, iy + 1, seed) * sx;

  return (bottom * (1 - sy) + top * sy) * 2 - 1;
};

export const noiseSamples = (
  grid: SculptGrid,
  footprint: BrushFootprint,
  start: ArrayLike<number>,
  reached: Float32Array,
  options: { amplitude: number; scale: number; seed: number; rate: number },
): CellRect => {
  forEachWeighted(grid, footprint, (index, weight, x, y) => {
    const share = Math.min(reached[index] + options.rate * weight, 1);

    reached[index] = share;
    grid.samples[index] = clampSample(start[index] + options.amplitude * getValueNoise(x, y, options.scale, options.seed) * share, grid.max);
  });
  return footprint.rect;
};

export interface RampSpec {
  from: readonly [number, number];
  to: readonly [number, number];
  fromHeight: number;
  toHeight: number;
  halfWidth: number;
  softEdge: number;
}

export const getRampSlope = ({ from, to, fromHeight, toHeight }: Pick<RampSpec, 'from' | 'to' | 'fromHeight' | 'toHeight'>): number => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);

  return length > 0 ? Math.abs(toHeight - fromHeight) / length : 0;
};

export const rampSamples = (grid: SculptGrid, ramp: RampSpec): CellRect | undefined => {
  const [ax, ay] = ramp.from;
  const [bx, by] = ramp.to;
  const length = Math.hypot(bx - ax, by - ay);
  const reach = Math.ceil(ramp.halfWidth);
  const x0 = Math.max(Math.floor(Math.min(ax, bx)) - reach, 0);
  const y0 = Math.max(Math.floor(Math.min(ay, by)) - reach, 0);
  const x1 = Math.min(Math.ceil(Math.max(ax, bx)) + reach, grid.width - 1);
  const y1 = Math.min(Math.ceil(Math.max(ay, by)) + reach, grid.height - 1);

  if (length <= 0 || x1 < x0 || y1 < y0) {
    return undefined;
  }

  const ux = (bx - ax) / length;
  const uy = (by - ay) / length;
  const inner = ramp.halfWidth * (1 - Math.min(Math.max(ramp.softEdge, 0), 1));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const along = (x - ax) * ux + (y - ay) * uy;
      const across = Math.abs((x - ax) * uy - (y - ay) * ux);

      if (along < 0 || along > length || across > ramp.halfWidth) {
        continue;
      }

      const index = y * grid.width + x;
      const target = ramp.fromHeight + ((ramp.toHeight - ramp.fromHeight) * along) / length;
      const t = across <= inner ? 0 : (across - inner) / Math.max(ramp.halfWidth - inner, 0.0001);
      const weight = 1 - t * t * (3 - 2 * t);
      const current = grid.samples[index];

      grid.samples[index] = clampSample(current + (target - current) * weight, grid.max);
    }
  }
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
};

export interface CliffCells {
  tiles: ArrayLike<number>;
  cliffs: { [index: number]: number; readonly length: number };
  textureClasses: readonly MapTextureClass[];
  cliffRecords: MapCliffRecord[];
  isCliffTextureCleared?: boolean;
}

export const relayCliffRecords = (
  grid: Pick<SculptGrid, 'width' | 'height'> & { samples: ArrayLike<number> },
  cells: CliffCells,
  layout: TileLayout,
  rect: CellRect,
  isKept?: (x: number, y: number) => boolean,
  canTakeRecord?: (x: number, y: number) => boolean,
): Pick<TerrainPatch, 'cliffs' | 'cliffRecords'> | undefined => {
  const { width } = grid;
  const before = cells.cliffRecords;

  if (cells.isCliffTextureCleared && !before.length) {
    return undefined;
  }

  const rebuilt = rebuildCliffRecords(
    {
      width,
      height: grid.height,
      heights: grid.samples,
      classes: cells.textureClasses,
      getCliffClass: (x, y) => (canTakeRecord && !canTakeRecord(x, y) ? undefined : layout.getCell(cells.tiles[y * width + x] ?? 0)?.textureClass),
      leadClass: getMapCliffClass(layout, before),
    },
    cells.cliffs,
    before,
    rect,
    isKept,
  );
  let isChanged = rebuilt.records.length !== before.length || rebuilt.records.some((record, at) => !isSameCliffRecord(record, before[at]));

  rebuilt.cliffs.forEach((index, at) => {
    const cell = (rect.y + Math.floor(at / rect.width)) * width + rect.x + (at % rect.width);

    isChanged ||= cells.cliffs[cell] !== index;
    cells.cliffs[cell] = index;
  });
  if (!isChanged) {
    return undefined;
  }
  before.length = rebuilt.records.length;
  rebuilt.records.forEach((record, at) => (before[at] = record));
  return { cliffs: Array.from(rebuilt.cliffs), cliffRecords: rebuilt.records };
};

export const relaySculptedCliffRecords = (
  grid: Pick<SculptGrid, 'width' | 'height'> & { samples: ArrayLike<number> },
  before: ArrayLike<number>,
  cells: CliffCells,
  layout: TileLayout,
  rect: CellRect,
): Pick<TerrainPatch, 'cliffs' | 'cliffRecords'> | undefined => {
  const { width, samples } = grid;

  return relayCliffRecords(grid, cells, layout, rect, (x, y) =>
    [0, 1, width, width + 1].every((offset) => samples[y * width + x + offset] === before[y * width + x + offset]),
  );
};

export const getCliffTexturePatch = (
  width: number,
  height: number,
  cells: Pick<CliffCells, 'cliffs' | 'cliffRecords' | 'textureClasses'>,
  textureClass: number | undefined,
): Pick<TerrainPatch, 'rect' | 'cliffs' | 'cliffRecords'> | undefined => {
  const set = setCliffTexture(cells.cliffs, cells.cliffRecords, cells.textureClasses, textureClass);
  const isSame = set.records.length === cells.cliffRecords.length && set.records.every((record, at) => isSameCliffRecord(record, cells.cliffRecords[at]));
  let [x0, y0, x1, y1] = [width, height, -1, -1];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;

      if (cells.cliffs[at] || set.cliffs[at]) {
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
    }
  }
  if (isSame && set.cliffs.every((index, at) => index === cells.cliffs[at])) {
    return undefined;
  }

  const rect = x1 < 0 ? { x: 0, y: 0, width: 1, height: 1 } : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const out = new Array<number>(rect.width * rect.height);

  for (let row = 0; row < rect.height; row++) {
    for (let column = 0; column < rect.width; column++) {
      out[row * rect.width + column] = set.cliffs[(rect.y + row) * width + rect.x + column];
    }
  }
  return { rect, cliffs: out, cliffRecords: set.records };
};

export const getAddedCliffTexturePatch = (
  width: number,
  height: number,
  cells: Pick<CliffCells, 'cliffs' | 'cliffRecords' | 'textureClasses'>,
  added: MapTextureClass,
): { classes: MapTextureClass[]; patch: Pick<TerrainPatch, 'rect' | 'cliffs' | 'cliffRecords'>; edits: MapEdit[] } => {
  const classes = [...cells.textureClasses, added];
  const patch = getCliffTexturePatch(width, height, { ...cells, textureClasses: classes }, classes.length - 1)!;

  return { classes, patch, edits: [{ kind: 'textureClassAdd', name: added.name, width: added.width, firstTile: added.firstTile }] };
};
