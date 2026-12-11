import { findChunk, type MapFile, type MapHeights } from './mapFile';
import type { MapBlendTiles } from './mapBlendTiles';
import { readTextureClassList } from './mapTextureClasses';
import { findBlendRecords, readBlendRecords } from './mapBlendRecords';
import { readCliffRecords } from './mapCliffRecords';
import { getBlendTail, readMapTerrain, readTerrainField, type MapTerrain, type TerrainBlendLayout, type TerrainField, type TerrainPatch } from './mapTerrain';
import { l10n } from '../../core/l10n';

const readTerrains = new WeakMap<Uint8Array, MapTerrain>();

export const getMapTerrain = (map: MapFile): MapTerrain => {
  if (map.terrain) {
    return map.terrain;
  }

  const cached = readTerrains.get(map.body);

  if (cached) {
    return cached;
  }

  const heightMap = findChunk(map.chunks, 'HeightMapData');

  if (!heightMap || !map.heights) {
    throw new Error(l10n.t('This map has no readable height map to change'));
  }

  const blendTiles = map.blendTiles && findChunk(map.chunks, 'BlendTileData');
  const terrain = readMapTerrain(map.body, heightMap, blendTiles);

  readTerrains.set(map.body, terrain);
  return terrain;
};

const defineFieldView = (target: object, key: string, read: () => unknown) => {
  let kept: WeakRef<object> | undefined;

  Object.defineProperty(target, key, {
    enumerable: true,
    get: () => {
      const value = kept?.deref() ?? (read() as object);

      kept = new WeakRef(value);
      return value;
    },
  });
};

export const withTerrain = (map: MapFile, terrain: MapTerrain): MapFile => {
  const heights =
    map.heights &&
    ({
      width: map.heights.width,
      height: map.heights.height,
      border: map.heights.border,
      boundaries: map.heights.boundaries,
      sampleBytes: map.heights.sampleBytes,
    } as MapHeights);
  const blendTiles = map.blendTiles && terrain.blend ? (pickBlendScalars(map.blendTiles, terrain.blend) as MapBlendTiles) : map.blendTiles;

  if (heights) {
    defineFieldView(heights, 'samples', () => readTerrainField(terrain, 'heights'));
  }
  if (blendTiles && blendTiles !== map.blendTiles) {
    for (const field of ['tiles', 'blends', 'extraBlends', 'cliffs'] as const) {
      defineFieldView(blendTiles, field, () => readTerrainField(terrain, field));
    }
    if (!blendTiles.blendRecords) {
      const blend = terrain.blend!;

      delete (blendTiles as Partial<MapBlendTiles>).blendRecords;
      defineFieldView(blendTiles, 'blendRecords', () => readBlendRecords(getBlendTail(blend)));
    }
    defineFieldView(blendTiles, 'cliffRecords', () => readCliffRecords(terrain.blend!.tail));
  }
  return { ...map, source: undefined, terrain, heights, blendTiles };
};

const pickBlendScalars = (blendTiles: MapBlendTiles, { tail, added, recordsRead }: TerrainBlendLayout) => {
  const { bitmapTileCount, classes } = readTextureClassList(tail);
  const isReadList =
    !added &&
    !Object.getOwnPropertyDescriptor(blendTiles, 'blendRecords')?.get &&
    (recordsRead === undefined || findBlendRecords(tail).count === recordsRead);

  return {
    version: blendTiles.version,
    bitmapTileCount,
    textureClasses: classes.length === blendTiles.textureClasses.length ? blendTiles.textureClasses : classes,
    edgeTileCount: blendTiles.edgeTileCount,
    edgeTextureClasses: blendTiles.edgeTextureClasses,
    blendRecords: isReadList ? blendTiles.blendRecords : undefined,
  };
};

const CELL_FIELDS = ['heights', 'tiles', 'blends', 'extraBlends', 'cliffs', 'planes', 'flammability'] as const satisfies readonly (
  | Exclude<TerrainField, 'flags'>
  | 'planes'
)[];

export const toTerrainPatch = (patch: TerrainPatch): TerrainPatch => {
  const out: TerrainPatch = { rect: patch.rect, planeMask: patch.planeMask };

  if (patch.cliffRange !== undefined) {
    out.cliffRange = patch.cliffRange;
  }

  for (const field of CELL_FIELDS) {
    const values: unknown = patch[field];

    if (values === undefined) {
      continue;
    }
    out[field] =
      Array.isArray(values) || ArrayBuffer.isView(values)
        ? (values as ArrayLike<number>)
        : values && typeof values === 'object'
          ? (Object.values(values) as number[])
          : (values as ArrayLike<number>);
  }
  if (patch.blendRecords !== undefined) {
    out.blendRecords = patch.blendRecords;
  }
  if (patch.cliffRecords !== undefined) {
    out.cliffRecords = patch.cliffRecords;
  }
  return out;
};
