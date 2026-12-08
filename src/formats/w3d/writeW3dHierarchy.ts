import { createW3dStructWriter } from './createW3dStructWriter';
import { W3D_CHUNK } from './w3dChunkIds';
import type { W3dChunkNode } from './w3dChunkTree';

export interface W3dPivotStruct {
  name: string;
  parent: number;
  translation: readonly number[];
  rotation: readonly number[];
  eulerAngles?: readonly number[];
}

export interface W3dHierarchyFields {
  version: number;
  name: string;
  center: readonly number[];
}

export const MAX_PIVOT_NAME = 15;
const HIERARCHY_VERSION = 0x00040001;

const toEulerAngles = ([x, y, z, w]: readonly number[]): number[] => {
  const sinY = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));

  return [
    Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)),
    Math.asin(sinY),
    Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)),
  ];
};

export const writeW3dHierarchy = (
  pivots: readonly W3dPivotStruct[],
  fields: Partial<W3dHierarchyFields> = {},
  fixups?: Uint8Array,
): W3dChunkNode => {
  const header = createW3dStructWriter()
    .u32(fields.version ?? HIERARCHY_VERSION)
    .name(fields.name ?? '', 16)
    .u32(pivots.length);

  (fields.center ?? [0, 0, 0]).slice(0, 3).forEach((value) => header.f32(value));
  const body = createW3dStructWriter();

  for (const pivot of pivots) {
    body.name(pivot.name, 16).u32(pivot.parent < 0 ? 0xffffffff : pivot.parent);
    pivot.translation.slice(0, 3).forEach((value) => body.f32(value));
    (pivot.eulerAngles ?? toEulerAngles(pivot.rotation)).slice(0, 3).forEach((value) => body.f32(value));
    pivot.rotation.slice(0, 4).forEach((value) => body.f32(value));
  }
  const children: W3dChunkNode[] = [
    { id: W3D_CHUNK.HIERARCHY_HEADER, isContainer: false, payload: header.bytes() },
    { id: W3D_CHUNK.PIVOTS, isContainer: false, payload: body.bytes() },
  ];

  if (fixups && fixups.length === pivots.length * 48) {
    children.push({ id: W3D_CHUNK.PIVOT_FIXUPS, isContainer: false, payload: fixups });
  }
  return { id: W3D_CHUNK.HIERARCHY, isContainer: true, children };
};
