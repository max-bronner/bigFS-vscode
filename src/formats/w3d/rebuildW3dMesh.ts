import { buildW3dAabTree } from './buildW3dAabTree';
import { createW3dStructWriter } from './createW3dStructWriter';
import { W3D_CHUNK } from './w3dChunkIds';
import type { W3dChunkNode } from './w3dChunkTree';

export interface W3dMeshPass {
  vertexMaterialIds: readonly number[];
  shaderIds: readonly number[];
  fxMaterialIds: readonly number[];
  colors?: Uint8Array;
  texcoords?: Float32Array;
  stages: { textureIds: readonly number[]; texcoords?: Float32Array }[];
}

export interface W3dMeshGeometry {
  positions: Float32Array;
  normals?: Float32Array;
  secondPositions?: Float32Array;
  secondNormals?: Float32Array;
  influences?: Uint16Array;
  indices: Uint32Array;
  surfaceTypes: Uint32Array;
  shadeIndices: Uint32Array;
  passes: W3dMeshPass[];
  tangentTexcoords?: Float32Array;
  isSkin?: boolean;
}

export interface W3dNewMesh {
  meshName: string;
  containerName: string;
  isSkin: boolean;
  texture?: string;
}

const GEOMETRY_TYPE_MASK = 0x00ff0000;
const GEOMETRY_TYPE_SKIN = 0x00020000;
const HEADER_SIZE = 116;
const VERTEX_CHANNEL_LOCATION = 1;
const VERTEX_CHANNEL_NORMAL = 2;
const VERTEX_CHANNEL_TEXCOORD = 4;
const VERTEX_CHANNEL_COLOR = 8;
const VERTEX_CHANNEL_BONEID = 16;
const FACE_CHANNEL_FACE = 1;
const LEAF = (id: number, payload: Uint8Array): W3dChunkNode => ({ id, isContainer: false, payload });
const DROPPED = new Set<number>([
  W3D_CHUNK.PRELIT_UNLIT,
  W3D_CHUNK.PRELIT_VERTEX,
  W3D_CHUNK.PRELIT_LIGHTMAP_MULTI_PASS,
  W3D_CHUNK.PRELIT_LIGHTMAP_MULTI_TEXTURE,
  W3D_CHUNK.DIG,
  W3D_CHUNK.SCG,
  W3D_CHUNK.PER_FACE_TEXCOORD_IDS,
]);

const CHUNK_NAMES = new Map(Object.entries(W3D_CHUNK).map(([name, id]) => [id as number, name]));

const floats = (values: ArrayLike<number>) => {
  const writer = createW3dStructWriter();

  for (let at = 0; at < values.length; at++) {
    writer.f32(values[at]);
  }
  return writer.bytes();
};

const uints = (values: ArrayLike<number>) => {
  const writer = createW3dStructWriter();

  for (let at = 0; at < values.length; at++) {
    writer.u32(values[at]);
  }
  return writer.bytes();
};

const writeTriangles = ({ positions, indices, surfaceTypes }: W3dMeshGeometry) => {
  const writer = createW3dStructWriter();
  const read = (vertex: number) => [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]];

  for (let triangle = 0; triangle < indices.length / 3; triangle++) {
    const [a, b, c] = [indices[triangle * 3], indices[triangle * 3 + 1], indices[triangle * 3 + 2]];
    const [p, q, r] = [read(a), read(b), read(c)];
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(n[0], n[1], n[2]) || 1;
    const normal = n.map((value) => value / length);

    writer.u32(a).u32(b).u32(c).u32(surfaceTypes[triangle] ?? 0);
    normal.forEach((value) => writer.f32(value));
    writer.f32(normal[0] * p[0] + normal[1] * p[1] + normal[2] * p[2]);
  }
  return writer.bytes();
};

