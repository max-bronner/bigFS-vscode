import type { MapBlendRecord, MapCliffRecord } from '../../formats/map/mapBlendTiles';
import type { TerrainRect } from '../../formats/map/mapTerrain';
import { ALL_LAYERS, type ChunkExtent, type TerrainPlan } from './terrainChunk';

export interface CellBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TerrainChanges {
  heights?: CellBounds;
  textures?: CellBounds;
  layers: number;
}

export interface BuiltTerrain {
  compare(rect: TerrainRect): TerrainChanges;
  getSampleRange(): [number, number] | undefined;
}

const grow = (bounds: CellBounds | undefined, x: number, y: number): CellBounds =>
  bounds
    ? { x0: Math.min(bounds.x0, x), y0: Math.min(bounds.y0, y), x1: Math.max(bounds.x1, x), y1: Math.max(bounds.y1, y) }
    : { x0: x, y0: y, x1: x, y1: y };

const TEXTURE_FIELDS = [
  ['tiles', 0b001],
  ['blends', 0b010],
  ['extraBlends', 0b100],
  ['cliffs', ALL_LAYERS],
] as const;

export const createBuiltTerrain = (plan: TerrainPlan, extents: readonly ChunkExtent[]): BuiltTerrain => {
  const { source } = plan;
  const { width, height } = source;
  const samples = Uint16Array.from(source.samples);
  const textures = source.textures && {
    tiles: Uint32Array.from(source.textures.tiles),
    blends: Uint32Array.from(source.textures.blends),
    extraBlends: Uint32Array.from(source.textures.extraBlends),
    cliffs: Uint32Array.from(source.textures.cliffs),
  };
  let layout = plan.layout;
  let records: readonly MapBlendRecord[] = source.textures?.blendRecords.slice() ?? [];
  let cliffRecords: readonly MapCliffRecord[] = source.textures?.cliffRecords.slice() ?? [];
  const lows = new Float64Array(extents.length);
  const highs = new Float64Array(extents.length);

  const measure = (at: number) => {
    const { x0, y0, x1, y1 } = extents[at];
    let low = Infinity;
    let high = -Infinity;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const sample = samples[y * width + x];

        low = Math.min(low, sample);
        high = Math.max(high, sample);
      }
    }
    lows[at] = low;
    highs[at] = high;
  };

  const isRetextured = () => {
    const now = source.textures?.blendRecords ?? [];
    const cliffsNow = source.textures?.cliffRecords ?? [];
    const isChanged =
      plan.layout !== layout ||
      now.length < records.length ||
      records.some((record, at) => now[at] !== record) ||
      cliffsNow.length !== cliffRecords.length ||
      cliffRecords.some((record, at) => cliffsNow[at] !== record);

    layout = plan.layout;
    records = now.slice();
    cliffRecords = cliffsNow.slice();
    return isChanged;
  };

  extents.forEach((_, at) => measure(at));

  return {
    compare(rect) {
      const x0 = Math.max(rect.x, 0);
      const y0 = Math.max(rect.y, 0);
      const x1 = Math.min(rect.x + rect.width, width) - 1;
      const y1 = Math.min(rect.y + rect.height, height) - 1;
      const changes: TerrainChanges = { layers: 0 };

      if (x1 < x0 || y1 < y0) {
        return changes;
      }
      if (isRetextured()) {
        changes.textures = { x0, y0, x1, y1 };
        changes.layers = ALL_LAYERS;
      }
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const at = y * width + x;
          const sample = source.samples[at] ?? 0;

          if (sample !== samples[at]) {
            samples[at] = sample;
            changes.heights = grow(changes.heights, x, y);
          }
          if (!textures || !source.textures) {
            continue;
          }
          for (const [field, layers] of TEXTURE_FIELDS) {
            const value = source.textures[field][at] ?? 0;

            if (value !== textures[field][at]) {
              textures[field][at] = value;
              changes.textures = grow(changes.textures, x, y);
              changes.layers |= field === 'tiles' && textures.cliffs[at] ? ALL_LAYERS : layers;
            }
          }
        }
      }

      const moved = changes.heights;

      if (moved) {
        extents.forEach((extent, at) => {
          if (extent.x0 <= moved.x1 && extent.x1 >= moved.x0 && extent.y0 <= moved.y1 && extent.y1 >= moved.y0) {
            measure(at);
          }
        });
      }
      return changes;
    },
    getSampleRange() {
      if (!extents.length) {
        return samples.length ? [Math.min(...samples), Math.max(...samples)] : undefined;
      }

      let low = Infinity;
      let high = -Infinity;

      for (let at = 0; at < extents.length; at++) {
        low = Math.min(low, lows[at]);
        high = Math.max(high, highs[at]);
      }
      return [low, high];
    },
  };
};
