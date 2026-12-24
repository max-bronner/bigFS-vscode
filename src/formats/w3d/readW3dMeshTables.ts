import { W3D_CHUNK } from './w3dChunkIds';
import type { W3dChunkNode } from './w3dChunkTree';
import { readName } from './w3dChunks';
import { parseUvMapper } from './w3dUvMapper';
import type { W3dUvMapper } from './w3dUvMapper';

type Rgb = [number, number, number];

export interface W3dVertexMaterialEntry {
  flags: number;
  ambient: Rgb;
  diffuse: Rgb;
  specular: Rgb;
  emissive: Rgb;
  shininess: number;
  opacity: number;
  translucency: number;
  mappers: [W3dUvMapper, W3dUvMapper];
  hasInfo: boolean;
}

export interface W3dShaderEntry {
  depthCompare: number;
  depthMask: number;
  colorMask: number;
  destBlend: number;
  fogFunc: number;
  primaryGradient: number;
  secondaryGradient: number;
  srcBlend: number;
  texturing: number;
  detailColor: number;
  detailAlpha: number;
  preset: number;
  alphaTest: number;
  postDetailColor: number;
  postDetailAlpha: number;
}

export interface W3dTextureEntry {
  name: string;
  attributes: number;
  animation: number;
  frameCount: number;
  frameRate: number;
  hasInfo: boolean;
}

export const FX_PROPERTY_TYPES = { texture: 1, float: 2, float2: 3, float3: 4, float4: 5, int: 6, bool: 7 } as const;

export type W3dFxPropertyType = keyof typeof FX_PROPERTY_TYPES;

export interface W3dFxProperty {
  name: string;
  type: W3dFxPropertyType;
  value: string | number | number[] | boolean;
}

export interface W3dFxEntry {
  shader: string;
  technique: number;
  properties: W3dFxProperty[];
}

export interface W3dMeshHeaderEntry {
  attributes: number;
  sortLevel: number;
  userText: string;
}

export interface W3dMeshTables {
  header: W3dMeshHeaderEntry;
  vertexMaterials: W3dVertexMaterialEntry[];
  shaders: W3dShaderEntry[];
  textures: W3dTextureEntry[];
  fxMaterials: W3dFxEntry[];
}

const SHADER_SIZE = 16;
const VERTEX_MATERIAL_INFO_SIZE = 32;
const TEXTURE_INFO_SIZE = 12;
const MESH_HEADER_SIZE = 116;
const SHADER_MATERIAL_HEADER_SIZE = 37;
const MAPPER_BITS = 0x00ffff00;
const TYPE_OF_NUMBER = new Map<number, W3dFxPropertyType>(Object.entries(FX_PROPERTY_TYPES).map(([name, value]) => [value, name as W3dFxPropertyType]));

const createDataView = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const readRgb = (bytes: Uint8Array, at: number): Rgb => [bytes[at] / 255, bytes[at + 1] / 255, bytes[at + 2] / 255];

const listChildren = (node: W3dChunkNode | undefined, id: number): W3dChunkNode[] =>
  node?.isContainer ? node.children.filter((child) => child.id === id) : [];

const findLeaf = (node: W3dChunkNode | undefined, id: number): Uint8Array | undefined => {
  const found = listChildren(node, id).find((child) => !child.isContainer);

  return found && !found.isContainer ? found.payload : undefined;
};

const readText = (bytes: Uint8Array | undefined) => (bytes ? readName(bytes, 0, bytes.length) : '');

const readVertexMaterial = (entry: W3dChunkNode): W3dVertexMaterialEntry => {
  const info = findLeaf(entry, W3D_CHUNK.VERTEX_MATERIAL_INFO);
  const hasInfo = !!info && info.length >= VERTEX_MATERIAL_INFO_SIZE;
  const view = hasInfo ? createDataView(info) : undefined;
  const attributes = view?.getUint32(0, true) ?? 0;

  return {
    flags: attributes & ~MAPPER_BITS,
    ambient: hasInfo ? readRgb(info, 4) : [1, 1, 1],
    diffuse: hasInfo ? readRgb(info, 8) : [1, 1, 1],
    specular: hasInfo ? readRgb(info, 12) : [0, 0, 0],
    emissive: hasInfo ? readRgb(info, 16) : [0, 0, 0],
    shininess: view?.getFloat32(20, true) ?? 0,
    opacity: view?.getFloat32(24, true) ?? 1,
    translucency: view?.getFloat32(28, true) ?? 0,
    mappers: [
      parseUvMapper((attributes >>> 16) & 0xff, readText(findLeaf(entry, W3D_CHUNK.VERTEX_MAPPER_ARGS0))),
      parseUvMapper((attributes >>> 8) & 0xff, readText(findLeaf(entry, W3D_CHUNK.VERTEX_MAPPER_ARGS1))),
    ],
    hasInfo,
  };
};

