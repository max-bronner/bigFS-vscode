import { editW3dTableEntry } from './editW3dTableEntry';
import { W3D_CHUNK } from './w3dChunkIds';
import type { W3dChunkNode } from './w3dChunkTree';
import type { Rgb } from './w3dMaterialChunks';
import { FX_PROPERTY_TYPES, readFxProperty } from './readW3dMeshTables';
import type { W3dFxProperty, W3dMeshHeaderEntry, W3dShaderEntry, W3dTextureEntry, W3dVertexMaterialEntry } from './readW3dMeshTables';

export type W3dVertexMaterialEdit = Partial<Omit<W3dVertexMaterialEntry, 'mappers' | 'hasInfo'>>;

export interface W3dFxEdit {
  shader?: string;
  technique?: number;
  properties?: readonly W3dFxProperty[];
}

export interface W3dMeshTablesEdit {
  header?: Partial<W3dMeshHeaderEntry>;
  vertexMaterials?: ReadonlyMap<number, W3dVertexMaterialEdit>;
  shaders?: ReadonlyMap<number, Partial<W3dShaderEntry>>;
  textures?: ReadonlyMap<number, Partial<Omit<W3dTextureEntry, 'hasInfo'>>>;
  fxMaterials?: ReadonlyMap<number, W3dFxEdit>;
}

const VERTEX_COLOUR_AT = { ambient: 4, diffuse: 8, specular: 12, emissive: 16 } as const;
const VERTEX_FLOAT_AT = { shininess: 20, opacity: 24, translucency: 28 } as const;
const SHADER_BYTE_AT: Record<keyof W3dShaderEntry, number> = {
  depthCompare: 0,
  depthMask: 1,
  colorMask: 2,
  destBlend: 3,
  fogFunc: 4,
  primaryGradient: 5,
  secondaryGradient: 6,
  srcBlend: 7,
  texturing: 8,
  detailColor: 9,
  detailAlpha: 10,
  preset: 11,
  alphaTest: 12,
  postDetailColor: 13,
  postDetailAlpha: 14,
};
const MAPPER_BITS = 0x00ffff00;
const SHADER_SIZE = 16;
const MAX_FX_SHADER_NAME = 31;
const MAX_TEXT = 4096;

const toByte = (value: number) => Math.round(Math.min(Math.max(Number.isFinite(value) ? value : 0, 0), 1) * 255);
const toU8 = (value: number) => Math.min(Math.max(Math.trunc(Number.isFinite(value) ? value : 0), 0), 0xff);

const encodeText = (text: string, limit = MAX_TEXT): Uint8Array => {
  const bytes = new Uint8Array(Math.min(text.length, limit) + 1);

  for (let at = 0; at < bytes.length - 1; at++) {
    const code = text.charCodeAt(at);

    bytes[at] = code <= 0xff ? code : 0x3f;
  }
  return bytes;
};

const leaf = (id: number, payload: Uint8Array): W3dChunkNode => ({ id, isContainer: false, payload });

const createDataView = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const withChildren = (node: W3dChunkNode, children: W3dChunkNode[]): W3dChunkNode => (node.isContainer ? { ...node, children } : node);

const editVertexInfo = (payload: Uint8Array, edit: W3dVertexMaterialEdit): Uint8Array => {
  const out = Uint8Array.from(payload);
  const view = createDataView(out);

  if (edit.flags !== undefined) {
    view.setUint32(0, (view.getUint32(0, true) & MAPPER_BITS) | (edit.flags & ~MAPPER_BITS), true);
  }
  for (const [name, at] of Object.entries(VERTEX_COLOUR_AT) as [keyof typeof VERTEX_COLOUR_AT, number][]) {
    const colour: Rgb | undefined = edit[name];

    colour?.forEach((channel, index) => (out[at + index] = toByte(channel)));
  }
  for (const [name, at] of Object.entries(VERTEX_FLOAT_AT) as [keyof typeof VERTEX_FLOAT_AT, number][]) {
    const value = edit[name];

    if (value !== undefined && Number.isFinite(value)) {
      view.setFloat32(at, value, true);
    }
  }
  return out;
};

const editVertexMaterial = (entry: W3dChunkNode, edit: W3dVertexMaterialEdit): W3dChunkNode => {
  if (!entry.isContainer) {
    return entry;
  }
  return withChildren(
    entry,
    entry.children.map((child) =>
      child.id === W3D_CHUNK.VERTEX_MATERIAL_INFO && !child.isContainer && child.payload.length >= 32
        ? { ...child, payload: editVertexInfo(child.payload, edit) }
        : child,
    ),
  );
};

