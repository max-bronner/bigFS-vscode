import { composeTransforms, fromMatrix, IDENTITY_TRANSFORM, invertTransform, normalizeQuaternion, toMatrix } from '../../core/rigidTransform';
import type { Quaternion, RigidTransform, Vector3 } from '../../core/rigidTransform';
import { fromLinear } from '../../core/srgb';
import type { GltfFile, GltfNode } from '../../formats/gltf/gltfDocument';
import { createGltfAccessorReader } from '../../formats/gltf/readGltfAccessor';
import type { GltfAccessorReader } from '../../formats/gltf/readGltfAccessor';
import { fromGltfTransform, fromGltfVectors } from './exchangeAxes';
import { readReturnedMaterialSettings, readReturnedMeshSettings } from './exchangeW3dSettings';
import type { MeshSettings, ReturnedPass } from './exchangeW3dSettings';
import { packPoses } from './poseFrames';
import type { PoseFrames } from './poseFrames';
import { l10n } from '../../core/l10n';
import { multiplyMatrix4 } from '../../core/multiplyMatrix4';

export interface GltfPivot {
  name: string;
  parent: number;
  world: RigidTransform;
  source?: number;
  node: number;
}

export interface GltfExchangeMaterial {
  name: string;
  key?: string;
  image?: string;
  settings?: ReturnedPass[];
}

export interface GltfExchangeMesh {
  name: string;
  nodeName: string;
  isKnown: boolean;
  isSkin: boolean;
  bone?: number;
  toBone: RigidTransform;
  bindToModel: RigidTransform;
  positions: Float64Array;
  normals?: Float64Array;
  texcoords: Float64Array[];
  colors?: Uint8Array;
  joints?: Uint32Array;
  weights?: Float64Array;
  indices: Uint32Array;
  triangleMaterials: Uint32Array;
  materials: GltfExchangeMaterial[];
  settings?: Partial<MeshSettings>;
}

export interface GltfExchangeAnimation {
  name: string;
  frameCount: number;
  worlds: PoseFrames;
}

export interface GltfExchange {
  pivots: GltfPivot[];
  meshes: GltfExchangeMesh[];
  animations: GltfExchangeAnimation[];
  notes: string[];
}

export interface GltfExchangeLimits {
  maxFrames?: number;
}

export type AnimationReads = Map<string, { keys: ArrayLike<number>[]; layout: string; animation: GltfExchangeAnimation }>;

const isSameNumbers = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) {
    return false;
  }
  for (let at = 0; at < a.length; at++) {
    if (a[at] !== b[at] && !(Number.isNaN(a[at]) && Number.isNaN(b[at]))) {
      return false;
    }
  }
  return true;
};

const MAX_NODE_DEPTH = 256;
const MAX_FRAMES = 36_000;
const MAX_SAMPLES = 2_000_000;
const SCALE_TOLERANCE = 1e-4;
const MAX_VERTICES = 4_000_000;
const MAX_INDICES = 12_000_000;
const TRIANGLES = 4;

const readNumbers = (value: unknown, length: number): number[] | undefined =>
  Array.isArray(value) && value.length === length && value.every((item) => typeof item === 'number' && Number.isFinite(item))
    ? (value as number[])
    : undefined;

const readNodeTransform = (node: GltfNode): RigidTransform => {
  const matrix = readNumbers(node.matrix, 16);

  if (matrix) {
    return fromMatrix(matrix);
  }
  const t = readNumbers(node.translation, 3);
  const q = readNumbers(node.rotation, 4);

  return { t: (t as Vector3 | undefined) ?? [0, 0, 0], q: q ? normalizeQuaternion(q as Quaternion) : [0, 0, 0, 1] };
};

const readNodeScale = (node: GltfNode): Vector3 => {
  const matrix = readNumbers(node.matrix, 16);

  if (matrix) {
    return [Math.hypot(matrix[0], matrix[1], matrix[2]), Math.hypot(matrix[4], matrix[5], matrix[6]), Math.hypot(matrix[8], matrix[9], matrix[10])];
  }
  return (readNumbers(node.scale, 3) as Vector3 | undefined) ?? [1, 1, 1];
};

