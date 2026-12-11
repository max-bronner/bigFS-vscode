import { addBlendRecordRun, countBlendRecords, dropUnusedBlendRecords, findBlendRecords, joinBlendRecordRuns, type BlendRecordRun } from './mapBlendRecords';
import { getBlendLayout, type MapBlendRecord, type MapCliffRecord } from './mapBlendTiles';
import { replaceCliffRecords } from './mapCliffRecords';
import { l10n } from '../../core/l10n';

export const BLOCK_CELLS = 64;

export const TERRAIN_PLANES = {
  impassable: 0,
  impassableToPlayers: 1,
  narrowPassage: 2,
  notTaintable: 3,
  extraPassable: 4,
  visible: 5,
} as const;

export const PAINTED_BIT = 0x80;

export const PAINTED_CLIFF_VERSION = 9;

export const TOO_OLD_TO_EDIT = l10n.t('Map version too old to edit terrain');

export const CLIFF_RANGE = 9.8;

export type TerrainField = 'heights' | 'tiles' | 'blends' | 'extraBlends' | 'cliffs' | 'flags' | 'flammability';

type CellArray = Uint8Array | Uint16Array | Uint32Array;

export type TerrainBlock = Readonly<Partial<Record<TerrainField, CellArray>>>;

export interface TerrainBlendLayout {
  version: number;
  cellBytes: number;
  planes: number;
  padding: Uint8Array | undefined;
  tail: Uint8Array;
  added?: BlendRecordRun;
  recordsRead?: number;
}

export interface MapTerrain {
  readonly width: number;
  readonly height: number;
  readonly heightVersion: number;
  readonly sampleBytes: 1 | 2;
  readonly heightHead: Uint8Array;
  readonly heightTail: Uint8Array;
  readonly blend: TerrainBlendLayout | undefined;
  readonly columns: number;
  readonly blocks: readonly TerrainBlock[];
}

export interface TerrainChunkSpan {
  start: number;
  end: number;
  version: number;
}

export interface TerrainRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TerrainPatch {
  rect: TerrainRect;
  heights?: ArrayLike<number>;
  tiles?: ArrayLike<number>;
  blends?: ArrayLike<number>;
  extraBlends?: ArrayLike<number>;
  cliffs?: ArrayLike<number>;
  planes?: ArrayLike<number>;
  planeMask?: number;
  flammability?: ArrayLike<number>;
  cliffRange?: number;
  blendRecords?: AddedBlendRecords;
  cliffRecords?: MapCliffRecord[];
}

export interface AddedBlendRecords {
  from: number;
  records: MapBlendRecord[];
}

export interface TerrainRectValues {
  rect: TerrainRect;
  heights: Uint16Array;
  tiles?: Uint16Array;
  blends?: Uint32Array;
  extraBlends?: Uint32Array;
  cliffs?: Uint32Array;
  flags?: Uint8Array;
  flammability?: Uint8Array;
}

const BLEND_FIELDS = ['tiles', 'blends', 'extraBlends', 'cliffs'] as const;

const createCellArray = (field: TerrainField, length: number): CellArray =>
  field === 'flags' || field === 'flammability'
    ? new Uint8Array(length)
    : field === 'heights' || field === 'tiles'
      ? new Uint16Array(length)
      : new Uint32Array(length);

const getBlockRect = (terrain: Pick<MapTerrain, 'width' | 'height' | 'columns'>, block: number): TerrainRect => {
  const x = (block % terrain.columns) * BLOCK_CELLS;
  const y = Math.floor(block / terrain.columns) * BLOCK_CELLS;

  return { x, y, width: Math.min(BLOCK_CELLS, terrain.width - x), height: Math.min(BLOCK_CELLS, terrain.height - y) };
};

const forEachCell = (
  terrain: Pick<MapTerrain, 'width' | 'height' | 'columns'>,
  rect: TerrainRect,
  visit: (block: number, offset: number, x: number, y: number) => void,
) => {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    const row = Math.floor(y / BLOCK_CELLS);
    const localY = y - row * BLOCK_CELLS;

    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const column = Math.floor(x / BLOCK_CELLS);
      const blockWidth = Math.min(BLOCK_CELLS, terrain.width - column * BLOCK_CELLS);

      visit(row * terrain.columns + column, localY * blockWidth + (x - column * BLOCK_CELLS), x, y);
    }
  }
};