const editShaders = (payload: Uint8Array, edits: ReadonlyMap<number, Partial<W3dShaderEntry>>): Uint8Array => {
  const out = Uint8Array.from(payload);

  for (const [index, edit] of edits) {
    const base = index * SHADER_SIZE;

    if (index < 0 || base + SHADER_SIZE > out.length) {
      continue;
    }
    for (const [name, value] of Object.entries(edit) as [keyof W3dShaderEntry, number][]) {
      if (value !== undefined && name in SHADER_BYTE_AT) {
        out[base + SHADER_BYTE_AT[name]] = toU8(value);
      }
    }
  }
  return out;
};

const writeTextureInfo = (stored: Uint8Array | undefined, edit: Partial<Omit<W3dTextureEntry, 'hasInfo'>>): Uint8Array => {
  const out = new Uint8Array(12);

  if (stored) {
    out.set(stored.subarray(0, 12));
  }
  const view = createDataView(out);

  if (edit.attributes !== undefined) {
    view.setUint16(0, Math.min(Math.max(Math.trunc(edit.attributes), 0), 0xffff), true);
  }
  if (edit.animation !== undefined) {
    view.setUint16(2, Math.min(Math.max(Math.trunc(edit.animation), 0), 0xffff), true);
  }
  if (edit.frameCount !== undefined) {
    view.setUint32(4, Math.min(Math.max(Math.trunc(edit.frameCount), 0), 0xffffffff), true);
  }
  if (edit.frameRate !== undefined && Number.isFinite(edit.frameRate)) {
    view.setFloat32(8, edit.frameRate, true);
  }
  return out;
};

const editTexture = (entry: W3dChunkNode, edit: Partial<Omit<W3dTextureEntry, 'hasInfo'>>): W3dChunkNode => {
  if (!entry.isContainer) {
    return entry;
  }
  const children = entry.children.map((child) =>
    child.id === W3D_CHUNK.TEXTURE_NAME && edit.name !== undefined ? leaf(W3D_CHUNK.TEXTURE_NAME, encodeText(edit.name)) : child,
  );
  const isInfoEdited = edit.attributes !== undefined || edit.animation !== undefined || edit.frameCount !== undefined || edit.frameRate !== undefined;
  const info = children.findIndex((child) => child.id === W3D_CHUNK.TEXTURE_INFO && !child.isContainer);

  if (isInfoEdited && info >= 0) {
    const stored = children[info];

    children[info] = leaf(W3D_CHUNK.TEXTURE_INFO, writeTextureInfo(stored.isContainer ? undefined : stored.payload, edit));
  } else if (isInfoEdited) {
    children.push(leaf(W3D_CHUNK.TEXTURE_INFO, writeTextureInfo(undefined, edit)));
  }
  return withChildren(entry, children);
};

const writeFxProperty = (property: W3dFxProperty): Uint8Array | undefined => {
  const name = encodeText(property.name, 255);
  const type = FX_PROPERTY_TYPES[property.type];

  if (type === undefined) {
    return undefined;
  }
  let value: Uint8Array;

  if (property.type === 'texture') {
    const text = encodeText(String(property.value));

    value = new Uint8Array(4 + text.length);
    createDataView(value).setUint32(0, text.length, true);
    value.set(text, 4);
  } else if (property.type === 'bool') {
    value = Uint8Array.of(property.value ? 1 : 0);
  } else if (property.type === 'int') {
    value = new Uint8Array(4);
    createDataView(value).setUint32(0, Math.min(Math.max(Math.trunc(Number(property.value) || 0), 0), 0xffffffff), true);
  } else {
    const width = type - 1;
    const numbers = Array.isArray(property.value) ? property.value : [Number(property.value)];

    value = new Uint8Array(width * 4);
    for (let index = 0; index < width; index++) {
      createDataView(value).setFloat32(index * 4, Number.isFinite(numbers[index]) ? numbers[index] : 0, true);
    }
  }
  const out = new Uint8Array(8 + name.length + value.length);
  const view = createDataView(out);

  view.setUint32(0, type, true);
  view.setUint32(4, name.length, true);
  out.set(name, 8);
  out.set(value, 8 + name.length);
  return out;
};

const isSameFxProperty = (a: W3dFxProperty, b: W3dFxProperty) =>
  a.name === b.name && a.type === b.type && JSON.stringify(a.value) === JSON.stringify(b.value);

