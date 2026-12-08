import type { MapBlendRecord, MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { getCellBlend } from './cellBlend';
import { getCellCliff, getMapCliffClass, stretchUvs, type QuadUvs } from './cellCliff';
import { createTileLayout, type TileLayout } from './tileLayout';

export const CHUNK_CELLS = 64;

export const CELL_SIZE = 10;

export const VISIBLE_PLANE = 5;

export const VERTEX_FLOATS = 9;

export interface ChunkExtent {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type TerrainLayer = 0 | 1 | 2;

export const BASE_LAYER: TerrainLayer = 0;

export interface TerrainPart {
  layer: TerrainLayer;
  textureClass: number | undefined;
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer>;
  cells: Uint16Array<ArrayBuffer>;
}

export interface TerrainSource {
  width: number;
  height: number;
  border: number;
  samples: ArrayLike<number>;
  verticalScale: number;
  planes?: ArrayLike<number>;
  textures?: {
    tiles: ArrayLike<number>;
    blends: ArrayLike<number>;
    extraBlends: ArrayLike<number>;
    cliffs: ArrayLike<number>;
    textureClasses: readonly MapTextureClass[];
    blendRecords: readonly MapBlendRecord[];
    cliffRecords: readonly MapCliffRecord[];
  };
}

export interface TerrainPlan {
  source: TerrainSource;
  layout: TileLayout;
  cliffClass: number | undefined;
}

export const planTerrain = (source: TerrainSource): TerrainPlan => {
  const layout = createTileLayout(source.textures?.textureClasses ?? []);

  return {
    source,
    layout,
    cliffClass: getMapCliffClass(layout, source.textures?.cliffRecords ?? []),
  };
};

export const listChunkExtents = (width: number, height: number): ChunkExtent[] => {
  const extents: ChunkExtent[] = [];

  for (let y0 = 0; y0 < height - 1; y0 += CHUNK_CELLS) {
    for (let x0 = 0; x0 < width - 1; x0 += CHUNK_CELLS) {
      extents.push({
        x0,
        y0,
        x1: Math.min(x0 + CHUNK_CELLS, width - 1),
        y1: Math.min(y0 + CHUNK_CELLS, height - 1),
      });
    }
  }
  return extents;
};

const getSample = (source: TerrainSource, x: number, y: number) =>
  source.samples[y * source.width + x] ?? 0;

export const getGroundHeight = (source: TerrainSource, x: number, y: number): number => {
  const cellX = Math.min(Math.max(x / CELL_SIZE + source.border, 0), source.width - 1);
  const cellY = Math.min(Math.max(y / CELL_SIZE + source.border, 0), source.height - 1);
  const x0 = Math.floor(cellX);
  const y0 = Math.floor(cellY);
  const x1 = Math.min(x0 + 1, source.width - 1);
  const y1 = Math.min(y0 + 1, source.height - 1);
  const s = cellX - x0;
  const t = cellY - y0;
  const bottom = getSample(source, x0, y0) * (1 - s) + getSample(source, x1, y0) * s;
  const top = getSample(source, x0, y1) * (1 - s) + getSample(source, x1, y1) * s;

  return (bottom * (1 - t) + top * t) * source.verticalScale;
};

export const FLAT_FOLD_RELIEF = 5;

const isCliffRefused = (source: TerrainSource, layout: TileLayout, x: number, y: number): boolean => {
  const textures = source.textures;
  const index = y * source.width + x;
  const cliffIndex = textures?.cliffs[index] ?? 0;

  if (!textures || !cliffIndex || !textures.cliffRecords[cliffIndex - 1]) {
    return false;
  }
  return !getCellCliff(layout, textures.cliffRecords, cliffIndex, layout.getCell(textures.tiles[index] ?? 0)?.textureClass);
};

export const isFoldAlongAd = (source: TerrainSource, x: number, y: number, layout?: TileLayout): boolean => {
  if (x < 0 || y < 0 || x + 1 >= source.width || y + 1 >= source.height || (layout && isCliffRefused(source, layout, x, y))) {
    return true;
  }

  const a = getSample(source, x, y);
  const b = getSample(source, x + 1, y);
  const c = getSample(source, x, y + 1);
  const d = getSample(source, x + 1, y + 1);

  if ((Math.max(a, b, c, d) - Math.min(a, b, c, d)) * source.verticalScale <= FLAT_FOLD_RELIEF) {
    return true;
  }
  return Math.abs(a - d) <= Math.abs(b - c);
};

export const getSurfaceHeight = (source: TerrainSource, x: number, y: number, layout?: TileLayout): number => {
  if (source.width < 2 || source.height < 2) {
    return getGroundHeight(source, x, y);
  }

  const cellX = Math.min(Math.max(x / CELL_SIZE + source.border, 0), source.width - 1);
  const cellY = Math.min(Math.max(y / CELL_SIZE + source.border, 0), source.height - 1);
  const x0 = Math.min(Math.floor(cellX), source.width - 2);
  const y0 = Math.min(Math.floor(cellY), source.height - 2);
  const s = cellX - x0;
  const t = cellY - y0;
  const a = getSample(source, x0, y0);
  const b = getSample(source, x0 + 1, y0);
  const c = getSample(source, x0, y0 + 1);
  const d = getSample(source, x0 + 1, y0 + 1);
  let height: number;

  if (isFoldAlongAd(source, x0, y0, layout)) {
    height = s >= t ? a + s * (b - a) + t * (d - b) : a + t * (c - a) + s * (d - c);
  } else {
    height = s + t <= 1 ? a + s * (b - a) + t * (c - a) : d + (1 - s) * (c - d) + (1 - t) * (b - d);
  }
  return height * source.verticalScale;
};

const writeNormal = (source: TerrainSource, x: number, y: number, out: Float32Array, at: number) => {
  const x0 = Math.max(x - 1, 0);
  const x1 = Math.min(x + 1, source.width - 1);
  const y0 = Math.max(y - 1, 0);
  const y1 = Math.min(y + 1, source.height - 1);
  const scale = source.verticalScale;
  const slopeX =
    x1 > x0
      ? ((getSample(source, x1, y) - getSample(source, x0, y)) * scale) / ((x1 - x0) * CELL_SIZE)
      : 0;
  const slopeY =
    y1 > y0
      ? ((getSample(source, x, y1) - getSample(source, x, y0)) * scale) / ((y1 - y0) * CELL_SIZE)
      : 0;
  const length = Math.hypot(slopeX, slopeY, 1);

  out[at] = -slopeX / length;
  out[at + 1] = -slopeY / length;
  out[at + 2] = 1 / length;
};

const writePoint = (source: TerrainSource, x: number, y: number, out: Float32Array, at: number) => {
  out[at] = (x - source.border) * CELL_SIZE;
  out[at + 1] = (y - source.border) * CELL_SIZE;
  out[at + 2] = getSample(source, x, y) * source.verticalScale;
  writeNormal(source, x, y, out, at + 3);
};

const writeQuadIndices = (plan: TerrainPlan, x: number, y: number, base: number, out: Uint16Array, at: number) => {
  const isAlongAd = isFoldAlongAd(plan.source, x, y, plan.layout);

  out[at] = base;
  out[at + 1] = base + 1;
  out[at + 2] = isAlongAd ? base + 3 : base + 2;
  out[at + 3] = isAlongAd ? base : base + 1;
  out[at + 4] = base + 3;
  out[at + 5] = base + 2;
};

type QuadAlphas = [number, number, number, number];

const WHOLE_TEXTURE: QuadUvs = [[0, 0], [1, 0], [0, 1], [1, 1]];
const OPAQUE: QuadAlphas = [1, 1, 1, 1];

const spreadRectangle = (uvXY: [number, number], uvX1Y1: [number, number]): QuadUvs => [
  [uvXY[0], uvXY[1]],
  [uvX1Y1[0], uvXY[1]],
  [uvXY[0], uvX1Y1[1]],
  [uvX1Y1[0], uvX1Y1[1]],
];

type QuadSink = (layer: TerrainLayer, textureClass: number | undefined, uvs: QuadUvs, alphas: QuadAlphas) => void;

export const ALL_LAYERS = 0b111;

const visitOverlay = (plan: TerrainPlan, x: number, y: number, layer: 1 | 2, cliffIndex: number, emit: QuadSink) => {
  const { source, layout, cliffClass } = plan;
  const textures = source.textures!;
  const index = y * source.width + x;
  const overlay = getCellBlend(layout, textures.blendRecords, (layer === 1 ? textures.blends : textures.extraBlends)[index] ?? 0);

  if (!overlay) {
    return;
  }

  const plain = () => spreadRectangle(overlay.tile.uvXY, overlay.tile.uvX1Y1);
  const uvs = cliffIndex
    ? (getCellCliff(layout, textures.cliffRecords, cliffIndex, overlay.tile.textureClass)?.uvs ??
      stretchUvs(
        overlay.tile.uvXY,
        overlay.tile.uvX1Y1,
        [getSample(source, x, y), getSample(source, x + 1, y), getSample(source, x + 1, y + 1), getSample(source, x, y + 1)],
        source.verticalScale / CELL_SIZE,
      ) ??
      plain())
    : plain();

  emit(layer, cliffIndex ? (cliffClass ?? overlay.tile.textureClass) : overlay.tile.textureClass, uvs, overlay.ramp);
};

const visitCell = (plan: TerrainPlan, x: number, y: number, layers: number, emit: QuadSink) => {
  const { source, layout, cliffClass } = plan;
  const textures = source.textures;

  if (source.planes && !((source.planes[y * source.width + x] ?? 0) & (1 << VISIBLE_PLANE))) {
    return;
  }

  if (!textures) {
    if (layers & 1) {
      emit(BASE_LAYER, undefined, WHOLE_TEXTURE, OPAQUE);
    }
    return;
  }

  const index = y * source.width + x;
  const cell = layout.getCell(textures.tiles[index] ?? 0);
  const cliffIndex = textures.cliffs[index] ?? 0;
  const cliff = cliffIndex ? getCellCliff(layout, textures.cliffRecords, cliffIndex, cell?.textureClass) : undefined;

  if (cliff) {
    if (layers & 1) {
      emit(BASE_LAYER, cliffClass ?? cliff.textureClass, cliff.uvs, OPAQUE);
    }
    return;
  }
  if (layers & 1) {
    emit(BASE_LAYER, cell?.textureClass, cell ? spreadRectangle(cell.uvXY, cell.uvX1Y1) : WHOLE_TEXTURE, OPAQUE);
  }
  if (layers & 2) {
    visitOverlay(plan, x, y, 1, cliffIndex, emit);
  }
  if (layers & 4) {
    visitOverlay(plan, x, y, 2, cliffIndex, emit);
  }
};

const writeQuadSurface = (uvs: QuadUvs, alphas: QuadAlphas, out: Float32Array, base: number) => {
  for (let corner = 0; corner < 4; corner++) {
    const to = (base + corner) * VERTEX_FLOATS;

    out[to + 6] = uvs[corner][0];
    out[to + 7] = uvs[corner][1];
    out[to + 8] = alphas[corner];
  }
};

interface PartBuilder {
  layer: TerrainLayer;
  textureClass: number | undefined;
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer>;
  cells: Uint16Array<ArrayBuffer>;
  quads: number;
}

const FIRST_CAPACITY = 64;

const growBuilder = (builder: PartBuilder) => {
  const capacity = builder.cells.length * 2;
  const vertices = new Float32Array(capacity * 4 * VERTEX_FLOATS);
  const indices = new Uint16Array(capacity * 6);
  const cells = new Uint16Array(capacity);

  vertices.set(builder.vertices);
  indices.set(builder.indices);
  cells.set(builder.cells);
  Object.assign(builder, { vertices, indices, cells });
};

export const buildTerrainChunk = (plan: TerrainPlan, extent: ChunkExtent, layers = ALL_LAYERS): TerrainPart[] => {
  const { source } = plan;
  const builders = new Map<number, PartBuilder>();
  const columns = extent.x1 - extent.x0 + 1;
  const points = new Float32Array(columns * (extent.y1 - extent.y0 + 1) * 6);
  let x = 0;
  let y = 0;

  for (let pointY = extent.y0; pointY <= extent.y1; pointY++) {
    for (let pointX = extent.x0; pointX <= extent.x1; pointX++) {
      writePoint(source, pointX, pointY, points, ((pointY - extent.y0) * columns + (pointX - extent.x0)) * 6);
    }
  }

  const pushQuad: QuadSink = (layer, textureClass, uvs, alphas) => {
    const key = layer * 0x1_0000_0000 + (textureClass ?? 0xffff_ffff);
    let builder = builders.get(key);

    if (!builder) {
      builder = {
        layer,
        textureClass,
        vertices: new Float32Array(FIRST_CAPACITY * 4 * VERTEX_FLOATS),
        indices: new Uint16Array(FIRST_CAPACITY * 6),
        cells: new Uint16Array(FIRST_CAPACITY),
        quads: 0,
      };
      builders.set(key, builder);
    }
    if (builder.quads === builder.cells.length) {
      growBuilder(builder);
    }

    const quad = builder.quads++;
    const base = quad * 4;
    const { vertices } = builder;

    for (let corner = 0; corner < 4; corner++) {
      const from = ((y + (corner >> 1) - extent.y0) * columns + (x + (corner & 1) - extent.x0)) * 6;
      const to = (base + corner) * VERTEX_FLOATS;

      for (let offset = 0; offset < 6; offset++) {
        vertices[to + offset] = points[from + offset];
      }
    }
    writeQuadSurface(uvs, alphas, vertices, base);
    writeQuadIndices(plan, x, y, base, builder.indices, quad * 6);
    builder.cells[quad] = (y - extent.y0) * CHUNK_CELLS + (x - extent.x0);
  };

  for (y = extent.y0; y < extent.y1; y++) {
    for (x = extent.x0; x < extent.x1; x++) {
      visitCell(plan, x, y, layers, pushQuad);
    }
  }

  return [...builders.values()]
    .sort(
      (a, b) =>
        a.layer - b.layer ||
        (a.textureClass ?? Number.MAX_SAFE_INTEGER) - (b.textureClass ?? Number.MAX_SAFE_INTEGER),
    )
    .map(({ layer, textureClass, vertices, indices, cells, quads }) => ({
      layer,
      textureClass,
      vertices: vertices.slice(0, quads * 4 * VERTEX_FLOATS),
      indices: indices.slice(0, quads * 6),
      cells: cells.slice(0, quads),
    }));
};

export interface PartRewrite {
  firstQuad: number;
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer>;
}

const findQuad = (cells: ArrayLike<number>, cell: number) => {
  let low = 0;
  let high = cells.length;

  while (low < high) {
    const middle = (low + high) >> 1;

    if (cells[middle] < cell) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

export const rewritePartRows = (
  plan: TerrainPlan,
  extent: ChunkExtent,
  part: { layer: TerrainLayer; cells: ArrayLike<number> },
  y0: number,
  y1: number,
): PartRewrite | undefined => {
  const { source } = plan;
  const firstQuad = findQuad(part.cells, (Math.max(y0, extent.y0) - extent.y0) * CHUNK_CELLS);
  const endQuad = findQuad(part.cells, (Math.min(y1, extent.y1 - 1) + 1 - extent.y0) * CHUNK_CELLS);

  if (endQuad <= firstQuad) {
    return undefined;
  }

  const vertices = new Float32Array((endQuad - firstQuad) * 4 * VERTEX_FLOATS);
  const indices = new Uint16Array((endQuad - firstQuad) * 6);
  let base = 0;
  const writeSurface: QuadSink = (_layer, _textureClass, uvs, alphas) => writeQuadSurface(uvs, alphas, vertices, base);

  for (let quad = firstQuad; quad < endQuad; quad++) {
    const x = extent.x0 + (part.cells[quad] % CHUNK_CELLS);
    const y = extent.y0 + Math.floor(part.cells[quad] / CHUNK_CELLS);

    base = (quad - firstQuad) * 4;
    for (let corner = 0; corner < 4; corner++) {
      writePoint(source, x + (corner & 1), y + (corner >> 1), vertices, (base + corner) * VERTEX_FLOATS);
    }
    visitCell(plan, x, y, 1 << part.layer, writeSurface);
    writeQuadIndices(plan, x, y, quad * 4, indices, (quad - firstQuad) * 6);
  }
  return { firstQuad, vertices, indices };
};
