import { editW3dMeshTables } from './editW3dMeshTables';
import type { Rgb } from './w3dMaterialChunks';
import { readW3dMeshTables } from './readW3dMeshTables';
import type { W3dFxProperty } from './readW3dMeshTables';
import { replaceW3dMesh } from './replaceW3dMesh';
import type { W3dChunkNode } from './w3dChunkTree';

export type W3dMaterialValueTarget = {
  container: string;
  mesh: string;
  material: number;
} & (
  | { table: 'vertex'; name: VertexMaterialValue }
  | { table: 'fx'; name: string }
);

export type VertexMaterialValue = 'ambient' | 'diffuse' | 'emissive' | 'opacity';

const changeFxValue = (property: W3dFxProperty, values: readonly number[]): W3dFxProperty['value'] | undefined => {
  if (property.type === 'float') {
    return values.length === 1 ? values[0] : undefined;
  }
  if (property.type === 'bool') {
    return values.length === 1 ? values[0] !== 0 : undefined;
  }
  if (Array.isArray(property.value) && values.length <= property.value.length) {
    return property.value.map((stored, index) => values[index] ?? stored);
  }
  return undefined;
};

export const setW3dMaterialValue = (
  chunks: readonly W3dChunkNode[],
  target: W3dMaterialValueTarget,
  values: readonly number[],
): W3dChunkNode[] | undefined => {
  if (!values.length || !values.every(Number.isFinite)) {
    return undefined;
  }
  return replaceW3dMesh(chunks, target.container, target.mesh, (mesh) => {
    const tables = readW3dMeshTables(mesh);

    if (target.table === 'vertex') {
      const isColour = target.name !== 'opacity';

      if (!tables.vertexMaterials[target.material]?.hasInfo || values.length !== (isColour ? 3 : 1)) {
        return undefined;
      }
      const change = { [target.name]: isColour ? (values.slice(0, 3) as Rgb) : values[0] };

      return editW3dMeshTables(mesh, { vertexMaterials: new Map([[target.material, change]]) });
    }
    const fx = tables.fxMaterials[target.material];
    const property = fx?.properties.find((each) => each.name.toLowerCase() === target.name.toLowerCase());
    const value = property && changeFxValue(property, values);

    if (!fx || value === undefined) {
      return undefined;
    }
    const properties = fx.properties.map((each) => (each === property ? { ...each, value } : each));

    return editW3dMeshTables(mesh, { fxMaterials: new Map([[target.material, { properties }]]) });
  });
};