const readNodeMatrix = (node: GltfNode): number[] => {
  const matrix = readNumbers(node.matrix, 16);

  if (matrix) {
    return matrix;
  }
  const m = toMatrix(readNodeTransform(node));
  const scale = readNodeScale(node);

  for (let column = 0; column < 3; column++) {
    for (let row = 0; row < 3; row++) {
      m[column * 4 + row] *= scale[column];
    }
  }
  return m;
};

const multiplyMatrices = (a: readonly number[], b: readonly number[]): number[] => multiplyMatrix4(a, b, new Array<number>(16));

const isUnitScale = (values: ArrayLike<number>) => Array.from(values).every((value) => Math.abs(value - 1) <= SCALE_TOLERANCE);

const readNodeName = (node: GltfNode, index: number) => (typeof node.name === 'string' ? node.name : l10n.t('node {0}', index));

const findBakedScale = (nodes: readonly GltfNode[], nodeIndex: number, bone: number | undefined, parents: Int32Array): number[] | undefined => {
  const chain: number[] = [];

  for (let at = nodeIndex; at !== -1 && at !== bone; at = parents[at]) {
    chain.unshift(at);
  }
  if (chain.every((at) => isUnitScale(readNodeScale(nodes[at])))) {
    return undefined;
  }
  let full = toMatrix(IDENTITY_TRANSFORM);
  let rigid = IDENTITY_TRANSFORM;

  for (const at of chain) {
    full = multiplyMatrices(full, readNodeMatrix(nodes[at]));
    rigid = composeTransforms(rigid, readNodeTransform(nodes[at]));
  }
  return multiplyMatrices(toMatrix(invertTransform(rigid)), full);
};

const applyMatrix = (m: readonly number[], values: Float64Array, isNormal: boolean): Float64Array => {
  const out = new Float64Array(values.length);
  const cofactor = [
    m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
    m[9] * m[2] - m[10] * m[1], m[10] * m[0] - m[8] * m[2], m[8] * m[1] - m[9] * m[0],
    m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4],
  ];

  const sign = isMirroring(m) ? -1 : 1;

  for (let at = 0; at + 2 < values.length; at += 3) {
    const [x, y, z] = [values[at], values[at + 1], values[at + 2]];

    if (isNormal) {
      const n = [0, 1, 2].map((row) => cofactor[row] * x + cofactor[3 + row] * y + cofactor[6 + row] * z);
      const length = (Math.hypot(n[0], n[1], n[2]) || 1) * sign;

      out.set([n[0] / length, n[1] / length, n[2] / length], at);
    } else {
      out.set([0, 1, 2].map((row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row]), at);
    }
  }
  return out;
};

const isMirroring = (m: readonly number[]) =>
  m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0;

const readExtra = (extras: unknown, key: string): unknown =>
  extras && typeof extras === 'object' && !Array.isArray(extras) ? (extras as Record<string, unknown>)[key] : undefined;

const readParents = (nodes: readonly GltfNode[]): Int32Array => {
  const parents = new Int32Array(nodes.length).fill(-1);

  nodes.forEach((node, index) => {
    for (const child of Array.isArray(node.children) ? node.children : []) {
      if (!Number.isInteger(child) || child < 0 || child >= nodes.length || child === index) {
        throw new Error(l10n.t('node {0} lists a child {1} that does not exist', index, String(child)));
      }
      if (parents[child] !== -1) {
        throw new Error(l10n.t('node {0} has two parents', child));
      }
      parents[child] = index;
    }
  });
  nodes.forEach((_node, index) => {
    let at = parents[index];

    for (let depth = 0; at !== -1; depth++) {
      if (depth > MAX_NODE_DEPTH || at === index) {
        throw new Error(l10n.t('node {0} nests in a cycle or deeper than {1} levels', index, MAX_NODE_DEPTH));
      }
      at = parents[at];
    }
  });
  return parents;
};