const computeTangents = ({ positions, indices, tangentTexcoords: uvs }: W3dMeshGeometry) => {
  const vertexCount = positions.length / 3;
  const tangents = new Float64Array(vertexCount * 3);
  const bitangents = new Float64Array(vertexCount * 3);

  if (uvs && uvs.length === vertexCount * 2) {
    for (let triangle = 0; triangle < indices.length / 3; triangle++) {
      const [a, b, c] = [indices[triangle * 3], indices[triangle * 3 + 1], indices[triangle * 3 + 2]];
      const e1 = [0, 1, 2].map((axis) => positions[b * 3 + axis] - positions[a * 3 + axis]);
      const e2 = [0, 1, 2].map((axis) => positions[c * 3 + axis] - positions[a * 3 + axis]);
      const du1 = uvs[b * 2] - uvs[a * 2];
      const dv1 = uvs[b * 2 + 1] - uvs[a * 2 + 1];
      const du2 = uvs[c * 2] - uvs[a * 2];
      const dv2 = uvs[c * 2 + 1] - uvs[a * 2 + 1];
      const determinant = du1 * dv2 - du2 * dv1;

      if (Math.abs(determinant) < 1e-12) {
        continue;
      }
      const r = 1 / determinant;

      for (const vertex of [a, b, c]) {
        for (let axis = 0; axis < 3; axis++) {
          tangents[vertex * 3 + axis] += (e1[axis] * dv2 - e2[axis] * dv1) * r;
          bitangents[vertex * 3 + axis] += (e2[axis] * du1 - e1[axis] * du2) * r;
        }
      }
    }
  }
  const normalize = (values: Float64Array, fallback: number) => {
    for (let at = 0; at < values.length; at += 3) {
      const length = Math.hypot(values[at], values[at + 1], values[at + 2]);

      if (length > 0) {
        values[at] /= length;
        values[at + 1] /= length;
        values[at + 2] /= length;
      } else {
        values[at + fallback] = 1;
      }
    }
    return values;
  };

  return { tangents: normalize(tangents, 0), bitangents: normalize(bitangents, 1) };
};

const writeInfluences = (influences: Uint16Array) => {
  const writer = createW3dStructWriter();

  for (let at = 0; at < influences.length; at += 4) {
    writer.u16(influences[at]).u16(influences[at + 1]).u16(influences[at + 2]).u16(influences[at + 3]);
  }
  return writer.bytes();
};

const writeColors = (colors: Uint8Array) => Uint8Array.from(colors);

const patchHeader = (payload: Uint8Array, geometry: W3dMeshGeometry): Uint8Array => {
  const header = new Uint8Array(Math.max(payload.length, HEADER_SIZE));

  header.set(payload);
  const view = new DataView(header.buffer);
  const { positions } = geometry;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  for (let at = 0; at < positions.length; at++) {
    min[at % 3] = Math.min(min[at % 3], positions[at]);
    max[at % 3] = Math.max(max[at % 3], positions[at]);
  }
  if (!positions.length) {
    min.fill(0);
    max.fill(0);
  }
  const center = min.map((value, axis) => (value + max[axis]) / 2);
  let radius = 0;

  for (let at = 0; at < positions.length; at += 3) {
    radius = Math.max(radius, Math.hypot(positions[at] - center[0], positions[at + 1] - center[1], positions[at + 2] - center[2]));
  }
  view.setUint32(40, geometry.indices.length / 3, true);
  view.setUint32(44, positions.length / 3, true);
  if (geometry.isSkin !== undefined) {
    view.setUint32(4, (view.getUint32(4, true) & ~GEOMETRY_TYPE_MASK) | (geometry.isSkin ? GEOMETRY_TYPE_SKIN : 0), true);
    view.setUint32(68, (view.getUint32(68, true) & ~VERTEX_CHANNEL_BONEID) | (geometry.isSkin ? VERTEX_CHANNEL_BONEID : 0), true);
  }
  [...min, ...max, ...center, radius].forEach((value, index) => view.setFloat32(76 + index * 4, value, true));
  return header;
};

const writeIds = (ids: readonly number[]) => uints(ids);

const rebuildStage = (stage: W3dChunkNode, written: W3dMeshPass['stages'][number] | undefined): W3dChunkNode => {
  if (!stage.isContainer || !written) {
    return stage;
  }
  const children: W3dChunkNode[] = [];

  for (const child of stage.children) {
    if (child.id === W3D_CHUNK.TEXTURE_IDS) {
      children.push(LEAF(child.id, writeIds(written.textureIds)));
    } else if (child.id === W3D_CHUNK.STAGE_TEXCOORDS) {
      if (written.texcoords) {
        children.push(LEAF(child.id, floats(written.texcoords)));
      }
    } else if (!DROPPED.has(child.id)) {
      children.push(child);
    }
  }
  return { ...stage, children };
};

const rebuildPass = (pass: W3dChunkNode, written: W3dMeshPass | undefined): W3dChunkNode => {
  if (!pass.isContainer || !written) {
    return pass;
  }
  const children: W3dChunkNode[] = [];
  let stage = 0;
  let hasColors = false;

  for (const child of pass.children) {
    switch (child.id) {
      case W3D_CHUNK.VERTEX_MATERIAL_IDS:
        children.push(LEAF(child.id, writeIds(written.vertexMaterialIds)));
        break;
      case W3D_CHUNK.SHADER_IDS:
        children.push(LEAF(child.id, writeIds(written.shaderIds)));
        break;
      case W3D_CHUNK.SHADER_MATERIAL_ID:
        children.push(LEAF(child.id, writeIds(written.fxMaterialIds)));
        break;
      case W3D_CHUNK.DCG:
        hasColors = true;
        if (written.colors) {
          children.push(LEAF(child.id, writeColors(written.colors)));
        }
        break;
      case W3D_CHUNK.STAGE_TEXCOORDS:
        if (written.texcoords) {
          children.push(LEAF(child.id, floats(written.texcoords)));
        }
        break;
      case W3D_CHUNK.TEXTURE_STAGE:
        children.push(rebuildStage(child, written.stages[stage++]));
        break;
      default:
        if (!DROPPED.has(child.id)) {
          children.push(child);
        }
    }
  }
  if (!hasColors && written.colors) {
    const at = children.findIndex((child) => child.id === W3D_CHUNK.TEXTURE_STAGE);

    children.splice(at < 0 ? children.length : at, 0, LEAF(W3D_CHUNK.DCG, writeColors(written.colors)));
  }
  return { ...pass, children };
};

