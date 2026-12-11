import type { MapEdit } from './mapEdit';
import type { TerrainPatch } from './mapTerrain';

export const toTerrainPatchEdit = (patch: TerrainPatch, edits: unknown, label?: string): MapEdit => {
  const patchEdit: MapEdit = { ...patch, kind: 'terrainPatch' };

  if (!Array.isArray(edits) || !edits.length) {
    return { ...patchEdit, label };
  }

  const isClassAdd = (edit: MapEdit) => edit?.kind === 'textureClassAdd';
  const given = edits as MapEdit[];

  return { kind: 'batch', edits: [...given.filter(isClassAdd), patchEdit, ...given.filter((edit) => !isClassAdd(edit))], label };
};