export const readW3dShader = (bytes: Uint8Array): W3dShaderEntry => ({
  depthCompare: bytes[0],
  depthMask: bytes[1],
  colorMask: bytes[2],
  destBlend: bytes[3],
  fogFunc: bytes[4],
  primaryGradient: bytes[5],
  secondaryGradient: bytes[6],
  srcBlend: bytes[7],
  texturing: bytes[8],
  detailColor: bytes[9],
  detailAlpha: bytes[10],
  preset: bytes[11],
  alphaTest: bytes[12],
  postDetailColor: bytes[13],
  postDetailAlpha: bytes[14],
});

const readTexture = (entry: W3dChunkNode): W3dTextureEntry => {
  const info = findLeaf(entry, W3D_CHUNK.TEXTURE_INFO);
  const view = info && info.length >= TEXTURE_INFO_SIZE ? createDataView(info) : undefined;

  return {
    name: readText(findLeaf(entry, W3D_CHUNK.TEXTURE_NAME)),
    attributes: view?.getUint16(0, true) ?? 0,
    animation: view?.getUint16(2, true) ?? 0,
    frameCount: view?.getUint32(4, true) ?? 0,
    frameRate: view?.getFloat32(8, true) ?? 0,
    hasInfo: !!view,
  };
};

export const readFxProperty = (payload: Uint8Array): W3dFxProperty | undefined => {
  if (payload.length < 8) {
    return undefined;
  }
  const view = createDataView(payload);
  const type = TYPE_OF_NUMBER.get(view.getUint32(0, true));
  const nameLength = view.getUint32(4, true);
  const at = 8 + nameLength;
  const left = payload.length - at;

  if (!type || nameLength > payload.length - 8) {
    return undefined;
  }
  const name = readName(payload, 8, nameLength);

  if (type === 'texture') {
    return left >= 4 ? { name, type, value: readName(payload, at + 4, Math.min(view.getUint32(at, true), left - 4)) } : undefined;
  }
  if (type === 'int') {
    return left >= 4 ? { name, type, value: view.getUint32(at, true) } : undefined;
  }
  if (type === 'bool') {
    return left >= 1 ? { name, type, value: payload[at] !== 0 } : undefined;
  }
  const width = FX_PROPERTY_TYPES[type] - 1;

  if (left < width * 4) {
    return undefined;
  }
  const values = Array.from({ length: width }, (_, index) => view.getFloat32(at + index * 4, true));

  return { name, type, value: width === 1 ? values[0] : values };
};

const readFxMaterial = (entry: W3dChunkNode): W3dFxEntry => {
  const header = findLeaf(entry, W3D_CHUNK.SHADER_MATERIAL_HEADER);
  const isHeaderWhole = !!header && header.length >= SHADER_MATERIAL_HEADER_SIZE;

  return {
    shader: isHeaderWhole ? readName(header, 1, 32) : '',
    technique: isHeaderWhole ? createDataView(header).getUint32(33, true) : 0,
    properties: listChildren(entry, W3D_CHUNK.SHADER_MATERIAL_PROPERTY).flatMap((child) => {
      const property = child.isContainer ? undefined : readFxProperty(child.payload);

      return property ? [property] : [];
    }),
  };
};

const readHeader = (mesh: W3dChunkNode): W3dMeshHeaderEntry => {
  const header = findLeaf(mesh, W3D_CHUNK.MESH_HEADER3);
  const view = header && header.length >= MESH_HEADER_SIZE ? createDataView(header) : undefined;

  return {
    attributes: view?.getUint32(4, true) ?? 0,
    sortLevel: view?.getInt32(56, true) ?? 0,
    userText: readText(findLeaf(mesh, W3D_CHUNK.MESH_USER_TEXT)),
  };
};

export const readW3dMeshTables = (mesh: W3dChunkNode): W3dMeshTables => {
  const shaders = findLeaf(mesh, W3D_CHUNK.SHADERS);

  return {
    header: readHeader(mesh),
    vertexMaterials: listChildren(listChildren(mesh, W3D_CHUNK.VERTEX_MATERIALS)[0], W3D_CHUNK.VERTEX_MATERIAL).map(readVertexMaterial),
    shaders: shaders
      ? Array.from({ length: Math.floor(shaders.length / SHADER_SIZE) }, (_, index) =>
          readW3dShader(shaders.subarray(index * SHADER_SIZE, index * SHADER_SIZE + SHADER_SIZE)),
        )
      : [],
    textures: listChildren(listChildren(mesh, W3D_CHUNK.TEXTURES)[0], W3D_CHUNK.TEXTURE).map(readTexture),
    fxMaterials: listChildren(listChildren(mesh, W3D_CHUNK.SHADER_MATERIALS)[0], W3D_CHUNK.SHADER_MATERIAL).map(readFxMaterial),
  };
};