const editFxMaterial = (entry: W3dChunkNode, edit: W3dFxEdit): W3dChunkNode => {
  if (!entry.isContainer) {
    return entry;
  }
  let children = entry.children.map((child) => {
    if (child.id !== W3D_CHUNK.SHADER_MATERIAL_HEADER || child.isContainer || child.payload.length < 37) {
      return child;
    }
    const payload = Uint8Array.from(child.payload);

    if (edit.shader !== undefined) {
      payload.fill(0, 1, 33);
      payload.set(encodeText(edit.shader, MAX_FX_SHADER_NAME), 1);
    }
    if (edit.technique !== undefined) {
      createDataView(payload).setUint32(33, Math.min(Math.max(Math.trunc(edit.technique), 0), 0xffffffff), true);
    }
    return { ...child, payload };
  });

  if (edit.properties) {
    const stored = children.filter((child) => child.id === W3D_CHUNK.SHADER_MATERIAL_PROPERTY);
    const read = new Map(stored.map((child) => [child, child.isContainer ? undefined : readFxProperty(child.payload)]));
    const written = edit.properties.flatMap((property): W3dChunkNode[] => {
      const same = stored.find((child) => {
        const each = read.get(child);

        return each && isSameFxProperty(each, property);
      });
      const payload = same ? undefined : writeFxProperty(property);

      return same ? [same] : payload ? [leaf(W3D_CHUNK.SHADER_MATERIAL_PROPERTY, payload)] : [];
    });
    const unreadable = stored.filter((child) => !read.get(child));
    const first = children.findIndex((child) => child.id === W3D_CHUNK.SHADER_MATERIAL_PROPERTY);
    const rest = children.filter((child) => child.id !== W3D_CHUNK.SHADER_MATERIAL_PROPERTY);
    const at = first >= 0 ? first : rest.length;

    children = [...rest.slice(0, at), ...written, ...unreadable, ...rest.slice(at)];
  }
  return withChildren(entry, children);
};

const editHeader = (mesh: W3dChunkNode, edit: Partial<W3dMeshHeaderEntry>): W3dChunkNode => {
  if (!mesh.isContainer) {
    return mesh;
  }
  let children = mesh.children.map((child) => {
    if (child.id !== W3D_CHUNK.MESH_HEADER3 || child.isContainer || child.payload.length < 116) {
      return child;
    }
    const payload = Uint8Array.from(child.payload);
    const view = createDataView(payload);

    if (edit.attributes !== undefined) {
      view.setUint32(4, edit.attributes >>> 0, true);
    }
    if (edit.sortLevel !== undefined) {
      view.setInt32(56, Math.min(Math.max(Math.trunc(edit.sortLevel), -0x80000000), 0x7fffffff), true);
    }
    return { ...child, payload };
  });

  if (edit.userText !== undefined) {
    const text = edit.userText;
    const at = children.findIndex((child) => child.id === W3D_CHUNK.MESH_USER_TEXT);

    if (!text) {
      children = children.filter((child) => child.id !== W3D_CHUNK.MESH_USER_TEXT);
    } else if (at >= 0) {
      children[at] = leaf(W3D_CHUNK.MESH_USER_TEXT, encodeText(text));
    } else {
      const header = children.findIndex((child) => child.id === W3D_CHUNK.MESH_HEADER3);

      children.splice(header + 1, 0, leaf(W3D_CHUNK.MESH_USER_TEXT, encodeText(text)));
    }
  }
  return withChildren(mesh, children);
};

export const editW3dMeshTables = (mesh: W3dChunkNode, edit: W3dMeshTablesEdit): W3dChunkNode => {
  let out = edit.header ? editHeader(mesh, edit.header) : mesh;

  if (!out.isContainer) {
    return out;
  }
  const editEntries = <T>(tableId: number, entryId: number, edits: ReadonlyMap<number, T> | undefined, edit: (entry: W3dChunkNode, change: T) => W3dChunkNode) => {
    for (const [index, change] of edits ?? []) {
      out = editW3dTableEntry(out, tableId, entryId, index, (entry) => edit(entry, change)) ?? out;
    }
  };

  editEntries(W3D_CHUNK.VERTEX_MATERIALS, W3D_CHUNK.VERTEX_MATERIAL, edit.vertexMaterials, editVertexMaterial);
  editEntries(W3D_CHUNK.TEXTURES, W3D_CHUNK.TEXTURE, edit.textures, editTexture);
  editEntries(W3D_CHUNK.SHADER_MATERIALS, W3D_CHUNK.SHADER_MATERIAL, edit.fxMaterials, editFxMaterial);
  if (edit.shaders?.size) {
    const shaders = edit.shaders;

    out = withChildren(
      out,
      (out.isContainer ? out.children : []).map((child) => (child.id === W3D_CHUNK.SHADERS && !child.isContainer ? { ...child, payload: editShaders(child.payload, shaders) } : child)),
    );
  }
  return out;
};
