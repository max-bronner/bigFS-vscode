import { isSameBytes } from '../../core/isSameBytes';
import { findChunk, type MapFile } from '../../formats/map/mapFile';
import { WATER_CHUNK_NAMES } from '../../formats/map/mapWaterEdit';
import type { WaterMessage } from '../../webview/map/protocol';

export const toWaterViews = (map: MapFile): Omit<WaterMessage, 'kind'> => ({
  water: map.standingWater ?? [],
  rivers: map.rivers ?? [],
  waves: map.waves ?? [],
});

const readPayload = (map: MapFile, name: string): Uint8Array | undefined => {
  const chunk = findChunk(map.chunks, name);

  return chunk && map.body.subarray(chunk.start, chunk.end);
};

export const toWaterThingViews = (map: MapFile): NonNullable<WaterMessage['views']> => ({
  water: (map.standingWater ?? []).map(({ name, height, points }) => ({ name, height, points: points.length })),
  rivers: (map.rivers ?? []).map(({ name, height, lines }) => ({ name, height, points: lines.length })),
  waves: (map.waves ?? []).map(({ name, points }) => ({ name, height: undefined, points: points.length })),
});

export const isWaterOnlyChange = (shown: MapFile, current: MapFile): boolean => {
  const waterChunks: readonly string[] = Object.values(WATER_CHUNK_NAMES);

  return (
    shown.standingWater?.length === current.standingWater?.length &&
    shown.rivers?.length === current.rivers?.length &&
    shown.waves?.length === current.waves?.length &&
    shown.chunks.length === current.chunks.length &&
    shown.chunks.every(({ name }, at) => {
      const after = current.chunks[at];

      return (
        after.name === name &&
        (waterChunks.includes(name) || isSameBytes(shown.body.subarray(shown.chunks[at].start, shown.chunks[at].end), current.body.subarray(after.start, after.end)))
      );
    })
  );
};

export const diffWater = (shown: MapFile, current: MapFile): WaterMessage | undefined => {
  const isChanged = Object.values(WATER_CHUNK_NAMES).some((name) => {
    const before = readPayload(shown, name);
    const after = readPayload(current, name);

    return !before || !after ? before !== after : !isSameBytes(before, after);
  });

  return isChanged ? { kind: 'water', ...toWaterViews(current) } : undefined;
};

export const listWaterLook = (map: MapFile): string[] =>
  [
    ...(map.standingWater ?? []).flatMap((body) => [body.fxShader, body.bumpTexture, body.skyTexture]),
    ...(map.rivers ?? []).flatMap((river) => [river.riverTexture, river.noiseTexture, river.alphaEdgeTexture, river.sparkleTexture]),
    ...(map.waves ?? []).map((wave) => wave.waveTexture),
  ]
    .map((name) => name.toLowerCase())
    .sort();

export const isWaterLookChanged = (shown: MapFile, current: MapFile): boolean => {
  const known = new Set(listWaterLook(shown));

  return listWaterLook(current).some((name) => !known.has(name));
};