export const rebuildW3dMesh = (original: W3dChunkNode, geometry: W3dMeshGeometry): { mesh: W3dChunkNode; dropped: string[] } => {
  if (!original.isContainer) {
    return { mesh: original, dropped: [] };
  }
  const children: W3dChunkNode[] = [];
  const dropped = new Set<string>();
  const tangents = original.children.some((child) => child.id === W3D_CHUNK.TANGENTS) ? computeTangents(geometry) : undefined;
  const has = (id: number) => original.children.some((child) => child.id === id);
  const { secondPositions } = geometry;
  const secondNormals = secondPositions && (geometry.secondNormals ?? new Float32Array(secondPositions.length));
  const secondAfter = has(W3D_CHUNK.VERTEX_NORMALS) ? W3D_CHUNK.VERTEX_NORMALS : W3D_CHUNK.VERTICES;
  const influencesAfter = has(W3D_CHUNK.VERTEX_SHADE_INDICES) ? W3D_CHUNK.VERTEX_SHADE_INDICES : W3D_CHUNK.TRIANGLES;
  let isSecondAdded = false;
  const addSecond = () => {
    if (!secondPositions || isSecondAdded) {
      return;
    }
    isSecondAdded = true;
    if (!has(W3D_CHUNK.VERTICES_2)) {
      children.push(LEAF(W3D_CHUNK.VERTICES_2, floats(secondPositions)));
    }
    if (!has(W3D_CHUNK.VERTEX_NORMALS_2)) {
      children.push(LEAF(W3D_CHUNK.VERTEX_NORMALS_2, floats(secondNormals!)));
    }
  };
  let pass = 0;

  for (const child of original.children) {
    switch (child.id) {
      case W3D_CHUNK.MESH_HEADER3:
        children.push(child.isContainer ? child : LEAF(child.id, patchHeader(child.payload, geometry)));
        break;
      case W3D_CHUNK.VERTICES:
        children.push(LEAF(child.id, floats(geometry.positions)));
        break;
      case W3D_CHUNK.VERTEX_NORMALS:
        if (geometry.normals) {
          children.push(LEAF(child.id, floats(geometry.normals)));
        }
        break;
      case W3D_CHUNK.VERTICES_2:
        if (secondPositions) {
          children.push(LEAF(child.id, floats(secondPositions)));
        }
        break;
      case W3D_CHUNK.VERTEX_NORMALS_2:
        if (secondNormals) {
          children.push(LEAF(child.id, floats(secondNormals)));
        }
        break;
      case W3D_CHUNK.TRIANGLES:
        children.push(LEAF(child.id, writeTriangles(geometry)));
        break;
      case W3D_CHUNK.VERTEX_SHADE_INDICES:
        children.push(LEAF(child.id, uints(geometry.shadeIndices)));
        break;
      case W3D_CHUNK.VERTEX_INFLUENCES:
        if (geometry.influences) {
          children.push(LEAF(child.id, writeInfluences(geometry.influences)));
        }
        break;
      case W3D_CHUNK.TANGENTS:
        children.push(LEAF(child.id, floats(tangents!.tangents)));
        break;
      case W3D_CHUNK.BITANGENTS:
        children.push(LEAF(child.id, floats(tangents!.bitangents)));
        break;
      case W3D_CHUNK.MATERIAL_PASS:
        children.push(rebuildPass(child, geometry.passes[pass++]));
        break;
      case W3D_CHUNK.AABTREE:
        children.push(buildW3dAabTree(geometry.positions, geometry.indices));
        break;
      default:
        if (DROPPED.has(child.id)) {
          dropped.add(CHUNK_NAMES.get(child.id) ?? `0x${child.id.toString(16)}`);
        } else {
          children.push(child);
        }
    }
    if (child.id === secondAfter) {
      addSecond();
    }
    if (child.id === influencesAfter && geometry.influences && !has(W3D_CHUNK.VERTEX_INFLUENCES)) {
      children.push(LEAF(W3D_CHUNK.VERTEX_INFLUENCES, writeInfluences(geometry.influences)));
    }
  }
  return { mesh: { ...original, children }, dropped: [...dropped] };
};