const forEachSpan = (
  terrain: Pick<MapTerrain, 'width' | 'height' | 'columns'>,
  rect: TerrainRect,
  visit: (block: number, offset: number, x: number, y: number, length: number) => void,
) => {
  const right = rect.x + rect.width;

  for (let y = rect.y; y < rect.y + rect.height; y++) {
    const row = Math.floor(y / BLOCK_CELLS);
    const localY = y - row * BLOCK_CELLS;

    for (let x = rect.x; x < right; ) {
      const column = Math.floor(x / BLOCK_CELLS);
      const blockX = column * BLOCK_CELLS;
      const blockWidth = Math.min(BLOCK_CELLS, terrain.width - blockX);
      const end = Math.min(right, blockX + blockWidth);

      visit(row * terrain.columns + column, localY * blockWidth + (x - blockX), x, y, end - x);
      x = end;
    }
  }
};

const requireBytes = (at: number, length: number, end: number, what: string) => {
  if (length > end - at) {
    throw new Error(l10n.t('{0} need {1} bytes, {2} remain', what, length, Math.max(end - at, 0)));
  }
};

export const readMapTerrain = (
  body: Uint8Array,
  heightMap: TerrainChunkSpan,
  blendTiles?: TerrainChunkSpan,
): MapTerrain => {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const { start, end } = heightMap;

  requireBytes(start, 16, end, l10n.t('the height map header'));

  const width = view.getUint32(start, true);
  const height = view.getUint32(start + 4, true);
  const boundaryCount = view.getUint32(start + 12, true);

  requireBytes(start + 16, boundaryCount * 8 + 4, end, l10n.t('{0} boundaries', boundaryCount));

  const countAt = start + 16 + boundaryCount * 8;
  const count = view.getUint32(countAt, true);
  const sampleBytes = heightMap.version >= 5 ? 2 : 1;
  const samplesAt = countAt + 4;

  if (count !== width * height) {
    throw new Error(l10n.t('{0} samples for {1}×{2} cells', count, width, height));
  }
  requireBytes(samplesAt, count * sampleBytes, end, l10n.t('{0} samples', count));

  const columns = Math.ceil(width / BLOCK_CELLS);
  const blockCount = columns * Math.ceil(height / BLOCK_CELLS);
  const shape = { width, height, columns };
  const blockSizes = Array.from({ length: blockCount }, (_, block) => {
    const rect = getBlockRect(shape, block);

    return rect.width * rect.height;
  });
  const blocks: Partial<Record<TerrainField, CellArray>>[] = blockSizes.map(() => ({}));
  const fill: CellFill = (field, at, bytes) => {
    blocks.forEach((block, index) => {
      block[field] = createCellArray(field, blockSizes[index]);
    });
    forEachSpan(shape, { x: 0, y: 0, width, height }, (block, offset, x, y, length) => {
      const cells = blocks[block][field]!;
      let from = at + (y * width + x) * bytes;

      if (bytes === 1) {
        cells.set(body.subarray(from, from + length), offset);
      } else if (bytes === 2) {
        for (let index = 0; index < length; index++, from += 2) {
          cells[offset + index] = body[from] | (body[from + 1] << 8);
        }
      } else {
        for (let index = 0; index < length; index++, from += 4) {
          cells[offset + index] = (body[from] | (body[from + 1] << 8) | (body[from + 2] << 16) | (body[from + 3] << 24)) >>> 0;
        }
      }
    });
  };
  const fillFlags: FlagFill = (planeStarts, stride) => {
    blocks.forEach((block, index) => {
      block.flags = new Uint8Array(blockSizes[index]);
    });
    forEachSpan(shape, { x: 0, y: 0, width, height }, (block, offset, x, y, length) => {
      const cells = blocks[block].flags!;

      for (let plane = 0; plane < planeStarts.length; plane++) {
        const rowAt = planeStarts[plane] + y * stride;

        for (let index = 0; index < length; index++) {
          const column = x + index;

          cells[offset + index] |= ((body[rowAt + (column >> 3)] >> (column & 7)) & 1) << plane;
        }
      }
    });
  };

  fill('heights', samplesAt, sampleBytes);

  const terrain = {
    width,
    height,
    heightVersion: heightMap.version,
    sampleBytes,
    heightHead: body.slice(start, samplesAt),
    heightTail: body.slice(samplesAt + count * sampleBytes, end),
    blend: blendTiles && readBlendCells(body, view, blendTiles, shape, fill, fillFlags),
    columns,
    blocks,
  } satisfies MapTerrain;

  return terrain;
};