const computeWorlds = (locals: readonly RigidTransform[], parents: Int32Array): RigidTransform[] => {
  const worlds: (RigidTransform | undefined)[] = new Array(locals.length);
  const place = (index: number): RigidTransform => {
    const known = worlds[index];

    if (known) {
      return known;
    }
    const chain: number[] = [];

    for (let at = index; at !== -1 && !worlds[at]; at = parents[at]) {
      chain.push(at);
    }
    for (const at of chain.reverse()) {
      const parent = parents[at];

      worlds[at] = parent === -1 ? locals[at] : composeTransforms(worlds[parent]!, locals[at]);
    }
    return worlds[index]!;
  };

  return locals.map((_local, index) => place(index));
};

const findPivots = (file: GltfFile, parents: Int32Array, worlds: readonly RigidTransform[]): GltfPivot[] => {
  const { nodes, skins } = file.document;
  const isPivot = new Set<number>();

  nodes.forEach((node, index) => {
    if (typeof readExtra(node.extras, 'bigfsPivot') === 'number') {
      isPivot.add(index);
    }
  });
  for (const skin of skins) {
    for (const joint of Array.isArray(skin.joints) ? skin.joints : []) {
      if (Number.isInteger(joint) && joint >= 0 && joint < nodes.length) {
        isPivot.add(joint);
      }
    }
  }
  const ordered = [...isPivot].sort((a, b) => {
    const sourceA = readExtra(nodes[a].extras, 'bigfsPivot');
    const sourceB = readExtra(nodes[b].extras, 'bigfsPivot');
    const rankA = typeof sourceA === 'number' ? sourceA : Infinity;
    const rankB = typeof sourceB === 'number' ? sourceB : Infinity;

    return rankA === rankB ? a - b : rankA - rankB;
  });
  const indexOf = new Map(ordered.map((node, index) => [node, index]));

  return ordered.map((node) => {
    let parent = parents[node];

    while (parent !== -1 && !indexOf.has(parent)) {
      parent = parents[parent];
    }
    const source = readExtra(nodes[node].extras, 'bigfsPivot');

    return {
      name: typeof nodes[node].name === 'string' ? nodes[node].name! : `BONE${node}`,
      parent: parent === -1 ? -1 : indexOf.get(parent)!,
      world: fromGltfTransform(worlds[node]),
      source: typeof source === 'number' && Number.isInteger(source) && source >= 0 ? source : undefined,
      node,
    };
  });
};

const pushAll = (target: number[], values: ArrayLike<number>) => {
  for (let at = 0; at < values.length; at++) {
    target.push(values[at]);
  }
};

const toTexcoords = (values: Float64Array) => values.map((value, at) => (at % 2 ? 1 - value : value));

const readImageName = (uri: string, notes: string[]): string => {
  try {
    return decodeURIComponent(uri);
  } catch {
    if (!notes.some((note) => note.includes(uri))) {
      notes.push(l10n.t('The image URI {0} holds a % that escapes nothing; it is read as written', uri));
    }
    return uri;
  }
};

const readMaterial = (file: GltfFile, index: unknown, notes: string[]): GltfExchangeMaterial => {
  const material = typeof index === 'number' ? file.document.materials[index] : undefined;
  const key = readExtra(material?.extras, 'bigfsMaterial');
  const textureIndex = material?.pbrMetallicRoughness?.baseColorTexture?.index;
  const texture = typeof textureIndex === 'number' ? file.document.textures[textureIndex] : undefined;
  const image = typeof texture?.source === 'number' ? file.document.images[texture.source] : undefined;
  const name = typeof material?.name === 'string' ? material.name : 'material';
  const rejected: string[] = [];
  const settings = readReturnedMaterialSettings(material?.extras, rejected);

  if (rejected.length) {
    notes.push(l10n.t('Material {0}: {1} cannot be read and keep their stored values.', name, rejected.join(', ')));
  }
  return {
    name,
    key: typeof key === 'string' ? key : undefined,
    image: typeof image?.uri === 'string' ? readImageName(image.uri, notes) : typeof image?.name === 'string' ? image.name : undefined,
    ...(settings ? { settings } : {}),
  };
};

