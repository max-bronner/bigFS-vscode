import type { MapEdit } from './mapEdit';
import type { TerrainPatch } from './mapTerrain';

export const toTerrainPatchEdit = (patch: TerrainPatch, edits: unknown, label?: string): MapEdit => {
  const patchEdit: MapEdit = { ...patch, kind: 'terrainPatch' };

  return Array.isArray(edits) && edits.length
    ? { kind: 'batch', edits: [patchEdit, ...(edits as MapEdit[])], label }
    : { ...patchEdit, label };
};
