import { W3D_CHUNK } from './w3dChunkIds';
import { findW3dPayload } from './w3dChunkTree';
import type { W3dChunkNode } from './w3dChunkTree';
import { readName } from './w3dChunks';

export interface W3dFieldName {
  name: string;
  fieldLength: number;
  isFull: boolean;
}

export interface W3dPivotRecord extends W3dFieldName {
  index: number;
  parent: number;
  placement: Uint8Array;
}

export interface W3dSubObjectRecord extends W3dFieldName {
  array: string;
  boneIndex: number;
}

const PIVOT_SIZE = 60;
const SUB_OBJECT_SIZE = 36;

const readFieldName = (bytes: Uint8Array, at: number, fieldLength: number): W3dFieldName => {
  const field = bytes.subarray(at, Math.min(at + fieldLength, bytes.length));

  return {
    name: readName(bytes, at, fieldLength),
    fieldLength,
    isFull: field.length === fieldLength && !field.includes(0),
  };
};

const NAME_FIELDS = new Map<number, { header: number; at: number; length: number }>([
  [W3D_CHUNK.HIERARCHY, { header: W3D_CHUNK.HIERARCHY_HEADER, at: 4, length: 16 }],
  [W3D_CHUNK.ANIMATION, { header: W3D_CHUNK.ANIMATION_HEADER, at: 4, length: 16 }],
  [W3D_CHUNK.COMPRESSED_ANIMATION, { header: W3D_CHUNK.COMPRESSED_ANIMATION_HEADER, at: 4, length: 16 }],
  [W3D_CHUNK.MORPH_ANIMATION, { header: W3D_CHUNK.MORPHANIM_HEADER, at: 4, length: 16 }],
  [W3D_CHUNK.HLOD, { header: W3D_CHUNK.HLOD_HEADER, at: 8, length: 16 }],
  [W3D_CHUNK.EMITTER, { header: W3D_CHUNK.EMITTER_HEADER, at: 4, length: 16 }],
  [W3D_CHUNK.AGGREGATE, { header: W3D_CHUNK.AGGREGATE_HEADER, at: 4, length: 16 }],
]);

export const readW3dNameFields = (chunk: W3dChunkNode): W3dFieldName[] => {
  if (chunk.id === W3D_CHUNK.MESH) {
    const header = findW3dPayload([chunk], [W3D_CHUNK.MESH, W3D_CHUNK.MESH_HEADER3]);

    return header && header.length >= 40 ? [readFieldName(header, 24, 16), readFieldName(header, 8, 16)] : [];
  }
  if (chunk.id === W3D_CHUNK.BOX) {
    return !chunk.isContainer && chunk.payload.length >= 40 ? [readFieldName(chunk.payload, 8, 32)] : [];
  }
  const field = NAME_FIELDS.get(chunk.id);
  const header = field && findW3dPayload([chunk], [chunk.id, field.header]);

  return field && header && header.length >= field.at + field.length ? [readFieldName(header, field.at, field.length)] : [];
};

export const readW3dObjectName = (chunk: W3dChunkNode): string | undefined => {
  const names = readW3dNameFields(chunk).map((field) => field.name);

  return names.length ? names.filter(Boolean).join('.') : undefined;
};

export const findW3dObject = (chunks: readonly W3dChunkNode[], name: string): W3dChunkNode | undefined =>
  chunks.find((chunk) => readW3dObjectName(chunk)?.toLowerCase() === name.toLowerCase());

export const readW3dPivots = (hierarchy: W3dChunkNode): W3dPivotRecord[] => {
  const payload = findW3dPayload([hierarchy], [W3D_CHUNK.HIERARCHY, W3D_CHUNK.PIVOTS]) ?? new Uint8Array();
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);

  return Array.from({ length: Math.floor(payload.length / PIVOT_SIZE) }, (_, index) => {
    const at = index * PIVOT_SIZE;

    return {
      ...readFieldName(payload, at, 16),
      index,
      parent: view.getUint32(at + 16, true),
      placement: payload.subarray(at + 16, at + PIVOT_SIZE),
    };
  });
};

const SUB_OBJECT_ARRAYS = new Map<number, string>([
  [W3D_CHUNK.HLOD_LOD_ARRAY, 'lod'],
  [W3D_CHUNK.HLOD_AGGREGATE_ARRAY, 'aggregate'],
  [W3D_CHUNK.HLOD_PROXY_ARRAY, 'proxy'],
]);

export const readW3dSubObjects = (hlod: W3dChunkNode): W3dSubObjectRecord[] => {
  if (!hlod.isContainer) {
    return [];
  }
  let lod = 0;

  return hlod.children.flatMap((array) => {
    const kind = SUB_OBJECT_ARRAYS.get(array.id);

    if (!kind || !array.isContainer) {
      return [];
    }
    const label = kind === 'lod' ? `lod ${lod++}` : kind;

    return array.children.flatMap((record) => {
      if (record.id !== W3D_CHUNK.HLOD_SUB_OBJECT || record.isContainer || record.payload.length < SUB_OBJECT_SIZE) {
        return [];
      }
      const view = new DataView(record.payload.buffer, record.payload.byteOffset, record.payload.byteLength);

      return [{ ...readFieldName(record.payload, 4, 32), array: label, boneIndex: view.getUint32(0, true) }];
    });
  });
};
