import { composeTransforms, normalizeQuaternion } from '../../core/rigidTransform';
import type { Quaternion, RigidTransform, Vector3 } from '../../core/rigidTransform';
import { parseW3dAnimations, sampleChannel } from '../../formats/w3d/w3dAnimation';
import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { readChunks } from '../../formats/w3d/w3dChunks';
import { writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { readMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import type { W3dMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import type { W3dMaterialGeometry, W3dSurface } from '../../formats/w3d/w3dMaterialTypes';
import { resolveTriangleDraws } from '../../formats/w3d/resolveMaterialDraws';
import type { W3dUvMapper } from '../../formats/w3d/w3dUvMapper';
import { skinVertices, toBoneMatrix } from '../../formats/w3d/w3dSkin';
import { parseW3d } from '../../formats/w3d/w3dTools';
import type { W3dHlod, W3dMesh } from '../../formats/w3d/w3dTools';
import { l10n } from '../../core/l10n';

export interface W3dSourceFile {
  file: string;
  chunks: W3dChunkNode[];
}

export interface ExchangePivot {
  name: string;
  parent: number;
  local: RigidTransform;
}

export interface ExchangeMaterial {
  key: string;
  texture?: string;
  alphaTest: boolean;
  blended: boolean;
  passes: ExchangePass[];
}

export interface ExchangePass {
  index: number;
  surface: W3dSurface;
  texture?: string;
  detailTexture?: string;
  normalMap?: string;
  uvSet?: number;
  detailUvSet?: number;
  vertexMaterials: number[];
  mappers?: [W3dUvMapper, W3dUvMapper];
}

export interface ExchangeMesh {
  name: string;
  meshName: string;
  bone?: number;
  isSkin: boolean;
  twoSided: boolean;
  positions: Float64Array;
  normals?: Float64Array;
  texcoords: Float64Array[];
  texcoordSources: string[][];
  colors?: Uint8Array;
  joints?: Uint16Array;
  weights?: Float64Array;
  indices: Uint32Array;
  triangleMaterials: Uint32Array;
  materials: ExchangeMaterial[];
}

export type ExchangeCodec = 'uncompressed' | 'timeCoded' | 'adaptiveDelta';

export interface ExchangeClip {
  name: string;
  file: string;
  hierarchyName: string;
  frameRate: number;
  frameCount: number;
  codec: ExchangeCodec;
  locals: Map<number, RigidTransform[]>;
  hasVisibility: boolean;
  animation: W3dAnimation;
}

export interface ExchangeModel {
  hierarchyName?: string;
  pivots: ExchangePivot[];
  meshes: ExchangeMesh[];
  clips: ExchangeClip[];
  notes: string[];
}

const MESH_FLAG_TWO_SIDED = 0x00002000;

const readHeaderAttributes = (chunk: W3dChunkNode): number => {
  if (!chunk.isContainer) {
    return 0;
  }
  const header = chunk.children.find((child) => child.id === W3D_CHUNK.MESH_HEADER3);

  return header && !header.isContainer && header.payload.length >= 8
    ? new DataView(header.payload.buffer, header.payload.byteOffset, header.payload.byteLength).getUint32(4, true)
    : 0;
};

const pickId = (ids: readonly number[], triangle: number): number | undefined => (ids.length > 1 ? ids[triangle] : ids[0]);

const describeId = (id: number | undefined) => (id === undefined ? '-' : String(id));

const resolvePasses = (
  materials: W3dMeshMaterials,
  geometry: W3dMaterialGeometry,
  triangle: number,
  findUvSet: (source: string) => number | undefined,
): ExchangePass[] =>
  materials.passes.length
    ? resolveTriangleDraws(materials, geometry, triangle).map((draw) => {
        const pass = materials.passes[draw.pass];
        const base = pass.stages[0]?.uvs?.length ? `${draw.pass}.0` : `${draw.pass}.fx`;
        const uvSet = findUvSet(base);

        return {
          index: draw.pass,
          surface: draw.surface,
          texture: draw.texture?.name,
          detailTexture: draw.detailTexture?.name,
          normalMap: draw.normalMap,
          vertexMaterials: draw.vertexMaterial === undefined ? [] : [draw.vertexMaterial],
          mappers: draw.surface.mappers,
          uvSet,
          detailUvSet: pass.stages[1]?.uvs?.length ? findUvSet(`${draw.pass}.1`) : uvSet,
        };
      })
    : [];

const groupMaterials = (materials: W3dMeshMaterials, geometry: W3dMaterialGeometry, findUvSet: (source: string) => number | undefined) => {
  const triangleCount = geometry.indices.length / 3;
  const keys = new Map<string, number>();
  const groups: ExchangeMaterial[] = [];
  const triangleMaterials = new Uint32Array(triangleCount);

  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const key = materials.passes
      .map(
        (pass, index) =>
          `p${index}:s${describeId(pickId(pass.shaderIds, triangle))} f${describeId(pickId(pass.fxMaterialIds, triangle))} t${pass.stages
            .map((stage) => describeId(pickId(stage.textureIds, triangle)))
            .join('.')}`,
      )
      .join(' ');
    let group = keys.get(key);

    if (group === undefined) {
      const pass = materials.passes[0];
      const textureId = pass?.stages[0] ? pickId(pass.stages[0].textureIds, triangle) : undefined;
      const fx = pass ? materials.fxMaterials[pickId(pass.fxMaterialIds, triangle) ?? -1] : undefined;
      const fxTexture = fx ? [...fx.properties].find(([name, value]) => /texture/i.test(name) && typeof value === 'string')?.[1] : undefined;
      const shader = pass ? materials.shaders[pickId(pass.shaderIds, triangle) ?? -1] : undefined;

      group = groups.length;
      keys.set(key, group);
      groups.push({
        key,
        texture: materials.textures[textureId ?? -1]?.name ?? (typeof fxTexture === 'string' ? fxTexture : undefined),
        alphaTest: !!shader?.alphaTest,
        blended: !!shader && shader.destBlend !== 0,
        passes: resolvePasses(materials, geometry, triangle, findUvSet),
      });
    }
    triangleMaterials[triangle] = group;
    groups[group].passes.forEach((exchangePass) => {
      const ids = materials.passes[exchangePass.index]?.vertexMaterialIds ?? [];
      const id = ids.length > 1 ? ids[geometry.indices[triangle * 3]] : ids[0];

      if (id !== undefined && id < materials.vertexMaterials.length && !exchangePass.vertexMaterials.includes(id)) {
        exchangePass.vertexMaterials.push(id);
      }
    });
  }
  if (!groups.length) {
    groups.push({ key: '', alphaTest: false, blended: false, passes: [] });
  }
  return { groups, triangleMaterials };
};

const collectTexcoords = (materials: W3dMeshMaterials, vertexCount: number) => {
  const sets: Float32Array[] = [];
  const sources: string[][] = [];
  const add = (uvs: Float32Array | undefined, source: string) => {
    if (!uvs || uvs.length !== vertexCount * 2) {
      return;
    }
    const same = sets.findIndex((set) => set.every((value, at) => value === uvs[at]));

    if (same >= 0) {
      sources[same].push(source);
    } else {
      sets.push(uvs);
      sources.push([source]);
    }
  };

  materials.passes.forEach((pass, index) => {
    add(pass.uvs, `${index}.fx`);
    pass.stages.forEach((stage, stageIndex) => add(stage.uvs, `${index}.${stageIndex}`));
  });
  return { texcoords: sets.map((set) => Float64Array.from(set)), sources };
};

const listMeshBones = (hlod: W3dHlod | undefined): Map<string, number> => {
  const bones = new Map<string, number>();

  for (const lod of [...(hlod?.lods ?? [])].reverse()) {
    for (const subObject of lod.subObjects) {
      const name = subObject.name.toUpperCase();

      if (!bones.has(name)) {
        bones.set(name, subObject.bone);
      }
    }
  }
  return bones;
};

export const computeWorldPose = (pivots: readonly ExchangePivot[]): RigidTransform[] => {
  const world: RigidTransform[] = [];

  pivots.forEach((pivot, index) => {
    world.push(pivot.parent >= 0 && pivot.parent < index ? composeTransforms(world[pivot.parent], pivot.local) : pivot.local);
  });
  return world;
};

const readMesh = (chunk: W3dChunkNode, mesh: W3dMesh, pivots: readonly ExchangePivot[], bone: number | undefined): ExchangeMesh => {
  const payload = chunk.isContainer ? writeW3dChunkTree(chunk.children) : new Uint8Array(0);
  const materials = readMeshMaterials(readChunks(payload));
  const vertexCount = mesh.positions.length / 3;
  const { texcoords, sources } = collectTexcoords(materials, vertexCount);
  const twoSided = (readHeaderAttributes(chunk) & MESH_FLAG_TWO_SIDED) !== 0;
  const indices = Uint32Array.from(mesh.indices);
  const findUvSet = (source: string) => {
    const found = sources.findIndex((each) => each.includes(source));

    return found >= 0 ? found : undefined;
  };
  const { groups, triangleMaterials } = groupMaterials(materials, { indices, vertexCount, twoSided, sortLevel: 0 }, findUvSet);
  const colors = materials.passes.find((pass) => pass.colors?.length === vertexCount * 4)?.colors;
  const name = mesh.container ? `${mesh.container}.${mesh.name}` : mesh.name;
  const common = {
    name,
    meshName: mesh.name,
    twoSided,
    texcoords,
    texcoordSources: sources,
    colors: colors && Uint8Array.from(colors),
    indices,
    triangleMaterials,
    materials: groups,
  };

  if (!mesh.isSkin || !mesh.bones || !mesh.weights || !pivots.length) {
    return {
      ...common,
      bone,
      isSkin: false,
      positions: Float64Array.from(mesh.positions),
      normals: mesh.normals && Float64Array.from(mesh.normals),
    };
  }
  const world = computeWorldPose(pivots);
  const hasSecond = !!mesh.secondPositions;
  const joints = new Uint16Array(vertexCount * 2);
  const weights = new Float64Array(vertexCount * 2);
  const rawWeights = new Float32Array(vertexCount * 2);

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const first = Math.min(mesh.bones[vertex * 2], pivots.length - 1);
    const second = Math.min(mesh.bones[vertex * 2 + 1], pivots.length - 1);
    const a = hasSecond ? mesh.weights[vertex * 2] / 100 : 1;
    const b = hasSecond ? mesh.weights[vertex * 2 + 1] / 100 : 0;
    const total = a + b;

    rawWeights[vertex * 2] = a;
    rawWeights[vertex * 2 + 1] = b;
    joints[vertex * 2] = first;
    joints[vertex * 2 + 1] = b > 0 ? second : 0;
    weights[vertex * 2] = total > 0 ? a / total : 1;
    weights[vertex * 2 + 1] = total > 0 ? b / total : 0;
  }
  const positions = new Float32Array(vertexCount * 3);
  const normals = mesh.normals ? new Float32Array(vertexCount * 3) : undefined;

  skinVertices(
    {
      positions: mesh.positions,
      normals: mesh.normals,
      bones: mesh.bones,
      weights: rawWeights,
      secondPositions: mesh.secondPositions,
      secondNormals: mesh.secondNormals,
    },
    world.map((pose) => toBoneMatrix(pose.t, pose.q)),
    positions,
    normals,
  );
  return {
    ...common,
    isSkin: true,
    positions: Float64Array.from(positions),
    normals: normals && Float64Array.from(normals),
    joints,
    weights,
  };
};

const readCodec = (chunk: W3dChunkNode): ExchangeCodec => {
  if (chunk.id === W3D_CHUNK.ANIMATION) {
    return 'uncompressed';
  }
  const header = chunk.isContainer ? chunk.children.find((child) => child.id === W3D_CHUNK.COMPRESSED_ANIMATION_HEADER) : undefined;
  const flavor =
    header && !header.isContainer && header.payload.length >= 44
      ? new DataView(header.payload.buffer, header.payload.byteOffset, header.payload.byteLength).getUint16(42, true)
      : 0;

  return flavor === 0 ? 'timeCoded' : 'adaptiveDelta';
};

export const sampleClipLocals = (animation: W3dAnimation, pivots: readonly ExchangePivot[]): Map<number, RigidTransform[]> => {
  const locals = new Map<number, RigidTransform[]>();
  const animated = new Set(
    animation.channels
      .filter((channel) => channel.pivot > 0 && channel.pivot < pivots.length && ['x', 'y', 'z', 'rotation'].includes(channel.kind))
      .map((channel) => channel.pivot),
  );

  for (const pivot of animated) {
    const channels = animation.channels.filter((channel) => channel.pivot === pivot);
    const frames: RigidTransform[] = [];

    for (let frame = 0; frame < animation.frameCount; frame++) {
      const t: Vector3 = [0, 0, 0];
      let q: Quaternion = [0, 0, 0, 1];

      for (const channel of channels) {
        const value = sampleChannel(channel, frame, animation);

        if (!value) {
          continue;
        }
        if (channel.kind === 'x') {
          t[0] = value[0];
        } else if (channel.kind === 'y') {
          t[1] = value[0];
        } else if (channel.kind === 'z') {
          t[2] = value[0];
        } else if (channel.kind === 'rotation') {
          q = normalizeQuaternion(value as Quaternion);
        }
      }
      frames.push(composeTransforms(pivots[pivot].local, { t, q }));
    }
    locals.set(pivot, frames);
  }
  return locals;
};

const readClips = (source: W3dSourceFile, pivots: readonly ExchangePivot[]): ExchangeClip[] =>
  source.chunks
    .filter((chunk) => chunk.id === W3D_CHUNK.ANIMATION || chunk.id === W3D_CHUNK.COMPRESSED_ANIMATION)
    .flatMap((chunk) => {
      const [animation] = parseW3dAnimations(writeW3dChunkTree([chunk]));

      return animation
        ? [
            {
              name: animation.name,
              file: source.file,
              hierarchyName: animation.hierarchyName,
              frameRate: animation.frameRate,
              frameCount: animation.frameCount,
              codec: readCodec(chunk),
              locals: sampleClipLocals(animation, pivots),
              hasVisibility: animation.channels.some((channel) => channel.kind === 'visibility' || channel.kind === 'opacity'),
              animation,
            },
          ]
        : [];
    });

export const readW3dExchange = (model: W3dSourceFile, skeleton: W3dSourceFile | undefined, clipFiles: readonly W3dSourceFile[]): ExchangeModel => {
  const parsed = parseW3d(writeW3dChunkTree(model.chunks));
  const hierarchy = parsed.hierarchy ?? (skeleton ? parseW3d(writeW3dChunkTree(skeleton.chunks)).hierarchy : undefined);
  const pivots: ExchangePivot[] = (hierarchy?.pivots ?? []).map((pivot) => ({
    name: pivot.name,
    parent: pivot.parent,
    local: { t: [...pivot.translation], q: normalizeQuaternion([...pivot.rotation]) },
  }));
  const bones = listMeshBones(parsed.hlod);
  const meshChunks = model.chunks.filter((chunk) => chunk.id === W3D_CHUNK.MESH);
  const notes: string[] = [];
  const meshes = meshChunks.flatMap((chunk) => {
    const [mesh] = parseW3d(writeW3dChunkTree([chunk])).meshes;

    if (!mesh) {
      notes.push(l10n.t('A mesh too short to read stays as it is in the original file.'));
      return [];
    }
    const name = (mesh.container ? `${mesh.container}.${mesh.name}` : mesh.name).toUpperCase();
    const bone = bones.get(name);

    return [readMesh(chunk, mesh, pivots, bone !== undefined && bone < pivots.length ? bone : undefined)];
  });

  if (parsed.boxes.length) {
    notes.push(l10n.t('{0} collision box(es) stay as they are in the original file.', parsed.boxes.length));
  }
  const clips = [model, ...clipFiles].flatMap((source) => readClips(source, pivots));

  if (clips.some((clip) => clip.hasVisibility)) {
    notes.push(l10n.t('Visibility and opacity channels are kept from the original clips; other programs do not carry them.'));
  }
  return { hierarchyName: hierarchy?.name, pivots, meshes, clips, notes };
};
