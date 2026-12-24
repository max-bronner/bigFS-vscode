import {
  composeTransforms,
  conjugate,
  getDistance,
  getRotationAngle,
  IDENTITY_TRANSFORM,
  invertTransform,
  multiplyQuaternions,
  rotateVector,
  transformPoint,
} from '../../core/rigidTransform';
import type { Quaternion, RigidTransform, Vector3 } from '../../core/rigidTransform';
import { isSameBytes } from '../../core/isSameBytes';
import type { GltfFile } from '../../formats/gltf/gltfDocument';
import { readGltf } from '../../formats/gltf/readGltf';
import { createW3dMesh, rebuildW3dMesh } from '../../formats/w3d/rebuildW3dMesh';
import type { W3dMeshGeometry, W3dMeshPass } from '../../formats/w3d/rebuildW3dMesh';
import { rebuildW3dHlod } from '../../formats/w3d/rebuildW3dHlod';
import type { SampledChannel, W3dAnimation } from '../../formats/w3d/w3dAnimation';
import { MAX_NAME, writeW3dAnimation } from '../../formats/w3d/w3dAnimationEdit';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { readW3dNameFields, readW3dObjectName } from '../../formats/w3d/w3dChunkNames';
import { readChunks } from '../../formats/w3d/w3dChunks';
import { readW3dChunkTree, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { readMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import type { W3dMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import { MAX_PIVOT_NAME, writeW3dHierarchy } from '../../formats/w3d/writeW3dHierarchy';
import { setW3dUvMapper } from '../../formats/w3d/writeUvMapper';
import { compareExchangeMesh, isWhiteColor } from './compareExchangeMesh';
import { addMaterialSettingsEdits, addMeshSettingsEdits, describeMeshSettings, describePassSettings, readMaterialKey } from './exchangeW3dSettings';
import type { PassTables, SettingsEdit } from './exchangeW3dSettings';
import { editW3dMeshTables } from '../../formats/w3d/editW3dMeshTables';
import { readW3dMeshTables } from '../../formats/w3d/readW3dMeshTables';
import { findNearestVertices } from './findNearestVertices';
import type { PlacedMesh } from './compareExchangeMesh';
import { readGltfExchange } from './readGltfExchange';
import type { AnimationReads, GltfExchange, GltfExchangeAnimation, GltfExchangeMesh } from './readGltfExchange';
import { packPoses, readFramePoses, readPose } from './poseFrames';
import type { PoseFrames } from './poseFrames';
import type { ExchangeMesh, ExchangeModel, W3dSourceFile } from './readW3dExchange';
import { w3dToGltf } from './w3dToGltf';
import type { ImageNamer, ModelSidecar, W3dGltfExport } from './w3dToGltf';
import { l10n } from '../../core/l10n';

export interface W3dOriginalSet {
  model: W3dSourceFile;
  skeleton?: W3dSourceFile;
  clips: W3dSourceFile[];
}

export interface W3dReturnedFile {
  file: string;
  bytes: Uint8Array;
  isChanged: boolean;
  isNew: boolean;
}

export interface AnimationReturn {
  skeleton: string;
  chunk?: W3dChunkNode;
  newFile?: W3dReturnedFile;
  findings: string[];
}

export type GltfReturnResult =
  | { files: W3dReturnedFile[]; findings: string[]; sidecar: ModelSidecar; animations: Map<string, AnimationReturn> }
  | { error: string; needsFullExport?: boolean };

const POSITION_TOLERANCE = 1e-3;
const KEY_DRIFT = 5e-4;
const KEY_TOLERANCE = 5e-3;
const ANGLE_TOLERANCE = 2e-3;
const IDENTITY_POSITION = 1e-3;
const IDENTITY_ANGLE = 1e-3;
const MIN_KEPT_WEIGHT = 1e-2;
const LONGEST_CLIP_FACTOR = 4;
const MIN_CLIP_SECONDS = 60;

const isIdentity = ({ t, q }: RigidTransform) =>
  Math.hypot(...t) <= IDENTITY_POSITION && getRotationAngle(q, [0, 0, 0, 1]) <= IDENTITY_ANGLE;

const placeVectors = (transform: RigidTransform, values: ArrayLike<number>, isNormal: boolean) => {
  const out = new Float64Array(values.length);

  for (let at = 0; at + 2 < values.length; at += 3) {
    const v: Vector3 = [values[at], values[at + 1], values[at + 2]];
    const moved = isNormal ? rotateVector(transform.q, v) : transformPoint(transform, v);

    out.set(moved, at);
  }
  return out;
};

interface Placed {
  mesh: GltfExchangeMesh;
  placed: PlacedMesh;
  bone?: number;
  newJoints?: Uint32Array;
}

const applySettingsEdit = (mesh: W3dChunkNode, edit: SettingsEdit): W3dChunkNode => {
  const [container, meshName] = readW3dNameFields(mesh).map((field) => field.name);
  let current = editW3dMeshTables(mesh, edit.tables);

  for (const mapperEdit of edit.mappers) {
    for (const vertexMaterial of mapperEdit.vertexMaterials) {
      const next = setW3dUvMapper(
        [current],
        { container, mesh: meshName, material: vertexMaterial, stage: mapperEdit.stage },
        (stored) =>
          stored.type === mapperEdit.mapper.type && mapperEdit.changed.length
            ? { ...stored, ...Object.fromEntries(mapperEdit.changed.map((field) => [field, mapperEdit.mapper[field]])) }
            : mapperEdit.mapper,
        { isMinimal: true },
      )?.[0];

      if (next) {
        current = next;
      }
    }
  }
  return current;
};

const applyNewMeshSettings = (mesh: W3dChunkNode, returned: GltfExchangeMesh): { mesh: W3dChunkNode; changes: string[] } => {
  const stored = readW3dMeshTables(mesh);
  const edit: SettingsEdit = { tables: {}, mappers: [], changes: [] };
  const settings = returned.materials.find((material) => material.settings)?.settings;

  if (returned.settings) {
    addMeshSettingsEdits(edit, describeMeshSettings(stored), returned.settings, stored);
  }
  if (settings) {
    const tables: PassTables = { vertexMaterials: [0], shader: 0, textures: stored.textures.length ? [0] : [] };

    addMaterialSettingsEdits(edit, [describePassSettings(stored, tables)], [tables], settings.slice(0, 1), stored);
  }
  return { mesh: edit.mappers.length || Object.keys(edit.tables).length ? applySettingsEdit(mesh, edit) : mesh, changes: edit.changes };
};

const computeNormals = (positions: ArrayLike<number>, indices: ArrayLike<number>) => {
  const normals = new Float64Array(positions.length);

  for (let triangle = 0; triangle < indices.length / 3; triangle++) {
    const [a, b, c] = [indices[triangle * 3], indices[triangle * 3 + 1], indices[triangle * 3 + 2]];
    const u = [0, 1, 2].map((axis) => positions[b * 3 + axis] - positions[a * 3 + axis]);
    const v = [0, 1, 2].map((axis) => positions[c * 3 + axis] - positions[a * 3 + axis]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];

    for (const vertex of [a, b, c]) {
      n.forEach((value, axis) => (normals[vertex * 3 + axis] += value));
    }
  }
  for (let at = 0; at < normals.length; at += 3) {
    const length = Math.hypot(normals[at], normals[at + 1], normals[at + 2]) || 1;

    normals[at] /= length;
    normals[at + 1] /= length;
    normals[at + 2] /= length;
  }
  return normals;
};

const readSurfaceType = (chunk: W3dChunkNode): number => {
  const triangles = chunk.isContainer ? chunk.children.find((child) => child.id === W3D_CHUNK.TRIANGLES) : undefined;

  if (!triangles || triangles.isContainer) {
    return 0;
  }
  const view = new DataView(triangles.payload.buffer, triangles.payload.byteOffset, triangles.payload.byteLength);
  const counts = new Map<number, number>();

  for (let at = 12; at + 4 <= triangles.payload.length; at += 32) {
    const value = view.getUint32(at, true);

    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
};

const writeIdList = (original: readonly number[], perElement: (number | undefined)[]): number[] => {
  const first = perElement[0] ?? original[0] ?? 0;
  const isUniform = perElement.every((id) => (id ?? first) === first);

  if (!original.length && perElement.every((id) => id === undefined)) {
    return [];
  }
  return isUniform && original.length <= 1 ? [first] : perElement.map((id) => id ?? first);
};

const resize = (values: Float32Array, width: number, frames: number) => {
  const out = new Float32Array(frames * width);
  const have = values.length / width;

  for (let frame = 0; frame < frames; frame++) {
    const from = Math.min(frame, have - 1);

    out.set(values.subarray(from * width, from * width + width), frame * width);
  }
  return out;
};

const resizePresent = (present: Uint8Array, frames: number) => {
  const out = new Uint8Array(frames);

  for (let frame = 0; frame < frames; frame++) {
    out[frame] = present[Math.min(frame, present.length - 1)] ?? 0;
  }
  return out;
};

const toFloat32 = (values: ArrayLike<number>) => Float32Array.from(values as ArrayLike<number>);

export interface GltfReturnBase {
  made: W3dGltfExport;
  expected: GltfExchange;
  expectedClips: Map<string, PoseFrames>;
}

const getBindDeltas = (worlds: readonly RigidTransform[], parents: readonly number[], binds: readonly RigidTransform[]) =>
  worlds.map((world, index) => {
    const local = parents[index] >= 0 ? composeTransforms(invertTransform(worlds[parents[index]]), world) : world;

    return composeTransforms(invertTransform(binds[index]), local);
  });

export interface GltfReturnOptions {
  takenFiles?: ReadonlySet<string>;
  readBuffer?: (uri: string) => Uint8Array | undefined;
  base?: GltfReturnBase;
  unchangedAnimations?: ReadonlyMap<string, AnimationReturn | undefined>;
  memory?: ReturnMemory;
  nameTexture?: (image: string) => string | undefined;
}

export interface ReturnMemory {
  reads: AnimationReads;
  made: WeakMap<GltfExchangeAnimation, { clip: string; made: AnimationReturn }>;
}

export const createReturnMemory = (): ReturnMemory => ({ reads: new Map(), made: new WeakMap() });

export const prepareGltfReturn = (
  originals: W3dOriginalSet,
  nameImage: ImageNamer = () => undefined,
  exported?: W3dGltfExport,
): GltfReturnBase | { error: string } => {
  let made: W3dGltfExport;

  try {
    made = exported ?? w3dToGltf(originals.model, originals.skeleton, originals.clips, nameImage);
  } catch (error) {
    return { error: l10n.t('The original model cannot be read: {0}', error instanceof Error ? error.message : String(error)) };
  }
  try {
    const expected = readGltfExchange(readGltf(made.glb) as GltfFile, made.sidecar.timeBase);
    const parents = made.model.pivots.map((pivot) => pivot.parent);
    const binds = made.model.pivots.map((pivot) => pivot.local);
    const expectedClips = new Map(
      expected.animations.map((animation) => [
        animation.name,
        packPoses(animation.frameCount, expected.pivots.length, (frame) => getBindDeltas(readFramePoses(animation.worlds, frame), parents, binds)),
      ]),
    );

    return { made, expected, expectedClips };
  } catch (error) {
    return { error: l10n.t('The glTF file cannot be read: {0}', error instanceof Error ? error.message : String(error)) };
  }
};

export const gltfToW3d = (
  originals: W3dOriginalSet,
  returned: Uint8Array,
  nameImage: ImageNamer = () => undefined,
  options: GltfReturnOptions = {},
): GltfReturnResult => {
  const base = options.base ?? prepareGltfReturn(originals, nameImage);

  if ('error' in base) {
    return base;
  }
  const { made, expected, expectedClips } = base;
  const { sidecar, model: original } = made;
  const read = readGltf(returned, options.readBuffer);

  if ('error' in read) {
    return { error: read.error };
  }
  let back: GltfExchange;

  const longest = Math.max(0, ...sidecar.clips.map((clip) => (clip.frameCount * sidecar.timeBase) / clip.frameRate));
  const maxFrames = Math.ceil(Math.max(longest * LONGEST_CLIP_FACTOR, MIN_CLIP_SECONDS * sidecar.timeBase)) + 1;

  try {
    back = readGltfExchange(read, sidecar.timeBase, { maxFrames }, options.memory?.reads);
  } catch (error) {
    return { error: l10n.t('The glTF file cannot be read: {0}', error instanceof Error ? error.message : String(error)) };
  }
  try {
    return convert(originals, original, sidecar, expected, expectedClips, back, options);
  } catch (error) {
    return { error: l10n.t('The glTF file cannot be converted: {0}', error instanceof Error ? error.message : String(error)) };
  }
};

const convert = (
  originals: W3dOriginalSet,
  original: ExchangeModel,
  sidecar: ModelSidecar,
  expected: GltfExchange,
  expectedClips: ReadonlyMap<string, PoseFrames>,
  back: GltfExchange,
  options: GltfReturnOptions,
): GltfReturnResult => {
  const findings: string[] = [...back.notes];
  const originalCount = original.pivots.length;
  const expectedWorld = expected.pivots.map((pivot) => pivot.world);

  const sourceOf: (number | undefined)[] = back.pivots.map(() => undefined);
  const taken = new Set<number>();

  back.pivots.forEach((pivot, index) => {
    if (pivot.source !== undefined && pivot.source < originalCount && !taken.has(pivot.source)) {
      sourceOf[index] = pivot.source;
      taken.add(pivot.source);
    }
  });
  back.pivots.forEach((pivot, index) => {
    if (sourceOf[index] === undefined) {
      const match = original.pivots.findIndex((each, at) => !taken.has(at) && each.name.toLowerCase() === pivot.name.toLowerCase());

      if (match >= 0) {
        sourceOf[index] = match;
        taken.add(match);
      }
    }
  });
  const turns: Quaternion[] = back.pivots.map((pivot, index) => {
    const source = sourceOf[index];

    return source === undefined ? [0, 0, 0, 1] : multiplyQuaternions(conjugate(expectedWorld[source].q), pivot.world.q);
  });
  const correct = (transform: RigidTransform, returnedPivot: number): RigidTransform => ({
    t: transform.t,
    q: multiplyQuaternions(transform.q, conjugate(turns[returnedPivot])),
  });
  const preferred = back.pivots
    .map((_pivot, index) => index)
    .sort((a, b) => (sourceOf[a] ?? originalCount + a) - (sourceOf[b] ?? originalCount + b));
  const order: number[] = [];
  const placedPivots = new Set<number>();
  const visit = (index: number, depth: number) => {
    if (placedPivots.has(index) || depth > back.pivots.length) {
      return;
    }
    const parent = back.pivots[index].parent;

    if (parent >= 0) {
      visit(parent, depth + 1);
    }
    placedPivots.add(index);
    order.push(index);
  };

  preferred.forEach((index) => visit(index, 0));
  const newIndexOf = new Map(order.map((returnedIndex, newIndex) => [returnedIndex, newIndex]));
  const restWorld = order.map((index) => correct(back.pivots[index].world, index));
  const newParents = order.map((index) => (back.pivots[index].parent >= 0 ? newIndexOf.get(back.pivots[index].parent)! : -1));
  const remap = new Map<number, number>();

  order.forEach((returnedIndex, newIndex) => {
    const source = sourceOf[returnedIndex];

    if (source !== undefined) {
      remap.set(source, newIndex);
    }
  });
  const isRemapIdentity = original.pivots.every((_pivot, index) => remap.get(index) === index);
  const pivotNames = order.map((index) => back.pivots[index].name);
  const isPivotSame = (newIndex: number) => {
    const source = sourceOf[order[newIndex]];
    const parent = newParents[newIndex];
    const originalParent = source === undefined ? -2 : original.pivots[source].parent;

    return (
      source !== undefined &&
      (parent === -1 ? originalParent < 0 : sourceOf[order[parent]] === originalParent) &&
      getDistance(restWorld[newIndex].t, expectedWorld[source].t) <= POSITION_TOLERANCE
    );
  };
  const bindLocals: RigidTransform[] = order.map((returnedIndex, newIndex) => {
    const source = sourceOf[returnedIndex];

    if (isPivotSame(newIndex)) {
      return original.pivots[source!].local;
    }
    const parent = newParents[newIndex];

    return parent >= 0 ? composeTransforms(invertTransform(restWorld[parent]), restWorld[newIndex]) : restWorld[newIndex];
  });
  const bindWorlds: RigidTransform[] = [];

  bindLocals.forEach((local, index) => {
    bindWorlds.push(newParents[index] >= 0 ? composeTransforms(bindWorlds[newParents[index]], local) : local);
  });
  const isHierarchyChanged =
    order.length !== originalCount ||
    !isRemapIdentity ||
    order.some((returnedIndex, newIndex) => !isPivotSame(newIndex) || pivotNames[newIndex] !== original.pivots[sourceOf[returnedIndex]!].name);

  if (isHierarchyChanged) {
    original.pivots.forEach((pivot, index) => {
      if (!remap.has(index)) {
        findings.push(l10n.t('Bone {0} was removed.', pivot.name));
      }
    });
    order.forEach((returnedIndex, newIndex) => {
      const source = sourceOf[returnedIndex];
      const name = pivotNames[newIndex];

      if (source === undefined) {
        findings.push(l10n.t('Bone {0} was added.', name));
      } else if (name !== original.pivots[source].name) {
        findings.push(l10n.t('Bone {0} was renamed to {1}.', original.pivots[source].name, name));
      }
      if (source !== undefined && !isPivotSame(newIndex)) {
        findings.push(l10n.t('Bone {0} moved or changed its parent.', name));
      }
      if (name.length > MAX_PIVOT_NAME) {
        findings.push(l10n.t('Bone {0} is longer than {1} characters and is cut to {2}.', name, MAX_PIVOT_NAME, name.slice(0, MAX_PIVOT_NAME)));
      }
    });
  }

  const keyOf = (returnedPivot: number) => sourceOf[returnedPivot] ?? 100_000 + returnedPivot;
  const sidecarMaterials = new Map(sidecar.meshes.map((mesh) => [mesh.w3d.toUpperCase(), mesh.materials]));
  const placeMesh = (mesh: GltfExchangeMesh, exchange: GltfExchange, isExpected: boolean): Placed => {
    const materialKeys = sidecarMaterials.get(mesh.name.toUpperCase()) ?? {};
    const triangleKeys = Array.from(mesh.triangleMaterials, (index) => {
      const material = mesh.materials[index];

      return material?.key ?? materialKeys[material?.name ?? ''] ?? `new:${material?.name ?? ''}`;
    });
    let transform: RigidTransform;
    let bone: number | undefined;

    if (mesh.isSkin) {
      transform = mesh.bindToModel;
    } else if (mesh.bone === undefined) {
      transform = mesh.toBone;
    } else {
      bone = isExpected ? mesh.bone : newIndexOf.get(mesh.bone);
      transform = isExpected ? mesh.toBone : composeTransforms({ t: [0, 0, 0], q: turns[mesh.bone] }, mesh.toBone);
    }
    const asWritten = isIdentity(transform);
    const positions = asWritten ? mesh.positions : placeVectors(transform, mesh.positions, false);
    const normals = !mesh.normals || asWritten ? mesh.normals : placeVectors(transform, mesh.normals, true);
    const joints = mesh.joints?.map((joint) => (isExpected ? exchange.pivots[joint].source ?? joint : keyOf(joint)));

    return {
      mesh,
      bone,
      placed: { positions, normals, texcoords: mesh.texcoords, colors: mesh.colors, joints, weights: mesh.weights, indices: mesh.indices, triangleKeys },
      newJoints: !isExpected && mesh.joints ? mesh.joints.map((joint) => newIndexOf.get(joint) ?? 0) : undefined,
    };
  };
  const expectedMeshes = expected.meshes.map((mesh) => placeMesh(mesh, expected, true));
  const backMeshes = back.meshes.map((mesh) => placeMesh(mesh, back, false));
  const matched = new Map<number, Placed>();
  const added: Placed[] = [];

  backMeshes.forEach((placed) => {
    const index = original.meshes.findIndex((mesh, at) => !matched.has(at) && mesh.name.toUpperCase() === placed.mesh.name.toUpperCase());

    if (index >= 0) {
      matched.set(index, placed);
    } else {
      added.push(placed);
    }
  });
  const meshChunks = originals.model.chunks.filter((chunk) => chunk.id === W3D_CHUNK.MESH);
  const chunkOf = new Map<string, W3dChunkNode>();

  for (const chunk of meshChunks) {
    const name = readW3dObjectName(chunk)?.toUpperCase();

    if (name && !chunkOf.has(name)) {
      chunkOf.set(name, chunk);
    }
  }
  const replaced = new Map<W3dChunkNode, W3dChunkNode | undefined>();
  const moved = new Map<string, number>();
  const buildGeometry = (placed: Placed, originalMesh: ExchangeMesh | undefined, chunk: W3dChunkNode | undefined): W3dMeshGeometry => {
    const { mesh } = placed;
    const vertexCount = placed.placed.positions.length / 3;
    const positions = placed.placed.positions;
    const normals = placed.placed.normals ?? computeNormals(positions, mesh.indices);
    const search = originalMesh ? findNearestVertices(positions, originalMesh.positions) : { found: new Uint32Array(vertexCount), unsearched: 0 };
    const nearest = search.found;

    if (search.unsearched) {
      findings.push(
        l10n.t('Mesh {0}: {1} vertices are too many to match with the original\'s, so their material and colours of other passes are taken from a vertex that may not be the nearest.', originalMesh?.name ?? mesh.nodeName, search.unsearched),
      );
    }
    const firstAt = new Map<string, number>();
    const shadeIndices = new Uint32Array(vertexCount);

    for (let vertex = 0; vertex < vertexCount; vertex++) {
      const key = `${positions[vertex * 3]},${positions[vertex * 3 + 1]},${positions[vertex * 3 + 2]}`;

      shadeIndices[vertex] = firstAt.get(key) ?? vertex;
      if (!firstAt.has(key)) {
        firstAt.set(key, vertex);
      }
    }
    const geometry: W3dMeshGeometry = {
      positions: toFloat32(positions),
      normals: toFloat32(normals),
      indices: Uint32Array.from(mesh.indices),
      surfaceTypes: new Uint32Array(mesh.indices.length / 3).fill(chunk ? readSurfaceType(chunk) : 13),
      shadeIndices,
      passes: [],
    };

    if (mesh.isSkin && placed.newJoints && mesh.weights) {
      const inverse = bindWorlds.map(invertTransform);
      const stored = new Float32Array(vertexCount * 3);
      const storedNormals = new Float32Array(vertexCount * 3);
      const second = new Float32Array(vertexCount * 3);
      const secondNormals = new Float32Array(vertexCount * 3);
      const influences = new Uint16Array(vertexCount * 4);
      const hadSecond = chunk?.isContainer && chunk.children.some((child) => child.id === W3D_CHUNK.VERTICES_2);
      let isTwoBone = false;
      let manyBones = 0;

      for (let vertex = 0; vertex < vertexCount; vertex++) {
        const totals = new Map<number, number>();

        for (let slot = 0; slot < 4; slot++) {
          const weight = mesh.weights[vertex * 4 + slot];

          if (weight > 0) {
            const joint = placed.newJoints[vertex * 4 + slot];

            totals.set(joint, (totals.get(joint) ?? 0) + weight);
          }
        }
        const [first, next, ...rest] = [...totals].sort((a, b) => b[1] - a[1]);

        manyBones += rest.some(([, weight]) => weight >= MIN_KEPT_WEIGHT) ? 1 : 0;
        const boneA = first?.[0] ?? 0;
        const weightA = first?.[1] ?? 1;
        const weightB = next?.[1] ?? 0;
        const percentA = Math.round((100 * weightA) / (weightA + weightB));
        const boneB = percentA < 100 && next ? next[0] : 0;
        const p: Vector3 = [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]];
        const n: Vector3 = [normals[vertex * 3], normals[vertex * 3 + 1], normals[vertex * 3 + 2]];

        isTwoBone ||= percentA < 100;
        stored.set(transformPoint(inverse[boneA] ?? IDENTITY_TRANSFORM, p), vertex * 3);
        storedNormals.set(rotateVector((inverse[boneA] ?? IDENTITY_TRANSFORM).q, n), vertex * 3);
        second.set(transformPoint(inverse[boneB] ?? IDENTITY_TRANSFORM, p), vertex * 3);
        secondNormals.set(rotateVector((inverse[boneB] ?? IDENTITY_TRANSFORM).q, n), vertex * 3);
        influences.set([boneA, boneB, percentA, 100 - percentA], vertex * 4);
      }
      geometry.positions = stored;
      geometry.normals = storedNormals;
      if (hadSecond || isTwoBone) {
        geometry.secondPositions = second;
        geometry.secondNormals = secondNormals;
      } else {
        for (let vertex = 0; vertex < vertexCount; vertex++) {
          influences.set([influences[vertex * 4], 0, 100, 0], vertex * 4);
        }
      }
      geometry.influences = influences;
      if (manyBones) {
        findings.push(
          manyBones > 1
            ? l10n.t('Mesh {0}: {1} vertexes are weighted to more than two bones; W3D keeps the two that weigh most.', originalMesh?.name ?? mesh.nodeName, manyBones)
            : l10n.t('Mesh {0}: {1} vertex is weighted to more than two bones; W3D keeps the two that weigh most.', originalMesh?.name ?? mesh.nodeName, manyBones),
        );
      }
    }
    if (originalMesh && originalMesh.isSkin !== !!geometry.influences) {
      geometry.isSkin = !!geometry.influences;
    }
    const isPainted = !!mesh.colors && Array.from({ length: vertexCount }, (_value, vertex) => vertex).some((vertex) => !isWhiteColor(mesh.colors!, vertex));
    const reportUnkeptMaps = (name: string, kept: number) => {
      const extra = mesh.texcoords.length - kept;

      if (extra > 0) {
        findings.push(
          extra > 1
            ? l10n.t('Mesh {0}: UV maps {1} made in the other program are not kept: no stage of its materials draws them.', name, Array.from({ length: extra }, (_value, at) => kept + at + 1).join(', '))
            : l10n.t('Mesh {0}: UV map {1} made in the other program is not kept: no stage of its materials draws it.', name, kept + 1),
        );
      }
    };

    if (!chunk || !originalMesh) {
      const uvs = mesh.texcoords[0];

      reportUnkeptMaps(mesh.nodeName, 1);
      geometry.passes = [{ vertexMaterialIds: [0], shaderIds: [0], fxMaterialIds: [], colors: isPainted ? mesh.colors : undefined, stages: [{ textureIds: [0], texcoords: uvs && toFloat32(uvs) }] }];
      return geometry;
    }
    const materials: W3dMeshMaterials = readMeshMaterials(readChunks(chunk.isContainer ? writeW3dChunkTree(chunk.children) : new Uint8Array(0)));
    const sources = sidecar.meshes.find((each) => each.w3d.toUpperCase() === originalMesh.name.toUpperCase())?.texcoords ?? [];
    const fallbackKey = originalMesh.materials[0]?.key ?? '';
    const triangleIds = placed.placed.triangleKeys.map((key) => readMaterialKey(key.startsWith('new:') ? fallbackKey : key));
    const madeMaterials = new Set(placed.placed.triangleKeys.filter((key) => key.startsWith('new:')).map((key) => key.slice(4)));

    if (madeMaterials.size) {
      const sidecarMesh = sidecar.meshes.find((each) => each.w3d.toUpperCase() === originalMesh.name.toUpperCase());
      const fallbackName = Object.entries(sidecarMesh?.materials ?? {}).find(([, key]) => key === fallbackKey)?.[0] ?? l10n.t('the first');

      findings.push(
        l10n.t('Mesh {0}: triangles with material {1}, made in the other program, use the mesh\'s first material {2}; W3D materials are not made from glTF ones.', originalMesh.name, [...madeMaterials].join(', '), fallbackName),
      );
    }
    const hadColors = materials.passes.findIndex((pass) => pass.colors?.length === originalMesh.positions.length / 3 * 4);
    const colorPass = hadColors < 0 && isPainted ? 0 : hadColors;

    if (hadColors < 0 && isPainted && materials.passes.length) {
      findings.push(l10n.t('Mesh {0}: the vertex colours made in the other program are written into its first pass, which the game multiplies with its material.', originalMesh.name));
    }
    reportUnkeptMaps(originalMesh.name, sources.length);
    const coordinatesOf = (source: string, own: Float32Array | undefined) => {
      const set = sources.findIndex((list) => list.includes(source));

      if (set >= 0 && mesh.texcoords[set]) {
        return toFloat32(mesh.texcoords[set]);
      }
      return own && Float32Array.from({ length: vertexCount * 2 }, (_value, at) => own[nearest[at >> 1] * 2 + (at % 2)]);
    };

    geometry.passes = materials.passes.map((pass, index): W3dMeshPass => {
      const own = (values: Uint8Array | undefined) =>
        values && Uint8Array.from({ length: vertexCount * 4 }, (_value, at) => values[nearest[at >> 2] * 4 + (at % 4)]);

      return {
        vertexMaterialIds:
          pass.vertexMaterialIds.length > 1 ? Array.from(nearest, (vertex) => pass.vertexMaterialIds[vertex] ?? 0) : pass.vertexMaterialIds,
        shaderIds: writeIdList(pass.shaderIds, triangleIds.map((ids) => ids[index]?.shader)),
        fxMaterialIds: writeIdList(pass.fxMaterialIds, triangleIds.map((ids) => ids[index]?.fx)),
        colors: index === colorPass && mesh.colors ? Uint8Array.from(mesh.colors) : own(pass.colors),
        texcoords: pass.uvs ? coordinatesOf(`${index}.fx`, pass.uvs) : undefined,
        stages: pass.stages.map((stage, stageIndex) => ({
          textureIds: writeIdList(stage.textureIds, triangleIds.map((ids) => ids[index]?.textures[stageIndex])),
          texcoords: stage.uvs ? coordinatesOf(`${index}.${stageIndex}`, stage.uvs) : undefined,
        })),
      };
    });
    geometry.tangentTexcoords = geometry.passes[0]?.stages[0]?.texcoords ?? geometry.passes[0]?.texcoords;
    return geometry;
  };

  original.meshes.forEach((originalMesh, index) => {
    const chunk = chunkOf.get(originalMesh.name.toUpperCase());
    const placed = matched.get(index);

    if (!chunk) {
      return;
    }
    if (!placed) {
      replaced.set(chunk, undefined);
      findings.push(l10n.t('Mesh {0} is not in the export and was removed.', originalMesh.name));
      return;
    }
    const expectedMesh = expectedMeshes.find((each) => each.mesh.name.toUpperCase() === originalMesh.name.toUpperCase());
    const expectedBone = originalMesh.bone === undefined ? undefined : remap.get(originalMesh.bone);
    const isMoved = !placed.mesh.isSkin && placed.bone !== expectedBone;
    const comparison = expectedMesh ? compareExchangeMesh(expectedMesh.placed, placed.placed) : undefined;
    const isSame =
      !!comparison?.isSame &&
      placed.mesh.isSkin === originalMesh.isSkin &&
      !isMoved &&
      (isRemapIdentity || !originalMesh.isSkin) &&
      (!originalMesh.isSkin || !isHierarchyChanged || original.pivots.every((_pivot, at) => isPivotSame(remap.get(at) ?? -1)));

    if (placed.mesh.isSkin !== originalMesh.isSkin) {
      const bone = placed.mesh.isSkin ? 0 : (placed.bone ?? 0);

      moved.set(originalMesh.name.toUpperCase(), bone);
      findings.push(
        placed.mesh.isSkin
          ? l10n.t('Mesh {0} was rigid and is now skinned to its bones: written as a skin, with its bone influences.', originalMesh.name)
          : l10n.t('Mesh {0} was skinned and is now rigid: written as a rigid mesh riding on bone {1}, its bone influences left out.', originalMesh.name, pivotNames[bone] ?? bone),
      );
    } else if (isMoved && placed.bone !== undefined) {
      moved.set(originalMesh.name.toUpperCase(), placed.bone);
      findings.push(l10n.t('Mesh {0} now rides on bone {1}.', originalMesh.name, pivotNames[placed.bone]));
    }
    const exportedName = sidecar.meshes.find((each) => each.w3d.toUpperCase() === originalMesh.name.toUpperCase())?.node ?? originalMesh.meshName;

    if (placed.mesh.nodeName.replace(/\.\d{3}$/, '').toUpperCase() !== exportedName.toUpperCase()) {
      findings.push(l10n.t('Mesh {0} was renamed to {1} in the other program; it keeps its W3D name, which INI refers to.', originalMesh.name, placed.mesh.nodeName));
    }
    if (isSame) {
      if (comparison.turnedNormals) {
        findings.push(
          comparison.turnedNormals > 1
            ? l10n.t('Mesh {0}: {1} corner normals differ, as few as the other program recomputes itself; the original\'s are kept.', originalMesh.name, comparison.turnedNormals)
            : l10n.t('Mesh {0}: {1} corner normal differs, as few as the other program recomputes itself; the original\'s are kept.', originalMesh.name, comparison.turnedNormals),
        );
      }
      return;
    }
    const { mesh, dropped } = rebuildW3dMesh(chunk, buildGeometry(placed, originalMesh, chunk));
    const vertexCount = placed.placed.positions.length / 3;

    const hasChild = (id: number) => chunk.isContainer && chunk.children.some((child) => child.id === id);
    const isPrelitOnly = dropped.some((name) => name.startsWith('PRELIT_')) && !hasChild(W3D_CHUNK.MATERIAL_PASS);

    replaced.set(chunk, mesh);
    findings.push(
      (hasChild(W3D_CHUNK.AABTREE)
        ? l10n.t('Mesh {0} was rebuilt: {1} vertices, {2} triangles; normals, tangents, shade indices and box tree computed again.', originalMesh.name, vertexCount, placed.mesh.indices.length / 3)
        : l10n.t('Mesh {0} was rebuilt: {1} vertices, {2} triangles; normals, tangents and shade indices computed again.', originalMesh.name, vertexCount, placed.mesh.indices.length / 3)) +
        (dropped.length ? l10n.t(' Left out, as they describe the old vertices: {0}.', dropped.join(', ')) : '') +
        (isPrelitOnly ? l10n.t(' Its materials lived only in those prelit wrappers, so it has none now and draws untextured.') : ''),
    );
  });

  original.meshes.forEach((originalMesh, index) => {
    const chunk = chunkOf.get(originalMesh.name.toUpperCase());
    const placed = matched.get(index);
    const sidecarMesh = sidecar.meshes.find((each) => each.w3d.toUpperCase() === originalMesh.name.toUpperCase());

    if (!chunk || !placed || !sidecarMesh || (replaced.has(chunk) && !replaced.get(chunk))) {
      return;
    }
    let current = replaced.get(chunk) ?? chunk;
    const stored = readW3dMeshTables(current);
    const edit: SettingsEdit = { tables: {}, mappers: [], changes: [] };
    const said: string[] = [];

    if (placed.mesh.settings && sidecarMesh.settings) {
      addMeshSettingsEdits(edit, sidecarMesh.settings, placed.mesh.settings, stored);
      said.push(...edit.changes.splice(0).map((change) => l10n.t('Mesh {0}: {1}.', originalMesh.name, change)));
    }
    const seen = new Set<string>();

    for (const material of placed.mesh.materials) {
      const name = material.key === undefined || seen.has(material.key) ? undefined : Object.entries(sidecarMesh.materials).find(([, key]) => key === material.key)?.[0];
      const recorded = name ? sidecar.materials[name]?.passes : undefined;

      if (!name || !material.settings || !recorded) {
        continue;
      }
      seen.add(material.key!);
      addMaterialSettingsEdits(
        edit,
        recorded.map((pass) => pass.settings),
        recorded.map((pass) => pass.tables),
        material.settings,
        stored,
      );
      said.push(...edit.changes.splice(0).map((change) => l10n.t('Mesh {0}, material {1}, {2}.', originalMesh.name, name, change)));
    }
    findings.push(...said);
    if (!edit.mappers.length && !Object.keys(edit.tables).length) {
      return;
    }
    const before = current;

    current = applySettingsEdit(current, edit);
    if (!isSameBytes(writeW3dChunkTree([current]), writeW3dChunkTree([before]))) {
      replaced.set(chunk, current);
    }
  });

  const firstMesh = original.meshes[0]?.name ?? '';
  const container = firstMesh.includes('.') ? firstMesh.slice(0, firstMesh.indexOf('.')) : sidecar.model.replace(/\.w3d$/i, '').toUpperCase();
  const textureOfImage = new Map(Object.entries(sidecar.images).map(([texture, image]) => [image.toLowerCase(), texture]));
  const addedChunks: W3dChunkNode[] = [];
  const addedSubObjects: { name: string; bone: number }[] = [];

  const takenNames = new Set(original.meshes.map((mesh) => mesh.meshName.toUpperCase()));

  for (const placed of added) {
    const base = placed.mesh.nodeName.replace(/\.\d{3}$/, '').replace(/^.*\./, '').toUpperCase() || 'MESH';
    let meshName = base.slice(0, MAX_PIVOT_NAME);

    for (let suffix = 2; takenNames.has(meshName); suffix++) {
      meshName = `${base.slice(0, MAX_PIVOT_NAME - String(suffix).length)}${suffix}`;
    }
    takenNames.add(meshName);
    const image = placed.mesh.materials.find((material) => material.image)?.image;
    const texture = image
      ? (textureOfImage.get(image.toLowerCase()) ?? options.nameTexture?.(image) ?? (/\.(tga|dds)$/i.test(image) ? image : undefined))
      : undefined;
    const geometry = buildGeometry(placed, undefined, undefined);

    const made = applyNewMeshSettings(createW3dMesh({ meshName, containerName: container, isSkin: placed.mesh.isSkin, texture }, geometry), placed.mesh);

    addedChunks.push(made.mesh);
    addedSubObjects.push({ name: `${container}.${meshName}`, bone: placed.mesh.isSkin ? 0 : placed.bone ?? 0 });
    findings.push(
      (texture
        ? l10n.t('Mesh {0} is new: written as {1}.{2} with a plain material drawing {3}', placed.mesh.nodeName, container, meshName, texture)
        : l10n.t('Mesh {0} is new: written as {1}.{2} with a plain material', placed.mesh.nodeName, container, meshName)) +
        (meshName !== base ? l10n.t(' (W3D names hold {0} characters and are unique in their model)', MAX_PIVOT_NAME) : '') +
        '.',
    );
    findings.push(...made.changes.map((change) => l10n.t('Mesh {0}: {1}.', placed.mesh.nodeName, change)));
  }

  const replacedClips = new Map<W3dChunkNode, W3dChunkNode>();
  const newClipFiles: W3dReturnedFile[] = [];
  const skeleton = back.pivots.map((pivot) => [pivot.name, pivot.parent, pivot.source ?? -1, ...pivot.world.t, ...pivot.world.q].join(',')).join(';');
  const animations = new Map<string, AnimationReturn>();
  const unchanged = options.unchangedAnimations ?? new Map<string, AnimationReturn | undefined>();
  const takenUnchanged = new Set<string>();
  const stale: string[] = [];
  const findUnchanged = (name: string) => {
    const found = unchanged.has(name) ? name : [...unchanged.keys()].find((each) => each.toLowerCase() === name.toLowerCase());

    if (found !== undefined) {
      takenUnchanged.add(found);
    }
    return found;
  };
  const isSameDelta = (a: RigidTransform, b: RigidTransform) =>
    getDistance(a.t, b.t) <= KEY_TOLERANCE + KEY_DRIFT * Math.hypot(...b.t) && getRotationAngle(a.q, b.q) <= ANGLE_TOLERANCE;
  const usedAnimations = new Set<number>();
  const findAnimation = (name: string) => {
    let index = back.animations.findIndex((animation, at) => !usedAnimations.has(at) && animation.name === name);

    if (index < 0) {
      index = back.animations.findIndex((animation, at) => !usedAnimations.has(at) && animation.name.toLowerCase() === name.toLowerCase());
    }
    if (index >= 0) {
      usedAnimations.add(index);
    }
    return index >= 0 ? back.animations[index] : undefined;
  };
  const sampleBack = (worlds: PoseFrames) =>
    packPoses(worlds.frameCount, order.length, (frame) => {
      const poses = readFramePoses(worlds, frame);

      return getBindDeltas(
        order.map((returnedIndex) => correct(poses[returnedIndex], returnedIndex)),
        newParents,
        bindLocals,
      );
    });
  const isRootMoved = (frames: PoseFrames, expectedFrames?: PoseFrames) =>
    Array.from({ length: frames.frameCount }, (_value, frame) => frame).some(
      (frame) => !isSameDelta(readPose(frames, frame, 0), expectedFrames && frame < expectedFrames.frameCount ? readPose(expectedFrames, frame, 0) : IDENTITY_TRANSFORM),
    );
  const reportRootMotion = (clip: string) =>
    findings.push(
      l10n.t('Clip {0}: {1} moves in the other program; the game never plays motion of the whole model (its first bone), so that motion is not written.', clip, pivotNames[0] ?? l10n.t('the root')),
    );
  const writeClip = (base: W3dAnimation | undefined, name: string, frames: PoseFrames, frameRate: number): Uint8Array => {
    const frameCount = frames.frameCount;
    const kept: SampledChannel[] = [];

    for (const channel of base?.channels ?? []) {
      const pivot = remap.get(channel.pivot);
      const isMotion = ['x', 'y', 'z', 'rotation'].includes(channel.kind);

      if (pivot === undefined || (isMotion && pivot !== 0)) {
        continue;
      }
      const width = channel.kind === 'rotation' ? 4 : 1;

      kept.push({ ...channel, pivot, values: resize(channel.values, width, frameCount), present: resizePresent(channel.present, frameCount), steps: undefined });
    }
    const hadMotion = new Set((base?.channels ?? []).filter((channel) => ['x', 'y', 'z', 'rotation'].includes(channel.kind)).map((channel) => remap.get(channel.pivot)));
    const motion: SampledChannel[] = [];

    for (let pivot = 1; pivot < order.length; pivot++) {
      const series = Array.from({ length: frameCount }, (_value, frame) => readPose(frames, frame, pivot));
      const isStill = series.every((delta) => isSameDelta(delta, IDENTITY_TRANSFORM));

      if (isStill && !hadMotion.has(pivot)) {
        continue;
      }
      let previous: Quaternion = [0, 0, 0, 1];
      const rotations = series.map((delta) => {
        const q = delta.q;
        const flip = q[0] * previous[0] + q[1] * previous[1] + q[2] * previous[2] + q[3] * previous[3] < 0 ? -1 : 1;

        previous = q.map((value) => value * flip) as Quaternion;
        return previous;
      });
      const all = new Uint8Array(frameCount).fill(1);

      (['x', 'y', 'z'] as const).forEach((kind, axis) => {
        motion.push({ pivot, kind, type: axis, values: Float32Array.from(series, (delta) => delta.t[axis]), present: all });
      });
      motion.push({ pivot, kind: 'rotation', type: 6, values: Float32Array.from(rotations.flat()), present: all });
    }
    return writeW3dAnimation({
      name: name.slice(0, MAX_NAME),
      hierarchyName: (original.hierarchyName ?? base?.hierarchyName ?? '').slice(0, MAX_NAME),
      frameCount,
      frameRate,
      channels: [...kept, ...motion],
    });
  };
  const sources = [originals.model, ...(originals.skeleton ? [originals.skeleton] : []), ...originals.clips];
  const clipChunks = new Map<string, W3dChunkNode[]>();

  for (const source of [originals.model, ...originals.clips]) {
    clipChunks.set(
      source.file,
      source.chunks.filter((chunk) => chunk.id === W3D_CHUNK.ANIMATION || chunk.id === W3D_CHUNK.COMPRESSED_ANIMATION),
    );
  }
  const clipIndexInFile = new Map<string, number>();

  original.clips.forEach((clip, clipIndex) => {
    const indexInFile = clipIndexInFile.get(clip.file) ?? 0;

    clipIndexInFile.set(clip.file, indexInFile + 1);
    const chunk = clipChunks.get(clip.file)?.[indexInFile];
    const exportedName = sidecar.clips[clipIndex]?.animation ?? clip.name;
    const animation = findAnimation(exportedName);
    const expectedFrames = expectedClips.get(exportedName);
    const unchangedName = animation ? undefined : findUnchanged(exportedName);

    if (!chunk) {
      return;
    }
    if (!animation) {

      if (unchangedName === undefined) {
        if (expectedFrames) {
          findings.push(l10n.t('Clip {0} is not in the export; {1} is kept as it was.', exportedName, clip.file));
        }
        return;
      }
      const earlier = unchanged.get(unchangedName);

      if (earlier ? earlier.skeleton !== skeleton : isHierarchyChanged || !isRemapIdentity) {
        stale.push(unchangedName);
      } else if (earlier) {
        if (earlier.chunk) {
          replacedClips.set(chunk, earlier.chunk);
        }
        findings.push(...earlier.findings);
      }
      return;
    }
    const earlier = options.memory?.made.get(animation);

    if (earlier?.clip === clip.file && earlier.made.skeleton === skeleton) {
      if (earlier.made.chunk) {
        replacedClips.set(chunk, earlier.made.chunk);
      }
      findings.push(...earlier.made.findings);
      animations.set(animation.name, earlier.made);
      return;
    }
    const findingsBefore = findings.length;
    const backFrames = sampleBack(animation.worlds);
    if (remap.get(0) === 0 && isRootMoved(backFrames, expectedFrames)) {
      reportRootMotion(clip.name);
    }
    const isSame =
      isRemapIdentity &&
      !!expectedFrames &&
      backFrames.frameCount === expectedFrames.frameCount &&
      Array.from({ length: backFrames.frameCount }, (_value, frame) => frame).every((frame) =>
        Array.from({ length: order.length - 1 }, (_value, at) => at + 1).every((pivot) =>
          isSameDelta(readPose(backFrames, frame, pivot), pivot < originalCount ? readPose(expectedFrames, frame, pivot) : IDENTITY_TRANSFORM),
        ),
      );

    const remember = (made: AnimationReturn) => {
      animations.set(animation.name, made);
      options.memory?.made.set(animation, { clip: clip.file, made });
    };

    if (isSame) {
      remember({ skeleton, findings: findings.slice(findingsBefore) });
      return;
    }
    const written = readW3dChunkTree(writeClip(clip.animation, clip.name, backFrames, clip.frameRate));

    if ('error' in written) {
      return;
    }
    replacedClips.set(chunk, written.chunks[0]);
    findings.push(
      (clip.codec === 'uncompressed'
        ? l10n.t('Clip {0} changed and was written with {1} frames', clip.name, backFrames.frameCount)
        : l10n.t('Clip {0} changed and was written uncompressed (it was {1}) with {2} frames', clip.name, clip.codec === 'timeCoded' ? 'time-coded' : 'adaptive-delta', backFrames.frameCount)) +
        (clip.hasVisibility ? l10n.t('; its visibility channels are kept from the original.') : '.'),
    );
    remember({ skeleton, chunk: written.chunks[0], findings: findings.slice(findingsBefore) });
  });
  for (const [name, earlier] of unchanged) {
    if (takenUnchanged.has(name)) {
      continue;
    }
    if (!earlier?.newFile || earlier.skeleton !== skeleton) {
      stale.push(name);
      continue;
    }
    newClipFiles.push(earlier.newFile);
    findings.push(...earlier.findings);
  }
  if (stale.length) {
    return {
      error: l10n.t('The other program left out {0} as unchanged, but bigFS has nothing it made of {1} against these bones.', stale.join(', '), stale.length > 1 ? 'them' : 'it'),
      needsFullExport: true,
    };
  }
  const takenFiles = new Set([
    ...sources.map((source) => source.file.toLowerCase()),
    ...[...(options.takenFiles ?? [])].map((file) => file.toLowerCase()),
    ...newClipFiles.map((file) => file.file),
  ]);

  back.animations.forEach((animation, index) => {
    if (usedAnimations.has(index) || !sidecar.hierarchy) {
      return;
    }
    const base = animation.name.replace(/\.\d{3}$/, '').toUpperCase().replace(/[^A-Z0-9_-]/g, '_').slice(0, MAX_NAME) || 'CLIP';
    let name = base;

    for (let suffix = 2; takenFiles.has(`${name.toLowerCase()}.w3d`); suffix++) {
      name = `${base.slice(0, MAX_NAME - String(suffix).length - 1)}_${suffix}`;
    }
    const file = `${name.toLowerCase()}.w3d`;

    takenFiles.add(file);
    const findingsBefore = findings.length;
    const frames = sampleBack(animation.worlds);

    if (isRootMoved(frames)) {
      reportRootMotion(animation.name);
    }
    const newFile: W3dReturnedFile = { file, bytes: writeClip(undefined, name, frames, sidecar.timeBase), isChanged: true, isNew: true };

    newClipFiles.push(newFile);
    findings.push(
      l10n.t('Clip {0} is new: written uncompressed into {1} as {2}', animation.name, file, name) +
        (name !== base ? l10n.t(' ({0}.w3d is already a file of the model or the game)', base.toLowerCase()) : '') +
        '.',
    );
    animations.set(animation.name, { skeleton, newFile, findings: findings.slice(findingsBefore) });
  });

  const hierarchyFile = originals.model.chunks.some((chunk) => chunk.id === W3D_CHUNK.HIERARCHY) ? originals.model : originals.skeleton;
  const rewriteHierarchy = (chunk: W3dChunkNode): W3dChunkNode => {
    if (!chunk.isContainer) {
      return chunk;
    }
    const header = chunk.children.find((child) => child.id === W3D_CHUNK.HIERARCHY_HEADER);
    const headerView = header && !header.isContainer && header.payload.length >= 36 ? new DataView(header.payload.buffer, header.payload.byteOffset, header.payload.byteLength) : undefined;
    const pivotsChunk = chunk.children.find((child) => child.id === W3D_CHUNK.PIVOTS);
    const fixups = chunk.children.find((child) => child.id === W3D_CHUNK.PIVOT_FIXUPS);
    const readStored = (source: number) => {
      if (!pivotsChunk || pivotsChunk.isContainer || pivotsChunk.payload.length < (source + 1) * 60) {
        return undefined;
      }
      const view = new DataView(pivotsChunk.payload.buffer, pivotsChunk.payload.byteOffset, pivotsChunk.payload.byteLength);
      const read = (offsets: number[]) => offsets.map((offset) => view.getFloat32(source * 60 + offset, true));

      return { translation: read([20, 24, 28]), eulerAngles: read([32, 36, 40]), rotation: read([44, 48, 52, 56]) };
    };

    return writeW3dHierarchy(
      order.map((returnedIndex, newIndex) => {
        const source = sourceOf[returnedIndex];
        const stored = isPivotSame(newIndex) && source !== undefined ? readStored(source) : undefined;

        return {
          name: pivotNames[newIndex].slice(0, MAX_PIVOT_NAME),
          parent: newParents[newIndex],
          translation: stored?.translation ?? bindLocals[newIndex].t,
          rotation: stored?.rotation ?? bindLocals[newIndex].q,
          eulerAngles: stored?.eulerAngles,
        };
      }),
      headerView
        ? { version: headerView.getUint32(0, true), name: original.hierarchyName ?? '', center: [24, 28, 32].map((offset) => headerView.getFloat32(offset, true)) }
        : { name: original.hierarchyName ?? '' },
      isRemapIdentity && order.length === originalCount && fixups && !fixups.isContainer ? fixups.payload : undefined,
    );
  };
  const removedMeshes = new Set([...replaced].filter(([, mesh]) => !mesh).map(([chunk]) => readW3dObjectName(chunk)?.toUpperCase() ?? ''));
  const isHlodChanged = isHierarchyChanged || removedMeshes.size > 0 || addedSubObjects.length > 0 || moved.size > 0;
  const rewrite = (source: W3dSourceFile): W3dChunkNode[] => {
    const out: W3dChunkNode[] = [];
    const lastMesh = source.chunks.reduce((last, chunk, index) => (chunk.id === W3D_CHUNK.MESH ? index : last), -1);

    source.chunks.forEach((chunk, index) => {
      if (replaced.has(chunk)) {
        const mesh = replaced.get(chunk);

        if (mesh) {
          out.push(mesh);
        }
      } else if (replacedClips.has(chunk)) {
        out.push(replacedClips.get(chunk)!);
      } else if (chunk.id === W3D_CHUNK.HIERARCHY && isHierarchyChanged && source === hierarchyFile) {
        out.push(rewriteHierarchy(chunk));
      } else if (chunk.id === W3D_CHUNK.HLOD && isHlodChanged && source === originals.model) {
        out.push(
          rebuildW3dHlod(chunk, {
            mapBone: (bone) => (bone < originalCount ? remap.get(bone) : bone),
            keeps: (name) => !removedMeshes.has(name.toUpperCase()),
            added: addedSubObjects,
            moved,
          }),
        );
      } else {
        out.push(chunk);
      }
      if (index === lastMesh && source === originals.model) {
        out.push(...addedChunks);
      }
    });
    if (lastMesh < 0 && source === originals.model) {
      out.unshift(...addedChunks);
    }
    return out;
  };
  const files: W3dReturnedFile[] = sources.map((source) => {
    const before = writeW3dChunkTree(source.chunks);
    const after = writeW3dChunkTree(rewrite(source));

    return { file: source.file, bytes: after, isChanged: !isSameBytes(before, after), isNew: false };
  });

  return { files: [...files, ...newClipFiles], findings: [...original.notes, ...findings], sidecar, animations };
};
