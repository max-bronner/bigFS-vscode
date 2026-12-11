import type { W3dMesh } from '../../formats/w3d/w3dTools';

export interface NormalMapMaterial {
  diffuse: string;
  normalMap?: string;
  meshes: string[];
}

export const listNormalMapMaterials = (meshes: readonly Pick<W3dMesh, 'name' | 'draws'>[]): NormalMapMaterial[] => {
  const materials = new Map<string, NormalMapMaterial>();

  for (const mesh of meshes) {
    for (const draw of mesh.draws) {
      if (!draw.texture) {
        continue;
      }
      const key = `${draw.texture.name}|${draw.normalMap ?? ''}`.toLowerCase();
      const material = materials.get(key) ?? { diffuse: draw.texture.name, normalMap: draw.normalMap || undefined, meshes: [] };

      if (!material.meshes.includes(mesh.name)) {
        material.meshes.push(mesh.name);
      }
      materials.set(key, material);
    }
  }
  return [...materials.values()];
};
