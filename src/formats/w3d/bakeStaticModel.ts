import type { W3dSurface } from "./w3dMaterialTypes";
import { DEFAULT_SURFACE } from "./w3dMaterialTypes";
import { getMeshVisibility } from "./w3dScene";
import type { ModelScene, SceneMesh } from "./w3dScene";
import type { SceneTexture, SceneTextureAddressing } from "./w3dSceneDraws";

export interface StaticDraw {
  indices: Uint32Array;
  surface: W3dSurface;
  uvs?: Float32Array;
  detailUvs?: Float32Array;
  colors?: Uint8Array;
  texture?: number;
  detailTexture?: number;
  houseMask?: number;
  normalMap?: number;
  textured: boolean;
}

export interface StaticMesh {
  name: string;
  positions: Float32Array;
  normals?: Float32Array;
  bones?: Uint16Array;
  draws: StaticDraw[];
}

export interface BakeOptions {
  withBones?: boolean;
}

export interface StaticModel {
  meshes: StaticMesh[];
  textures: SceneTexture[];
  addressing: SceneTextureAddressing[];
  textureStems: string[];
  bounds: { min: [number, number, number]; max: [number, number, number] };
  triangles: number;
  missing: string[];
}

const getDraws = (mesh: SceneMesh) =>
  mesh.draws ?? [
    {
      pass: 0,
      surface: { ...DEFAULT_SURFACE, blend: mesh.blend, alphaTest: mesh.alphaTest, twoSided: true },
      texture: mesh.texture,
      textured: mesh.texture !== undefined,
      uvs: mesh.uvs,
    },
  ];

const shift = (index: number | undefined, by: number) => (index === undefined ? undefined : index + by);

const getDrawKey = (mesh: { normals?: Float32Array }, draw: StaticDraw) =>
  JSON.stringify([
    draw.surface,
    draw.texture,
    draw.detailTexture,
    draw.houseMask,
    draw.normalMap,
    draw.textured,
    !!mesh.normals,
    !!draw.uvs,
    !!draw.detailUvs,
    !!draw.colors,
  ]);

interface MergedDraw {
  names: string[];
  draw: StaticDraw;
  positions: Float32Array[];
  normals: Float32Array[];
  uvs: Float32Array[];
  detailUvs: Float32Array[];
  colors: Uint8Array[];
  bones: Uint16Array[];
  indices: Uint32Array[];
  vertexCount: number;
}

const listVertexBones = (mesh: SceneMesh, vertexCount: number): Uint16Array => {
  const bones = new Uint16Array(vertexCount);

  if (mesh.bone !== undefined) {
    bones.fill(mesh.bone);
  } else if (mesh.local && mesh.local.bones.length >= vertexCount * 2) {
    for (let vertex = 0; vertex < vertexCount; vertex++) {
      bones[vertex] = mesh.local.bones[vertex * 2];
    }
  }
  return bones;
};

const joinFloats = (parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));

  parts.reduce((at, part) => (out.set(part, at), at + part.length), 0);
  return out;
};

const joinBones = (parts: Uint16Array[]) => {
  const out = new Uint16Array(parts.reduce((sum, part) => sum + part.length, 0));

  parts.reduce((at, part) => (out.set(part, at), at + part.length), 0);
  return out;
};