const readMesh = (
  file: GltfFile,
  nodeIndex: number,
  pivotOfNode: ReadonlyMap<number, number>,
  parents: Int32Array,
  worlds: readonly RigidTransform[],
  notes: string[],
  budget: { vertices: number; indices: number },
  readAccessor: GltfAccessorReader,
): GltfExchangeMesh | undefined => {
  const { document } = file;
  const node = document.nodes[nodeIndex];
  const mesh = typeof node.mesh === 'number' ? document.meshes[node.mesh] : undefined;

  if (!mesh || !Array.isArray(mesh.primitives)) {
    return undefined;
  }
  const nodeName = typeof node.name === 'string' ? node.name : typeof mesh.name === 'string' ? mesh.name : `MESH${nodeIndex}`;
  const known = readExtra(node.extras, 'bigfsMesh') ?? readExtra(mesh.extras, 'bigfsMesh');
  const skin = typeof node.skin === 'number' ? document.skins[node.skin] : undefined;
  const positions: number[] = [];
  const normals: number[] = [];
  const texcoords: number[][] = [];
  const colors: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const indices: number[] = [];
  const triangleMaterials: number[] = [];
  const materials: GltfExchangeMaterial[] = [];
  const shared = new Map<string, number>();
  let hasNormals = true;
  let hasColors = true;
  let bone: number | undefined;

  for (let at = parents[nodeIndex]; at !== -1; at = parents[at]) {
    if (pivotOfNode.has(at)) {
      bone = at;
      break;
    }
  }
  const baked = skin ? undefined : findBakedScale(document.nodes, nodeIndex, bone, parents);
  const isMirrored = !!baked && isMirroring(baked);

  if (baked) {
    notes.push(l10n.t('{0}: the scale it was drawn with is applied to its vertices, as W3D meshes are not scaled', nodeName));
  }

  for (const primitive of mesh.primitives) {
    if ((primitive.mode ?? TRIANGLES) !== TRIANGLES) {
      notes.push(l10n.t('{0}: a primitive drawn as mode {1}, not triangles, is left out', nodeName, String(primitive.mode)));
      continue;
    }
    const attributes = primitive.attributes ?? {};
    const vertexKey = JSON.stringify(Object.entries(attributes).sort());
    let base = shared.get(vertexKey);

    if (base === undefined) {
      base = positions.length / 3;
      shared.set(vertexKey, base);
      const position = readAccessor(attributes.POSITION);

      if (position.width !== 3) {
        throw new Error(l10n.t('{0}: POSITION is not a vector of three', nodeName));
      }
      if ((budget.vertices += position.count) > MAX_VERTICES) {
        throw new Error(l10n.t('the meshes hold more than {0} vertices', MAX_VERTICES));
      }
      const count = position.count;
      const readAttribute = (name: string, width: number) => {
        if (attributes[name] === undefined) {
          return undefined;
        }
        const values = readAccessor(attributes[name]);

        if (values.count !== count || values.width < width) {
          throw new Error(l10n.t('{0}: {1} does not match POSITION', nodeName, name));
        }
        return values;
      };

      pushAll(positions, fromGltfVectors(baked ? applyMatrix(baked, position.values, false) : position.values));
      const normal = readAttribute('NORMAL', 3);

      hasNormals &&= !!normal;
      if (normal) {
        pushAll(normals, fromGltfVectors(baked ? applyMatrix(baked, normal.values, true) : normal.values));
      }
      for (let set = 0; attributes[`TEXCOORD_${set}`] !== undefined; set++) {
        const uv = readAttribute(`TEXCOORD_${set}`, 2)!;

        texcoords[set] ??= new Array(base * 2).fill(0);
        pushAll(texcoords[set], toTexcoords(uv.values));
      }
      const colorSets = Object.keys(attributes)
        .filter((name) => /^COLOR_\d+$/.test(name))
        .sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)))
        .map((name) => readAttribute(name, 3)!);
      const color = colorSets.find((set) => set.values.some((value) => value < 1)) ?? colorSets[0];

      hasColors &&= !!color;
      if (color) {
        for (let vertex = 0; vertex < count; vertex++) {
          for (let channel = 0; channel < 4; channel++) {
            const value = channel < color.width ? color.values[vertex * color.width + channel] : 1;
            const stored = channel < 3 ? fromLinear(Math.max(0, value)) : value;

            colors.push(Math.max(0, Math.min(255, Math.round(stored * 255))));
          }
        }
      }
      const joint = readAttribute('JOINTS_0', 4);
      const weight = readAttribute('WEIGHTS_0', 4);

      if (skin && joint && weight) {
        const skinJoints = Array.isArray(skin.joints) ? skin.joints : [];

        for (let at = 0; at < count * 4; at++) {
          const pivot = pivotOfNode.get(skinJoints[joint.values[at]] ?? -1);

          joints.push(pivot ?? 0);
          weights.push(pivot === undefined ? 0 : weight.values[at]);
        }
      }
      texcoords.forEach((set) => {
        while (set.length < positions.length / 3 * 2) {
          set.push(0);
        }
      });
    }
    const vertexCount = positions.length / 3;
    const triangleIndices =
      primitive.indices === undefined
        ? Array.from({ length: vertexCount - base }, (_value, at) => at)
        : Array.from(readAccessor(primitive.indices).values);

    if ((budget.indices += triangleIndices.length) > MAX_INDICES) {
      throw new Error(l10n.t('the meshes hold more than {0} triangles', MAX_INDICES / 3));
    }
    if (triangleIndices.length % 3) {
      throw new Error(l10n.t('{0}: a primitive\'s indices are not whole triangles', nodeName));
    }
    const material = materials.length;

    materials.push(readMaterial(file, primitive.material, notes));
    for (let at = 0; at < triangleIndices.length; at++) {
      const index = triangleIndices[isMirrored && at % 3 ? at + 3 - 2 * (at % 3) : at];

      if (!Number.isInteger(index) || base + index >= vertexCount) {
        throw new Error(l10n.t('{0}: an index points past its vertices', nodeName));
      }
      indices.push(base + index);
    }
    for (let triangle = 0; triangle < triangleIndices.length / 3; triangle++) {
      triangleMaterials.push(material);
    }
  }
  const nodeWorld = fromGltfTransform(worlds[nodeIndex]);
  const toBone =
    bone === undefined ? nodeWorld : composeTransforms(invertTransform(fromGltfTransform(worlds[bone])), nodeWorld);
  let bindToModel = IDENTITY_TRANSFORM;

  if (skin && typeof skin.inverseBindMatrices === 'number' && Array.isArray(skin.joints) && skin.joints.length) {
    const inverse = readAccessor(skin.inverseBindMatrices);
    const joint = skin.joints[0];

    if (inverse.width === 16 && inverse.count >= 1 && Number.isInteger(joint) && worlds[joint]) {
      bindToModel = fromGltfTransform(composeTransforms(worlds[joint], fromMatrix(Array.from(inverse.values.subarray(0, 16)))));
    }
  }
  const isSkin = !!skin && joints.length === positions.length / 3 * 4;

  const rejected: string[] = [];
  const settings = readReturnedMeshSettings(node.extras, rejected) ?? readReturnedMeshSettings(mesh.extras, rejected);

  if (rejected.length) {
    notes.push(l10n.t('Mesh {0}: {1} cannot be read and keep their stored values.', nodeName, rejected.join(', ')));
  }
  return {
    ...(settings ? { settings } : {}),
    name: typeof known === 'string' ? known : nodeName,
    nodeName,
    isKnown: typeof known === 'string',
    isSkin,
    bone: bone === undefined ? undefined : pivotOfNode.get(bone),
    toBone,
    bindToModel,
    positions: Float64Array.from(positions),
    normals: hasNormals && normals.length ? Float64Array.from(normals) : undefined,
    texcoords: texcoords.map((set) => Float64Array.from(set)),
    colors: hasColors && colors.length ? Uint8Array.from(colors) : undefined,
    joints: isSkin ? Uint32Array.from(joints) : undefined,
    weights: isSkin ? Float64Array.from(weights) : undefined,
    indices: Uint32Array.from(indices),
    triangleMaterials: Uint32Array.from(triangleMaterials),
    materials,
  };
};