type CellFill = (field: TerrainField, at: number, bytes: 1 | 2 | 4) => void;
type FlagFill = (planeStarts: readonly number[], stride: number) => void;

const readBlendCells = (
  body: Uint8Array,
  view: DataView,
  { start, end, version }: TerrainChunkSpan,
  { width, height }: { width: number; height: number },
  fill: CellFill,
  fillFlags: FlagFill,
): TerrainBlendLayout => {
  const layout = getBlendLayout(version);

  if (!layout) {
    throw new Error(l10n.t('BlendTileData version {0} is not one this reader knows', version));
  }
  requireBytes(start, 4, end, l10n.t('the cell count'));

  const cells = width * height;

  if (view.getUint32(start, true) !== cells) {
    throw new Error(l10n.t('BlendTileData has {0} cells for {1}×{2}', view.getUint32(start, true), width, height));
  }

  const stride = Math.ceil(width / 8);
  const planeBytes = stride * height;
  const indexBytes = layout.cellBytes === 8 ? 2 : 4;
  const flammabilityBytes = layout.cellBytes === 15 ? cells : 0;

  requireBytes(start + 4, cells * layout.cellBytes + layout.planes * planeBytes, end, l10n.t('the cell arrays'));

  let at = start + 4;
  const tilesAt = at;

  fill('tiles', tilesAt, 2);
  at += cells * 2;
  for (const field of ['blends', 'extraBlends', 'cliffs'] as const) {
    const fieldAt = at;

    fill(field, fieldAt, indexBytes as 2 | 4);
    at += cells * indexBytes;
  }

  const planeStarts = Array.from({ length: layout.planes }, (_, plane) =>
    at + plane * planeBytes + (plane >= 5 ? flammabilityBytes : 0),
  );
  const flammabilityAt = at + Math.min(layout.planes, 5) * planeBytes;

  fillFlags(planeStarts, stride);
  if (flammabilityBytes) {
    fill('flammability', flammabilityAt, 1);
  }

  const spare = width % 8;
  const padding =
    spare && height
      ? Uint8Array.from({ length: layout.planes * height }, (_, row) =>
          body[planeStarts[Math.floor(row / height)] + (row % height) * stride + stride - 1] & (0xff << spare) & 0xff,
        )
      : undefined;
  const cellsEnd = start + 4 + cells * layout.cellBytes + layout.planes * planeBytes;

  const tail = body.slice(cellsEnd, end);
  let recordsRead: number | undefined;

  try {
    recordsRead = findBlendRecords(tail).count;
  } catch {
    recordsRead = undefined;
  }
  return { version, cellBytes: layout.cellBytes, planes: layout.planes, padding, tail, recordsRead };
};

export function readTerrainField(terrain: MapTerrain, field: 'heights'): Uint16Array;
export function readTerrainField(terrain: MapTerrain, field: TerrainField): CellArray | undefined;
export function readTerrainField(terrain: MapTerrain, field: TerrainField): CellArray | undefined {
  if (terrain.blocks.some((block) => !block[field])) {
    return undefined;
  }

  const out = createCellArray(field, terrain.width * terrain.height);

  terrain.blocks.forEach((block, index) => {
    const rect = getBlockRect(terrain, index);
    const cells = block[field]!;

    for (let row = 0; row < rect.height; row++) {
      out.set(cells.subarray(row * rect.width, (row + 1) * rect.width), (rect.y + row) * terrain.width + rect.x);
    }
  });
  return out;
}

export const writeHeightMapData = (terrain: MapTerrain): Uint8Array => {
  const cells = terrain.width * terrain.height;
  const out = new Uint8Array(terrain.heightHead.length + cells * terrain.sampleBytes + terrain.heightTail.length);
  const view = new DataView(out.buffer);
  const samplesAt = terrain.heightHead.length;
  const heights = readTerrainField(terrain, 'heights');

  out.set(terrain.heightHead);
  for (let index = 0; index < cells; index++) {
    if (terrain.sampleBytes === 2) {
      view.setUint16(samplesAt + index * 2, heights[index], true);
    } else {
      out[samplesAt + index] = heights[index];
    }
  }
  out.set(terrain.heightTail, samplesAt + cells * terrain.sampleBytes);
  return out;
};