export const bakeStaticModel = (scenes: readonly ModelScene[], { withBones = false }: BakeOptions = {}): StaticModel => {
  const model: StaticModel = {
    meshes: [],
    textures: [],
    addressing: [],
    textureStems: [],
    bounds: { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] },
    triangles: 0,
    missing: [],
  };
  const merged = new Map<string, MergedDraw>();

  for (const [sceneAt, scene] of scenes.entries()) {
    const base = model.textures.length;
    const visible = getMeshVisibility(scene);

    model.textures.push(...scene.textures);
    model.addressing.push(
      ...scene.textures.map((_, at) => scene.addressing?.[at] ?? { clampU: false, clampV: false }),
    );
    model.textureStems.push(...scene.textures.map((_, at) => scene.textureStems?.[at] ?? ''));
    model.missing.push(...scene.missing.filter((name) => !model.missing.includes(name)));
    scene.meshes.forEach((mesh, at) => {
      const vertexCount = Math.floor(mesh.positions.length / 3);

      if (!visible[at] || mesh.pickProxy || !vertexCount) {
        return;
      }
      for (let point = 0; point + 2 < mesh.positions.length; point += 3) {
        for (let axis = 0; axis < 3; axis++) {
          model.bounds.min[axis] = Math.min(model.bounds.min[axis], mesh.positions[point + axis]);
          model.bounds.max[axis] = Math.max(model.bounds.max[axis], mesh.positions[point + axis]);
        }
      }

      const normals = mesh.normals && mesh.normals.length >= vertexCount * 3 ? mesh.normals : undefined;
      const bones = withBones && sceneAt === 0 ? listVertexBones(mesh, vertexCount) : new Uint16Array(vertexCount);

      for (const source of getDraws(mesh)) {
        const indices = source.indices ?? mesh.indices;
        const draw: StaticDraw = {
          indices,
          surface: source.surface,
          uvs: source.uvs,
          detailUvs: "detailUvs" in source ? source.detailUvs : undefined,
          colors: "colors" in source ? source.colors : undefined,
          texture: shift(source.texture, base),
          detailTexture: shift("detailTexture" in source ? source.detailTexture : undefined, base),
          houseMask: shift("houseMask" in source ? source.houseMask : undefined, base),
          normalMap: shift("normalMap" in source ? source.normalMap : undefined, base),
          textured: source.textured,
        };

        if (indices.some((index) => index >= vertexCount)) {
          continue;
        }
        model.triangles += Math.floor(indices.length / 3);

        const key = getDrawKey({ normals }, draw);
        let group = merged.get(key);

        if (!group) {
          group = {
            names: [],
            draw,
            positions: [],
            normals: [],
            uvs: [],
            detailUvs: [],
            colors: [],
            bones: [],
            indices: [],
            vertexCount: 0,
          };
          merged.set(key, group);
        }
        if (!group.names.includes(mesh.name)) {
          group.names.push(mesh.name);
        }

        const offset = group.vertexCount;

        group.positions.push(mesh.positions.subarray(0, vertexCount * 3));
        if (normals) {
          group.normals.push(normals.subarray(0, vertexCount * 3));
        }
        if (draw.uvs) {
          group.uvs.push(draw.uvs.subarray(0, vertexCount * 2));
        }
        if (draw.detailUvs) {
          group.detailUvs.push(draw.detailUvs.subarray(0, vertexCount * 2));
        }
        if (draw.colors) {
          group.colors.push(draw.colors.subarray(0, vertexCount * 4));
        }
        group.bones.push(bones);
        group.indices.push(offset ? indices.map((index) => index + offset) : indices);
        group.vertexCount += vertexCount;
      }
    });
  }
  for (const group of merged.values()) {
    const colors = new Uint8Array(group.colors.reduce((sum, part) => sum + part.length, 0));
    const indices = new Uint32Array(group.indices.reduce((sum, part) => sum + part.length, 0));

    group.colors.reduce((at, part) => (colors.set(part, at), at + part.length), 0);
    group.indices.reduce((at, part) => (indices.set(part, at), at + part.length), 0);
    model.meshes.push({
      name: group.names.join("+"),
      positions: joinFloats(group.positions),
      normals: group.normals.length ? joinFloats(group.normals) : undefined,
      bones: withBones ? joinBones(group.bones) : undefined,
      draws: [
        {
          ...group.draw,
          indices,
          uvs: group.uvs.length ? joinFloats(group.uvs) : undefined,
          detailUvs: group.detailUvs.length ? joinFloats(group.detailUvs) : undefined,
          colors: group.colors.length ? colors : undefined,
        },
      ],
    });
  }
  if (!model.meshes.length) {
    model.bounds = { min: [0, 0, 0], max: [0, 0, 0] };
  }
  return model;
};
