import type { SceneDraw } from "../../formats/w3d/w3dSceneDraws";
import type { SceneMesh } from "../../formats/w3d/w3dScene";
import { UV_MAPPER, isUvMapperAnimated, parseUvMapper } from "../../formats/w3d/w3dUvMapper";
import type { W3dUvMapper } from "../../formats/w3d/w3dUvMapper";

export const MAX_LISTED_MATERIALS = 200;

export interface MaterialMappers {
  container: string;
  mesh: string;
  material: number;
  mappers: [W3dUvMapper, W3dUvMapper];
  draws: SceneDraw[];
}

export const hasActiveMapper = ({ mappers }: Pick<MaterialMappers, "mappers">): boolean =>
  mappers.some((mapper) => isUvMapperAnimated(mapper) || mapper.type !== UV_MAPPER.UV);

export const listMaterialMappers = (meshes: readonly SceneMesh[]): MaterialMappers[] => {
  const listed = new Map<string, MaterialMappers>();

  for (const mesh of meshes) {
    for (const draw of mesh.draws ?? []) {
      if (draw.vertexMaterial === undefined || !draw.textured) {
        continue;
      }
      const key = `${mesh.container}|${mesh.name}|${draw.vertexMaterial}`;
      const found = listed.get(key);

      if (found) {
        found.draws.push(draw);
      } else {
        listed.set(key, {
          container: mesh.container,
          mesh: mesh.name,
          material: draw.vertexMaterial,
          mappers: draw.surface.mappers ?? [parseUvMapper(UV_MAPPER.UV), parseUvMapper(UV_MAPPER.UV)],
          draws: [draw],
        });
      }
    }
  }
  const all = [...listed.values()];

  return [...all.filter(hasActiveMapper), ...all.filter((each) => !hasActiveMapper(each))].slice(0, MAX_LISTED_MATERIALS);
};

export const applyMaterialMapper = (material: MaterialMappers, stage: 0 | 1, mapper: W3dUvMapper): void => {
  material.mappers = stage === 0 ? [mapper, material.mappers[1]] : [material.mappers[0], mapper];
  for (const draw of material.draws) {
    draw.surface.mappers = material.mappers;
  }
};