export const writeBlendTileData = (terrain: MapTerrain): Uint8Array => {
  const { blend, width, height } = terrain;

  if (!blend) {
    throw new Error(l10n.t('This terrain was read without its BlendTileData'));
  }

  const cells = width * height;
  const stride = Math.ceil(width / 8);
  const planeBytes = stride * height;
  const indexBytes = blend.cellBytes === 8 ? 2 : 4;
  const flammabilityBytes = blend.cellBytes === 15 ? cells : 0;
  const cellsEnd = 4 + cells * blend.cellBytes + blend.planes * planeBytes;
  const blends = readTerrainField(terrain, 'blends')!;
  const extraBlends = readTerrainField(terrain, 'extraBlends')!;
  const joined = getBlendTail(blend);
  const { tail, remap } =
    blend.recordsRead === undefined ? { tail: joined, remap: undefined } : dropUnusedBlendRecords(joined, blend.recordsRead, [blends, extraBlends]);
  const toIndex = (value: number) => (remap && value < remap.length ? remap[value] : value);
  const out = new Uint8Array(cellsEnd + tail.length);
  const view = new DataView(out.buffer);
  let at = 4;

  view.setUint32(0, cells, true);
  readTerrainField(terrain, 'tiles')!.forEach((tile, index) => view.setUint16(at + index * 2, tile, true));
  at += cells * 2;
  for (const values of [blends.map(toIndex), extraBlends.map(toIndex), readTerrainField(terrain, 'cliffs')!]) {
    const fieldAt = at;

    values.forEach((value, index) =>
      indexBytes === 2 ? view.setUint16(fieldAt + index * 2, value, true) : view.setUint32(fieldAt + index * 4, value, true),
    );
    at += cells * indexBytes;
  }

  const planeStarts = Array.from({ length: blend.planes }, (_, plane) =>
    at + plane * planeBytes + (plane >= 5 ? flammabilityBytes : 0),
  );
  const flags = readTerrainField(terrain, 'flags')!;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = flags[y * width + x];
      const byte = y * stride + (x >> 3);

      planeStarts.forEach((planeAt, plane) => {
        out[planeAt + byte] |= ((value >> plane) & 1) << (x & 7);
      });
    }
  }
  if (blend.padding) {
    blend.padding.forEach((bits, row) => {
      out[planeStarts[Math.floor(row / height)] + (row % height) * stride + stride - 1] |= bits;
    });
  }
  if (flammabilityBytes) {
    out.set(readTerrainField(terrain, 'flammability')!, at + Math.min(blend.planes, 5) * planeBytes);
  }
  out.set(tail, cellsEnd);
  return out;
};

const checkRect = (terrain: MapTerrain, rect: TerrainRect | undefined): TerrainRect => {
  const { x, y, width, height } = rect ?? ({} as Partial<TerrainRect>);

  if (
    ![x, y, width, height].every((value) => Number.isInteger(value)) ||
    x! < 0 ||
    y! < 0 ||
    width! < 1 ||
    height! < 1 ||
    x! + width! > terrain.width ||
    y! + height! > terrain.height
  ) {
    throw new Error(l10n.t('The terrain change\'s rectangle is not inside the {0}×{1} map', terrain.width, terrain.height));
  }
  return { x: x!, y: y!, width: width!, height: height! };
};

const checkValues = (values: ArrayLike<number>, count: number, max: number, what: string) => {
  if (typeof values !== 'object' || values === null || values.length !== count) {
    throw new Error(l10n.t('The terrain change needs {0} {1}, one per cell', count, what));
  }
  for (let index = 0; index < count; index++) {
    const value = values[index];

    if (!Number.isInteger(value) || value < 0 || value > max) {
      throw new Error(l10n.t('The terrain change\'s {0} run 0 to {1}; {2} is not one', what, max, value));
    }
  }
};