const sampleAt = (times: Float64Array, values: Float64Array, width: number, interpolation: string, time: number): number[] => {
  const stride = interpolation === 'CUBICSPLINE' ? width * 3 : width;
  const offset = interpolation === 'CUBICSPLINE' ? width : 0;
  const read = (key: number) => Array.from(values.subarray(key * stride + offset, key * stride + offset + width));
  const last = times.length - 1;

  if (time <= times[0]) {
    return read(0);
  }
  if (time >= times[last]) {
    return read(last);
  }
  let low = 0;
  let high = last;

  while (high - low > 1) {
    const middle = (low + high) >> 1;

    if (times[middle] <= time) {
      low = middle;
    } else {
      high = middle;
    }
  }
  const span = times[high] - times[low];
  const t = span > 0 ? (time - times[low]) / span : 0;

  if (interpolation === 'STEP' || t === 0) {
    return read(low);
  }
  const a = read(low);
  const b = read(high);

  if (width === 4) {
    const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const sign = dot < 0 ? -1 : 1;

    return normalizeQuaternion(a.map((value, at) => value * (1 - t) + b[at] * sign * t) as Quaternion);
  }
  return a.map((value, at) => value * (1 - t) + b[at] * t);
};

const readAnimations = (
  file: GltfFile,
  timeBase: number,
  parents: Int32Array,
  locals: readonly RigidTransform[],
  pivots: readonly GltfPivot[],
  notes: string[],
  readAccessor: GltfAccessorReader,
  maxFrames: number,
  reads: AnimationReads | undefined,
) => {
  const animations: GltfExchangeAnimation[] = [];
  const { nodes } = file.document;
  let samples = 0;
  const rest = `${timeBase};${Array.from(parents).join(',')};${locals.map(({ t, q }) => [...t, ...q].join(',')).join(';')};${pivots.map((pivot) => pivot.node).join(',')}`;
  const seen = new Set<string>();

  file.document.animations.forEach((animation, index) => {
    const name = typeof animation.name === 'string' ? animation.name : `ANIMATION${index}`;
    const tracks = new Map<number, { translation?: (time: number) => number[]; rotation?: (time: number) => number[] }>();
    const scaled = new Set<string>();
    const sampledFrom: ArrayLike<number>[] = [];
    const layout: string[] = [rest];
    let end = 0;

    for (const channel of Array.isArray(animation.channels) ? animation.channels : []) {
      const node = channel?.target?.node;
      const path = channel?.target?.path;
      const sampler = Array.isArray(animation.samplers) ? animation.samplers[channel.sampler] : undefined;

      if (typeof node !== 'number' || !sampler || !locals[node]) {
        continue;
      }
      if (path === 'scale') {
        if (!isUnitScale(readAccessor(sampler.output).values)) {
          scaled.add(readNodeName(nodes[node], node));
        }
        continue;
      }
      if (path !== 'translation' && path !== 'rotation') {
        continue;
      }
      const input = readAccessor(sampler.input);
      const output = readAccessor(sampler.output);
      const width = path === 'rotation' ? 4 : 3;
      const interpolation = sampler.interpolation ?? 'LINEAR';
      const keys = output.count / (interpolation === 'CUBICSPLINE' ? 3 : 1);

      if (input.width !== 1 || output.width !== width || keys !== input.count || !input.count) {
        notes.push(l10n.t('{0}: a {1} channel whose keys do not match its times is left out', name, path));
        continue;
      }
      end = Math.max(end, input.values[input.count - 1]);
      sampledFrom.push(input.values, output.values);
      layout.push(`${node} ${path} ${interpolation}`);
      const track = tracks.get(node) ?? {};

      track[path] = (time) => sampleAt(input.values, output.values, width, interpolation, time);
      tracks.set(node, track);
    }
    if (scaled.size) {
      notes.push(l10n.t('{0}: the scale keyed on {1} is not kept; W3D clips move and turn bones but never scale them', name, [...scaled].join(', ')));
    }
    const frameCount = Math.round(end * timeBase) + 1;

    if (!Number.isFinite(frameCount) || frameCount > maxFrames) {
      throw new Error(
        l10n.t('animation {0} runs {1}, far longer than any clip of the model; at most {2} seconds are read', name, Number.isFinite(end) ? l10n.t('{0} seconds', Math.round(end)) : l10n.t('without end'), Math.floor((maxFrames - 1) / timeBase)),
      );
    }
    if ((samples += frameCount * locals.length) > MAX_SAMPLES) {
      throw new Error(l10n.t('the animations hold more than {0} poses in all, more than any model of the game', MAX_SAMPLES));
    }
    const read = reads?.get(name);
    const joinedLayout = layout.join('|');

    seen.add(name);
    if (read && read.layout === joinedLayout && read.keys.length === sampledFrom.length && read.keys.every((each, at) => isSameNumbers(each, sampledFrom[at]))) {
      animations.push(read.animation);
      return;
    }
    const worlds = packPoses(frameCount, pivots.length, (frame) => {
      const time = frame / timeBase;
      const posed = locals.map((rest, node) => {
        const track = tracks.get(node);

        if (!track) {
          return rest;
        }
        return {
          t: (track.translation?.(time) as Vector3 | undefined) ?? rest.t,
          q: track.rotation ? normalizeQuaternion(track.rotation(time) as Quaternion) : rest.q,
        };
      });
      const nodeWorlds = computeWorlds(posed, parents);

      return pivots.map((pivot) => fromGltfTransform(nodeWorlds[pivot.node]));
    });

    const sampled = { name, frameCount, worlds };

    animations.push(sampled);
    reads?.set(name, { keys: sampledFrom, layout: joinedLayout, animation: sampled });
  });
  for (const name of reads?.keys() ?? []) {
    if (!seen.has(name)) {
      reads?.delete(name);
    }
  }
  return animations;
};

