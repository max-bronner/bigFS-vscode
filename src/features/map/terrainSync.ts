import { isSameBytes } from '../../core/isSameBytes';
import { findChunk } from '../../formats/map/mapFile';
import type { MapChunk, MapFile } from '../../formats/map/mapFile';
import type { MapBlendRecord, MapCliffRecord } from '../../formats/map/mapBlendTiles';
import { readBlendRecordRuns } from '../../formats/map/mapBlendRecords';
import { isSameCliffRecord, readCliffRecords } from '../../formats/map/mapCliffRecords';
import {
  countTerrainBlendRecords,
  findChangedRect,
  readTerrainField,
  readTerrainRect,
  type AddedBlendRecords,
  type MapTerrain,
  type TerrainRect,
} from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import type { PassabilityView, TerrainClassesMessage, TerrainPatchMessage } from '../../webview/map/protocol';

export const diffTerrain = (shown: MapFile, current: MapFile): TerrainPatchMessage | undefined => {
  if (shown.terrain ? shown.terrain === current.terrain : !current.terrain && isSameTerrainChunks(shown, current)) {
    return undefined;
  }
  try {
    const before = getMapTerrain(shown);
    const after = getMapTerrain(current);
    const blendRecords = diffStoreRecords(before, after) ?? diffBlendRecords(shown.blendTiles?.blendRecords ?? [], current.blendTiles?.blendRecords ?? []);
    const cliffRecords = diffCliffRecords(before, after);
    const rect = findChangedRect(before, after) ?? ((blendRecords || cliffRecords) && { x: 0, y: 0, width: 1, height: 1 });
    const message = rect && toTerrainPatchMessage(current, rect);

    return message && { ...message, blendRecords, ...(cliffRecords && { cliffRecords }) };
  } catch {
    return undefined;
  }
};

const isSameTerrainChunks = (shown: MapFile, current: MapFile): boolean =>
  shown === current ||
  ['HeightMapData', 'BlendTileData'].every((name) => {
    const was = findChunk(shown.chunks, name);
    const now = findChunk(current.chunks, name);

    if (!was || !now) {
      return was === now;
    }

    const bytesOf = (map: MapFile, chunk: MapChunk) => map.body.subarray(chunk.start, chunk.end);

    return was.version === now.version && isSameBytes(bytesOf(shown, was), bytesOf(current, now));
  });

const isSameRecord = (a: MapBlendRecord, b: MapBlendRecord) =>
  a === b ||
  (a.tile === b.tile &&
    a.horizontal === b.horizontal &&
    a.vertical === b.vertical &&
    a.rightDiagonal === b.rightDiagonal &&
    a.leftDiagonal === b.leftDiagonal &&
    a.inverted === b.inverted &&
    a.longDiagonal === b.longDiagonal &&
    a.customEdgeClass === b.customEdgeClass);

const diffStoreRecords = (before: MapTerrain, after: MapTerrain): AddedBlendRecords | null | undefined => {
  if (!before.blend || !after.blend || before.blend.tail !== after.blend.tail) {
    return undefined;
  }
  if (before.blend.added === after.blend.added) {
    return null;
  }

  const records = readBlendRecordRuns(after.blend.added, before.blend.added);

  return records && { from: countTerrainBlendRecords(before.blend), records };
};

const diffCliffRecords = (before: MapTerrain, after: MapTerrain): MapCliffRecord[] | undefined => {
  if (!after.blend || before.blend?.tail === after.blend.tail) {
    return undefined;
  }

  const was = before.blend ? readCliffRecords(before.blend.tail) : [];
  const now = readCliffRecords(after.blend.tail);

  return was.length === now.length && now.every((record, at) => isSameCliffRecord(record, was[at])) ? undefined : now;
};

const diffBlendRecords = (before: readonly MapBlendRecord[], after: readonly MapBlendRecord[]): AddedBlendRecords | undefined => {
  let from = 0;

  while (from < before.length && from < after.length && isSameRecord(before[from], after[from])) {
    from++;
  }
  return from === before.length && from === after.length ? undefined : { from, records: after.slice(from) };
};

export const toTerrainPatchMessage = (map: MapFile, rect: TerrainRect, hasCliffRecords = false): TerrainPatchMessage | undefined => {
  try {
    const terrain = getMapTerrain(map);
    const count = terrain.blend ? countTerrainBlendRecords(terrain.blend) : map.blendTiles?.blendRecords.length;

    return {
      kind: 'terrainPatch',
      ...readTerrainRect(terrain, rect),
      ...(count !== undefined && { blendRecords: { from: count, records: [] } }),
      ...(hasCliffRecords && terrain.blend && { cliffRecords: readCliffRecords(terrain.blend.tail) }),
    };
  } catch {
    return undefined;
  }
};

export const toPassabilityView = (map: MapFile): PassabilityView | undefined => {
  try {
    const terrain = getMapTerrain(map);
    const flags = terrain.blend && readTerrainField(terrain, 'flags');

    return terrain.blend && flags
      ? {
          version: terrain.blend.version,
          planes: terrain.blend.planes,
          flags: flags as Uint8Array,
          flammability: readTerrainField(terrain, 'flammability') as Uint8Array | undefined,
        }
      : undefined;
  } catch {
    return undefined;
  }
};

export const diffTextureClasses = (shown: MapFile, current: MapFile): TerrainClassesMessage | undefined => {
  const before = shown.blendTiles?.textureClasses ?? [];
  const after = current.blendTiles?.textureClasses ?? [];
  const isSame = before.length === after.length && before.every((entry, index) => entry.name === after[index].name && entry.firstTile === after[index].firstTile);

  return isSame ? undefined : { kind: 'terrainClasses', textureClasses: after.map((entry) => ({ ...entry })) };
};