export const isCliffCell = (sample: (x: number, y: number) => number, scale: number, x: number, y: number, cliffRange = CLIFF_RANGE): boolean => {
  const corners = [sample(x, y), sample(x + 1, y), sample(x + 1, y + 1), sample(x, y + 1)];

  return (Math.max(...corners) - Math.min(...corners)) * scale > cliffRange;
};

const getSampleScale = (sampleBytes: 1 | 2) => (sampleBytes === 1 ? 0.625 : 0.0390625);

export const applyTerrainPatch = (terrain: MapTerrain, patch: TerrainPatch): MapTerrain => {
  const rect = checkRect(terrain, patch.rect);
  const count = rect.width * rect.height;
  const { blend } = terrain;
  const indexMax = blend?.cellBytes === 8 ? 0xffff : 0xffffffff;
  const planeMask = patch.planeMask ?? 0;

  if (blend && blend.version < PAINTED_CLIFF_VERSION) {
    throw new Error(TOO_OLD_TO_EDIT);
  }
  if (patch.heights) {
    checkValues(patch.heights, count, terrain.sampleBytes === 2 ? 0xffff : 0xff, 'heights');
  }
  for (const field of [...BLEND_FIELDS, 'planes', 'flammability'] as const) {
    if (patch[field] && !blend) {
      throw new Error(l10n.t('This map has no readable BlendTileData to change'));
    }
  }
  if (patch.tiles) {
    checkValues(patch.tiles, count, 0xffff, 'tiles');
  }
  for (const field of ['blends', 'extraBlends', 'cliffs'] as const) {
    if (patch[field]) {
      checkValues(patch[field], count, indexMax, field);
    }
  }

  const added = patch.blendRecords ? addBlendRecords(blend, patch.blendRecords, indexMax) : blend?.added;
  const tail = patch.cliffRecords ? replaceTerrainCliffRecords(blend, patch.cliffRecords, indexMax) : blend?.tail;
  const refuseIndex = blend && createIndexChecks(tail!, added);

  if (patch.planes) {
    const planes = (1 << blend!.planes) - 1;

    if (!Number.isInteger(planeMask) || planeMask < 1 || (planeMask & ~planes) !== 0) {
      throw new Error(l10n.t('The terrain change\'s plane mask must name some of this map\'s {0} planes', blend!.planes));
    }
    checkValues(patch.planes, count, planes, 'planes');
  }
  if (patch.flammability) {
    if (blend!.cellBytes !== 15) {
      throw new Error(l10n.t('BlendTileData version {0} stores no flammability', blend!.version));
    }
    checkValues(patch.flammability, count, 255, l10n.t('flammability values'));
  }

  const { cliffRange = CLIFF_RANGE } = patch;

  if (!Number.isFinite(cliffRange) || cliffRange < 0) {
    throw new Error(l10n.t('The terrain change\'s cliff slope must be 0 or more'));
  }

  const copied = new Map<number, Partial<Record<TerrainField, CellArray>>>();
  let isChanged = false;
  const current = (block: number, field: TerrainField): CellArray => (copied.get(block) ?? terrain.blocks[block])[field]!;
  const writable = (block: number, field: TerrainField): CellArray => {
    let copy = copied.get(block);

    if (!copy) {
      copy = { ...terrain.blocks[block] };
      copied.set(block, copy);
    }
    if (copy[field] === terrain.blocks[block][field]) {
      copy[field] = copy[field]!.slice();
    }
    isChanged = true;
    return copy[field]!;
  };
  const writeSpan = (field: TerrainField, block: number, offset: number, values: ArrayLike<number>, at: number, length: number) => {
    const cells = current(block, field);
    const refuse = refuseIndex?.[field as IndexField];
    let out: CellArray | undefined;

    for (let index = 0; index < length; index++) {
      if (cells[offset + index] !== values[at + index]) {
        const refusal = refuse?.(values[at + index]);

        if (refusal) {
          throw new Error(refusal);
        }
        out ??= writable(block, field);
        out[offset + index] = values[at + index];
      }
    }
  };
  let patchAt = 0;
  const painted = planeMask & (1 << TERRAIN_PLANES.impassable) ? PAINTED_BIT : 0;

  forEachSpan(terrain, rect, (block, offset, _x, _y, length) => {
    if (patch.heights) {
      writeSpan('heights', block, offset, patch.heights, patchAt, length);
    }
    for (const field of BLEND_FIELDS) {
      if (patch[field]) {
        writeSpan(field, block, offset, patch[field], patchAt, length);
      }
    }
    if (patch.flammability) {
      writeSpan('flammability', block, offset, patch.flammability, patchAt, length);
    }
    if (patch.planes) {
      const cells = current(block, 'flags');
      let out: CellArray | undefined;

      for (let index = 0; index < length; index++) {
        const value = (cells[offset + index] & ~planeMask) | (patch.planes[patchAt + index] & planeMask) | painted;

        if (value !== cells[offset + index]) {
          out ??= writable(block, 'flags');
          out[offset + index] = value;
        }
      }
    }
    patchAt += length;
  });

  if (patch.heights && blend && cliffRange > 0) {
    const x0 = Math.max(rect.x - 1, 0);
    const y0 = Math.max(rect.y - 1, 0);
    const x1 = Math.min(rect.x + rect.width - 1, terrain.width - 2);
    const y1 = Math.min(rect.y + rect.height - 1, terrain.height - 2);
    const scale = getSampleScale(terrain.sampleBytes);

    if (x1 >= x0 && y1 >= y0) {
      const windowWidth = x1 - x0 + 2;
      const before = new Uint16Array(windowWidth * (y1 - y0 + 2));
      const after = new Uint16Array(before.length);

      forEachSpan(terrain, { x: x0, y: y0, width: windowWidth, height: y1 - y0 + 2 }, (block, offset, x, y, length) => {
        const at = (y - y0) * windowWidth + (x - x0);

        before.set(terrain.blocks[block].heights!.subarray(offset, offset + length), at);
        after.set(current(block, 'heights').subarray(offset, offset + length), at);
      });

      const isCliff = (samples: Uint16Array, at: number) => {
        const a = samples[at];
        const b = samples[at + 1];
        const c = samples[at + windowWidth + 1];
        const d = samples[at + windowWidth];

        return (Math.max(a, b, c, d) - Math.min(a, b, c, d)) * scale > cliffRange;
      };

      forEachSpan(terrain, { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, (block, offset, x, y, length) => {
        const cells = current(block, 'flags');
        let out: CellArray | undefined;

        for (let index = 0; index < length; index++) {
          const flags = cells[offset + index];
          const at = (y - y0) * windowWidth + (x + index - x0);
          const cliff = isCliff(after, at);

          if (!(flags & PAINTED_BIT) && cliff !== isCliff(before, at)) {
            const value = cliff ? flags | 1 : flags & ~1;

            if (value !== flags) {
              out ??= writable(block, 'flags');
              out[offset + index] = value;
            }
          }
        }
      });
    }
  }

  const isTailChanged = !!blend && (added !== blend.added || tail !== blend.tail);

  if (!isChanged && !isTailChanged) {
    return terrain;
  }

  const blocks = terrain.blocks.slice();

  copied.forEach((block, index) => {
    blocks[index] = block;
  });
  return { ...terrain, blocks, ...(isTailChanged && { blend: { ...blend, tail: tail!, added } }) };
};

type IndexField = 'tiles' | 'blends' | 'extraBlends' | 'cliffs';

const createIndexChecks = (tail: Uint8Array, added: BlendRecordRun | undefined): Record<IndexField, (value: number) => string | undefined> => {
  let counts: { tiles: number; records: number; cliffRecords: number } | undefined;

  try {
    const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

    counts = { records: countBlendRecords(tail, added), tiles: view.getInt32(0, true), cliffRecords: Math.max(view.getInt32(8, true) - 1, 0) };
  } catch {
    counts = undefined;
  }

  const unreadable = () => l10n.t('This map\'s texture records could not be read, so its cells\' textures are kept');
  const blend = (value: number) =>
    !counts ? unreadable() : value <= counts.records ? undefined : l10n.t('The terrain change names blend record {0}, the map holds {1}', value, counts.records);

  return {
    tiles: (value) =>
      !counts ? unreadable() : value >> 2 < counts.tiles ? undefined : l10n.t('The terrain change names tile {0}, the map\'s textures hold {1}', value >> 2, counts.tiles),
    blends: blend,
    extraBlends: blend,
    cliffs: (value) =>
      !counts ? unreadable() : value <= counts.cliffRecords ? undefined : l10n.t('The terrain change names cliff record {0}, the map holds {1}', value, counts.cliffRecords),
  };
};

const addBlendRecords = (blend: TerrainBlendLayout | undefined, records: AddedBlendRecords, indexMax: number): BlendRecordRun | undefined => {
  if (!blend) {
    throw new Error(l10n.t('This map has no readable BlendTileData to change'));
  }
  if (typeof records !== 'object' || records === null || !Number.isInteger(records.from)) {
    throw new Error(l10n.t('The blend records to add need the record count they were made against'));
  }
  return addBlendRecordRun(blend.tail, blend.added, records.from, records.records, indexMax);
};

const replaceTerrainCliffRecords = (blend: TerrainBlendLayout | undefined, records: MapCliffRecord[], indexMax: number): Uint8Array => {
  if (!blend) {
    throw new Error(l10n.t('This map has no readable BlendTileData to change'));
  }
  if (Array.isArray(records) && records.length > indexMax) {
    throw new Error(l10n.t('This map\'s version indexes at most {0} cliff records', indexMax.toLocaleString('en-US')));
  }
  return replaceCliffRecords(blend.tail, records);
};

const joinedTails = new WeakMap<TerrainBlendLayout, WeakRef<Uint8Array>>();

export const getBlendTail = (blend: TerrainBlendLayout): Uint8Array => {
  if (!blend.added) {
    return blend.tail;
  }

  const kept = joinedTails.get(blend)?.deref();

  if (kept) {
    return kept;
  }

  const joined = joinBlendRecordRuns(blend.tail, blend.added);

  joinedTails.set(blend, new WeakRef(joined));
  return joined;
};

export const countTerrainBlendRecords = (blend: TerrainBlendLayout): number => countBlendRecords(blend.tail, blend.added);

export const findChangedRect = (before: MapTerrain, after: MapTerrain): TerrainRect | undefined => {
  if (before.width !== after.width || before.height !== after.height) {
    return { x: 0, y: 0, width: after.width, height: after.height };
  }

  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;

  after.blocks.forEach((block, index) => {
    const other = before.blocks[index];

    if (block === other) {
      return;
    }

    const fields = Object.keys(block) as TerrainField[];

    if (fields.every((field) => block[field] === other?.[field])) {
      return;
    }

    const rect = getBlockRect(after, index);

    x0 = Math.min(x0, rect.x);
    y0 = Math.min(y0, rect.y);
    x1 = Math.max(x1, rect.x + rect.width);
    y1 = Math.max(y1, rect.y + rect.height);
  });
  return x1 < 0 ? undefined : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

export const readTerrainRect = (terrain: MapTerrain, rect: TerrainRect): TerrainRectValues => {
  const checked = checkRect(terrain, rect);
  const count = checked.width * checked.height;
  const values: TerrainRectValues = {
    rect: checked,
    heights: new Uint16Array(count),
    ...(terrain.blend && {
      tiles: new Uint16Array(count),
      blends: new Uint32Array(count),
      extraBlends: new Uint32Array(count),
      cliffs: new Uint32Array(count),
      flags: new Uint8Array(count),
    }),
    ...(terrain.blend?.cellBytes === 15 && { flammability: new Uint8Array(count) }),
  };
  forEachSpan(terrain, checked, (block, offset, x, y, length) => {
    const cells = terrain.blocks[block];
    const at = (y - checked.y) * checked.width + (x - checked.x);

    values.heights.set(cells.heights!.subarray(offset, offset + length), at);
    for (const field of [...BLEND_FIELDS, 'flags', 'flammability'] as const) {
      const out = values[field];
      const source = cells[field];

      if (out && source) {
        out.set(source.subarray(offset, offset + length), at);
      }
    }
  });
  return values;
};

export const getTerrainCell = (terrain: MapTerrain, field: TerrainField, x: number, y: number): number => {
  let value = 0;

  forEachCell(terrain, { x, y, width: 1, height: 1 }, (block, offset) => {
    value = terrain.blocks[block][field]?.[offset] ?? 0;
  });
  return value;
};

export const isPlaneSet = (terrain: MapTerrain, plane: number, x: number, y: number): boolean =>
  ((getTerrainCell(terrain, 'flags', x, y) >> plane) & 1) === 1;
