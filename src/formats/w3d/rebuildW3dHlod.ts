import { createW3dStructWriter } from './createW3dStructWriter';
import { W3D_CHUNK } from './w3dChunkIds';
import { readName } from './w3dChunks';
import type { W3dChunkNode } from './w3dChunkTree';

export interface W3dHlodEdit {
  mapBone(bone: number): number | undefined;
  keeps(name: string): boolean;
  added: readonly { name: string; bone: number }[];
  moved?: ReadonlyMap<string, number>;
}

const SUB_OBJECT_SIZE = 36;
const ARRAY_HEADER_SIZE = 8;
const ARRAYS = new Set<number>([W3D_CHUNK.HLOD_LOD_ARRAY, W3D_CHUNK.HLOD_AGGREGATE_ARRAY, W3D_CHUNK.HLOD_PROXY_ARRAY]);

const writeSubObject = (bone: number, name: string): W3dChunkNode => ({
  id: W3D_CHUNK.HLOD_SUB_OBJECT,
  isContainer: false,
  payload: createW3dStructWriter().u32(bone).name(name, 32).bytes(),
});

const rewriteArray = (array: W3dChunkNode, edit: W3dHlodEdit, added: W3dHlodEdit['added']): W3dChunkNode => {
  if (!array.isContainer) {
    return array;
  }
  const children: W3dChunkNode[] = [];

  for (const child of array.children) {
    if (child.id !== W3D_CHUNK.HLOD_SUB_OBJECT || child.isContainer || child.payload.length < SUB_OBJECT_SIZE) {
      children.push(child);
      continue;
    }
    const name = readName(child.payload, 4, 32);
    const oldBone = new DataView(child.payload.buffer, child.payload.byteOffset, child.payload.byteLength).getUint32(0, true);
    const bone = edit.moved?.get(name.toUpperCase()) ?? edit.mapBone(oldBone);

    if (!edit.keeps(name) || bone === undefined) {
      continue;
    }
    children.push(bone === oldBone ? child : { ...child, payload: Uint8Array.from(child.payload, (value, at) => (at < 4 ? (bone >>> (at * 8)) & 0xff : value)) });
  }
  children.push(...added.map((each) => writeSubObject(each.bone, each.name)));
  const count = children.filter((child) => child.id === W3D_CHUNK.HLOD_SUB_OBJECT).length;

  return {
    ...array,
    children: children.map((child) => {
      if (child.id !== W3D_CHUNK.HLOD_SUB_OBJECT_ARRAY_HEADER || child.isContainer || child.payload.length < ARRAY_HEADER_SIZE) {
        return child;
      }
      const payload = Uint8Array.from(child.payload);

      new DataView(payload.buffer).setUint32(0, count, true);
      return { ...child, payload };
    }),
  };
};

export const rebuildW3dHlod = (hlod: W3dChunkNode, edit: W3dHlodEdit): W3dChunkNode => {
  if (!hlod.isContainer) {
    return hlod;
  }
  const header = hlod.children.find((child) => child.id === W3D_CHUNK.HLOD_HEADER);
  const lodCount =
    header && !header.isContainer && header.payload.length >= 8
      ? new DataView(header.payload.buffer, header.payload.byteOffset, header.payload.byteLength).getUint32(4, true)
      : 1;
  const lodArrays = hlod.children.filter((child) => child.id === W3D_CHUNK.HLOD_LOD_ARRAY);
  const finest = lodArrays[Math.max(0, Math.min(lodCount, lodArrays.length) - 1)];

  return {
    ...hlod,
    children: hlod.children.map((child) => (ARRAYS.has(child.id) ? rewriteArray(child, edit, child === finest ? edit.added : []) : child)),
  };
};