export const readGltfExchange = (file: GltfFile, timeBase: number, limits: GltfExchangeLimits = {}, reads?: AnimationReads): GltfExchange => {
  const { nodes } = file.document;
  const parents = readParents(nodes);
  const locals = nodes.map(readNodeTransform);
  const worlds = computeWorlds(locals, parents);
  const pivots = findPivots(file, parents, worlds);
  const pivotOfNode = new Map(pivots.map((pivot, index) => [pivot.node, index]));
  const notes: string[] = [];
  const budget = { vertices: 0, indices: 0 };
  const readAccessor = createGltfAccessorReader(file);
  const meshes = nodes.flatMap((node, index) => {
    const mesh = node.mesh === undefined ? undefined : readMesh(file, index, pivotOfNode, parents, worlds, notes, budget, readAccessor);

    return mesh ? [mesh] : [];
  });

  const scaledBones = new Set<number>();

  for (const pivot of pivots) {
    for (let at = pivot.node; at !== -1; at = parents[at]) {
      if (!isUnitScale(readNodeScale(nodes[at]))) {
        scaledBones.add(at);
      }
    }
  }
  scaledBones.forEach((node) =>
    notes.push(l10n.t('{0} is scaled in the other program; W3D bones never scale, so the scale is not kept', readNodeName(nodes[node], node))),
  );
  const maxFrames = Math.min(limits.maxFrames ?? MAX_FRAMES, MAX_FRAMES);

  return { pivots, meshes, animations: readAnimations(file, timeBase, parents, locals, pivots, notes, readAccessor, maxFrames, reads), notes };
};
