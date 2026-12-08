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

export const diffWater = (shown: MapFile, current: MapFile): WaterMessage | undefined => {
  const isChanged = Object.values(WATER_CHUNK_NAMES).some((name) => {
    const before = readPayload(shown, name);
    const after = readPayload(current, name);

    return !before || !after ? before !== after : !isSameBytes(before, after);
  });

  return isChanged ? { kind: 'water', ...toWaterViews(current) } : undefined;
};

const listWaterLook = (map: MapFile): string =>
  [
    ...(map.standingWater ?? []).flatMap((body) => [body.fxShader, body.bumpTexture, body.skyTexture]),
    ...(map.rivers ?? []).flatMap((river) => [river.riverTexture, river.noiseTexture, river.alphaEdgeTexture, river.sparkleTexture]),
    ...(map.waves ?? []).map((wave) => wave.waveTexture),
  ]
    .map((name) => name.toLowerCase())
    .sort()
    .join('|');

export const isWaterLookChanged = (shown: MapFile, current: MapFile): boolean => {
  const known = new Set(listWaterLook(shown).split('|'));

  return listWaterLook(current)
    .split('|')
    .some((name) => !known.has(name));
};