export const createW3dMesh = (made: W3dNewMesh, geometry: W3dMeshGeometry): W3dChunkNode => {
  const vertexCount = geometry.positions.length / 3;
  const header = createW3dStructWriter()
    .u32(0x00040002)
    .u32(made.isSkin ? GEOMETRY_TYPE_SKIN : 0)
    .name(made.meshName, 16)
    .name(made.containerName, 16)
    .u32(geometry.indices.length / 3)
    .u32(vertexCount)
    .u32(1)
    .u32(0)
    .i32(0)
    .u32(0)
    .u32(0)
    .u32(VERTEX_CHANNEL_LOCATION | VERTEX_CHANNEL_NORMAL | VERTEX_CHANNEL_TEXCOORD | (geometry.passes[0]?.colors ? VERTEX_CHANNEL_COLOR : 0) | (made.isSkin ? VERTEX_CHANNEL_BONEID : 0))
    .u32(FACE_CHANNEL_FACE)
    .raw(new Uint8Array(40))
    .bytes();
  const material = createW3dStructWriter()
    .u32(0)
    .raw(Uint8Array.of(255, 255, 255, 0, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0))
    .f32(1)
    .f32(1)
    .f32(0)
    .bytes();
  const shader = Uint8Array.of(3, 1, 0, 0, 0, 1, 0, 1, made.texture ? 1 : 0, 0, 0, 0, 0, 0, 0, 0);
  const pass = geometry.passes[0];
  const passChildren: W3dChunkNode[] = [
    LEAF(W3D_CHUNK.VERTEX_MATERIAL_IDS, uints([0])),
    LEAF(W3D_CHUNK.SHADER_IDS, uints([0])),
    ...(pass?.colors ? [LEAF(W3D_CHUNK.DCG, writeColors(pass.colors))] : []),
    ...(made.texture
      ? [
          {
            id: W3D_CHUNK.TEXTURE_STAGE,
            isContainer: true as const,
            children: [
              LEAF(W3D_CHUNK.TEXTURE_IDS, uints([0])),
              ...(pass?.stages[0]?.texcoords ? [LEAF(W3D_CHUNK.STAGE_TEXCOORDS, floats(pass.stages[0].texcoords))] : []),
            ],
          },
        ]
      : []),
  ];
  const textureName = made.texture ? new TextEncoder().encode(`${made.texture}\0`) : undefined;
  const skeleton: W3dChunkNode = {
    id: W3D_CHUNK.MESH,
    isContainer: true,
    children: [
      LEAF(W3D_CHUNK.MESH_HEADER3, header),
      LEAF(W3D_CHUNK.VERTICES, new Uint8Array(0)),
      LEAF(W3D_CHUNK.VERTEX_NORMALS, new Uint8Array(0)),
      LEAF(W3D_CHUNK.TRIANGLES, new Uint8Array(0)),
      LEAF(W3D_CHUNK.VERTEX_SHADE_INDICES, new Uint8Array(0)),
      ...(made.isSkin ? [LEAF(W3D_CHUNK.VERTEX_INFLUENCES, new Uint8Array(0))] : []),
      LEAF(W3D_CHUNK.MATERIAL_INFO, uints([1, 1, 1, made.texture ? 1 : 0])),
      {
        id: W3D_CHUNK.VERTEX_MATERIALS,
        isContainer: true,
        children: [
          {
            id: W3D_CHUNK.VERTEX_MATERIAL,
            isContainer: true,
            children: [LEAF(W3D_CHUNK.VERTEX_MATERIAL_NAME, new TextEncoder().encode('Default\0')), LEAF(W3D_CHUNK.VERTEX_MATERIAL_INFO, material)],
          },
        ],
      },
      LEAF(W3D_CHUNK.SHADERS, shader),
      ...(textureName
        ? [
            {
              id: W3D_CHUNK.TEXTURES,
              isContainer: true as const,
              children: [{ id: W3D_CHUNK.TEXTURE, isContainer: true as const, children: [LEAF(W3D_CHUNK.TEXTURE_NAME, textureName)] }],
            },
          ]
        : []),
      { id: W3D_CHUNK.MATERIAL_PASS, isContainer: true, children: passChildren },
    ],
  };
  const single: W3dMeshPass = { vertexMaterialIds: [0], shaderIds: [0], fxMaterialIds: [], colors: pass?.colors, stages: made.texture ? [{ textureIds: [0], texcoords: pass?.stages[0]?.texcoords }] : [] };

  return rebuildW3dMesh(skeleton, { ...geometry, passes: [single] }).mesh;
};
