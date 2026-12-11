import { readName } from './w3dChunks';

export interface W3dMaterialTextures {
  textures: string[];
  normalMap?: string;
}

const CHUNK = {
  MESH: 0x000,
  TEXTURES: 0x030,
  TEXTURE: 0x031,
  TEXTURE_NAME: 0x032,
  SHADER_MATERIALS: 0x050,
  SHADER_MATERIAL: 0x051,
  SHADER_MATERIAL_PROPERTY: 0x053,
};

const FX_TEXTURE = 1;
const NORMAL_MAP = 'normalmap';
const HEADER_LENGTH = 8;

const listChunks = (bytes: Uint8Array, type: number): Uint8Array[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: Uint8Array[] = [];
  let at = 0;

  while (at + HEADER_LENGTH <= bytes.length) {
    const end = at + HEADER_LENGTH + (view.getUint32(at + 4, true) & 0x7fffffff);

    if (end > bytes.length) {
      break;
    }
    if (view.getUint32(at, true) === type) {
      found.push(bytes.subarray(at + HEADER_LENGTH, end));
    }
    at = end;
  }
  return found;
};

const readTextureProperty = (payload: Uint8Array): [string, string] | undefined => {
  if (payload.length < 8) {
    return undefined;
  }
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const nameLength = view.getUint32(4, true);
  const valueAt = 8 + nameLength;

  if (view.getUint32(0, true) !== FX_TEXTURE || valueAt + 4 > payload.length) {
    return undefined;
  }
  return [readName(payload, 8, nameLength).toLowerCase(), readName(payload, valueAt + 4, view.getUint32(valueAt, true))];
};

const readShaderMaterial = (material: Uint8Array): W3dMaterialTextures => {
  const read: W3dMaterialTextures = { textures: [] };

  for (const property of listChunks(material, CHUNK.SHADER_MATERIAL_PROPERTY)) {
    const [name, file] = readTextureProperty(property) ?? [];

    if (!file) {
      continue;
    }
    if (name === NORMAL_MAP) {
      read.normalMap = file;
    } else {
      read.textures.push(file);
    }
  }
  return read;
};

export const listW3dTextureNames = (bytes: Uint8Array): W3dMaterialTextures[] => {
  const materials: W3dMaterialTextures[] = [];

  for (const mesh of listChunks(bytes, CHUNK.MESH)) {
    const names = listChunks(mesh, CHUNK.TEXTURES)
      .flatMap((table) => listChunks(table, CHUNK.TEXTURE))
      .flatMap((texture) => listChunks(texture, CHUNK.TEXTURE_NAME))
      .map((name) => readName(name, 0, name.length))
      .filter(Boolean);

    if (names.length) {
      materials.push({ textures: names });
    }
    for (const table of listChunks(mesh, CHUNK.SHADER_MATERIALS)) {
      for (const material of listChunks(table, CHUNK.SHADER_MATERIAL)) {
        const read = readShaderMaterial(material);

        if (read.textures.length || read.normalMap) {
          materials.push(read);
        }
      }
    }
  }
  return materials;
};
