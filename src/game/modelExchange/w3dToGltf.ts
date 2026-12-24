import { invertTransform, toMatrix } from '../../core/rigidTransform';
import { toLinear } from '../../core/srgb';
import { createGltfBuilder, GLTF_INDEX_TARGET } from '../../formats/gltf/createGltfBuilder';
import type { GltfAnimation, GltfMaterial, GltfNode, GltfPrimitive } from '../../formats/gltf/gltfDocument';
import type { Rgb } from '../../formats/w3d/w3dMaterialChunks';
import type { W3dBlend } from '../../formats/w3d/w3dMaterialTypes';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { toGltfTransform, toGltfVectors } from './exchangeAxes';
import { describeMeshSettings, describePassSettings, listPassTables } from './exchangeW3dSettings';
import type { MeshSettings, PassSettings, PassTables } from './exchangeW3dSettings';
import { findW3dObject } from '../../formats/w3d/w3dChunkNames';
import { readW3dMeshTables } from '../../formats/w3d/readW3dMeshTables';
import type { W3dMeshTables } from '../../formats/w3d/readW3dMeshTables';
import { computeWorldPose, readW3dExchange } from './readW3dExchange';
import type { ExchangeCodec, ExchangeMaterial, ExchangeMesh, ExchangeModel, ExchangePass, W3dSourceFile } from './readW3dExchange';

export interface SidecarMesh {
  node: string;
  w3d: string;
  isSkin: boolean;
  texcoords: string[][];
  materials: Record<string, string>;
  settings?: MeshSettings;
}

export interface SidecarPass {
  blend: W3dBlend;
  alphaTest: boolean;
  unlit: boolean;
  modulate2x: boolean;
  diffuse: Rgb;
  emissive: Rgb;
  opacity: number;
  specular: Rgb;
  shininess: number;
  hasVertexColours: boolean;
  isHouseColourable: boolean;
  image?: string;
  uv?: number;
  detail?: { image: string; uv: number; colour: number; alpha: number };
  normalMap?: { image: string; uv: number; scale: number };
  missing: string[];
  tables: PassTables;
  settings: PassSettings;
}

export interface SidecarMaterial {
  mesh: string;
  passes: SidecarPass[];
}

export interface SidecarClip {
  animation: string;
  file: string;
  frameRate: number;
  frameCount: number;
  codec: ExchangeCodec;
  hasVisibility: boolean;
}

export interface ModelSidecar {
  format: 'bigfs-w3d-gltf';
  version: 1;
  model: string;
  skeleton?: string;
  hierarchy?: string;
  timeBase: number;
  pivots: string[];
  meshes: SidecarMesh[];
  clips: SidecarClip[];
  images: Record<string, string>;
  materials: Record<string, SidecarMaterial>;
  notes: string[];
}

export interface W3dGltfExport {
  glb: Uint8Array;
  sidecar: ModelSidecar;
  model: ExchangeModel;
}

export type ImageNamer = (texture: string) => string | undefined;

const pickTimeBase = (model: ExchangeModel): number => {
  const counts = new Map<number, number>();

  for (const clip of model.clips) {
    counts.set(clip.frameRate, (counts.get(clip.frameRate) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 30;
};

const normalizeNormals = (normals: Float64Array) => {
  const out = new Float64Array(normals.length);

  for (let at = 0; at < normals.length; at += 3) {
    const length = Math.hypot(normals[at], normals[at + 1], normals[at + 2]);

    if (length > 0) {
      out[at] = normals[at] / length;
      out[at + 1] = normals[at + 1] / length;
      out[at + 2] = normals[at + 2] / length;
    } else {
      out[at + 2] = 1;
    }
  }
  return out;
};

const flipV = (uvs: Float64Array) => uvs.map((value, at) => (at % 2 ? 1 - value : value));

const nameMeshNodes = (meshes: readonly ExchangeMesh[]): string[] => {
  const counts = new Map<string, number>();

  meshes.forEach((mesh) => counts.set(mesh.meshName.toUpperCase(), (counts.get(mesh.meshName.toUpperCase()) ?? 0) + 1));
  return meshes.map((mesh) => (counts.get(mesh.meshName.toUpperCase())! > 1 ? mesh.name : mesh.meshName));
};

const toKeyTime = (frame: number, timeBase: number): number => {
  const time = Math.fround(frame / timeBase);

  if (time * timeBase >= frame) {
    return time;
  }
  const bits = new DataView(new ArrayBuffer(4));

  bits.setFloat32(0, time);
  bits.setUint32(0, bits.getUint32(0) + 1);
  return bits.getFloat32(0);
};

const getStem = (name: string) => name.replace(/\.[^.]*$/, '');

const nameAnimations = (clips: readonly { name: string; file: string }[]): string[] => {
  const counts = new Map<string, number>();
  const taken = new Set<string>();

  clips.forEach((clip) => counts.set(clip.name.toUpperCase(), (counts.get(clip.name.toUpperCase()) ?? 0) + 1));
  return clips.map((clip) => {
    let name = counts.get(clip.name.toUpperCase())! > 1 ? `${clip.name} [${getStem(clip.file)}]` : clip.name;

    for (let suffix = 2; taken.has(name.toUpperCase()); suffix++) {
      name = `${clip.name} [${getStem(clip.file)} ${suffix}]`;
    }
    taken.add(name.toUpperCase());
    return name;
  });
};

const isBlack = (colour: Rgb) => colour.every((channel) => channel === 0);

const describePass = (
  pass: ExchangePass,
  nameImage: ImageNamer,
  showImage: (texture: string) => void,
  tables: PassTables,
  stored: W3dMeshTables | undefined,
): SidecarPass => {
  const { surface } = pass;
  const missing: string[] = [];
  const findImage = (texture: string | undefined) => {
    const image = texture ? nameImage(texture) : undefined;

    if (texture && !image) {
      missing.push(texture);
    } else if (texture) {
      showImage(texture);
    }
    return image;
  };
  const image = findImage(pass.texture);
  const detail = findImage(pass.detailTexture);
  const normalMap = findImage(pass.normalMap);
  const colours = surface.vertexColour;

  return {
    blend: surface.blend,
    alphaTest: surface.alphaTest,
    unlit: surface.unlit,
    modulate2x: surface.modulate2x,
    diffuse: surface.diffuse,
    emissive: surface.emissive,
    opacity: surface.opacity,
    specular: surface.specular,
    shininess: surface.shininess,
    hasVertexColours: !!colours && (colours.diffuse || colours.ambient || colours.multipliesResult || colours.replacesLighting),
    isHouseColourable: surface.houseColourable,
    ...(image ? { image, uv: pass.uvSet ?? 0 } : {}),
    ...(detail && (surface.detailColor || surface.detailAlpha)
      ? { detail: { image: detail, uv: pass.detailUvSet ?? pass.uvSet ?? 0, colour: surface.detailColor, alpha: surface.detailAlpha } }
      : {}),
    ...(normalMap ? { normalMap: { image: normalMap, uv: pass.uvSet ?? 0, scale: surface.bumpScale } } : {}),
    missing,
    tables,
    settings: stored ? describePassSettings(stored, tables) : { stages: [] },
  };
};

const buildMaterial = (
  name: string,
  material: ExchangeMaterial,
  mesh: ExchangeMesh,
  textureFor: (texture: string | undefined) => number | undefined,
): GltfMaterial => {
  const [first] = material.passes;
  const texture = textureFor(material.texture);
  const normalMap = textureFor(first?.normalMap);
  const uv = first?.uvSet ? { texCoord: first.uvSet } : {};
  const surface = first?.surface;
  const diffuse = surface && !surface.vertexColour?.diffuse ? surface.diffuse : [1, 1, 1];
  const alpha = surface?.blend === 'alpha' ? surface.opacity : 1;

  return {
    name,
    pbrMetallicRoughness: {
      baseColorFactor: [...diffuse, alpha],
      metallicFactor: 0,
      roughnessFactor: 1,
      ...(texture !== undefined ? { baseColorTexture: { index: texture, ...uv } } : {}),
    },
    ...(normalMap !== undefined ? { normalTexture: { index: normalMap, ...uv, ...(surface && surface.bumpScale !== 1 ? { scale: surface.bumpScale } : {}) } } : {}),
    ...(surface && !isBlack(surface.emissive)
      ? { emissiveFactor: [...surface.emissive], ...(texture !== undefined ? { emissiveTexture: { index: texture, ...uv } } : {}) }
      : {}),
    ...(material.alphaTest ? { alphaMode: 'MASK' as const } : material.blended ? { alphaMode: 'BLEND' as const } : {}),
    ...(mesh.twoSided ? { doubleSided: true } : {}),
    extras: { bigfsMesh: mesh.name, bigfsMaterial: material.key },
  };
};

export const w3dToGltf = (
  model: W3dSourceFile,
  skeleton: W3dSourceFile | undefined,
  clips: readonly W3dSourceFile[],
  nameImage: ImageNamer = () => undefined,
): W3dGltfExport => {
  const exchange = readW3dExchange(model, skeleton, clips);
  const builder = createGltfBuilder('bigFS');
  const { document } = builder;
  const timeBase = pickTimeBase(exchange);
  const { pivots, meshes } = exchange;
  const world = computeWorldPose(pivots);
  const images: Record<string, string> = {};
  const materials: Record<string, SidecarMaterial> = {};
  const imageIndex = new Map<string, number>();
  const sceneNodes: number[] = [];

  pivots.forEach((pivot, index) => {
    const { t, q } = toGltfTransform(pivot.local);

    document.nodes.push({ name: pivot.name, translation: t, rotation: q, extras: { bigfsPivot: index } });
    if (pivot.parent >= 0 && pivot.parent < index) {
      (document.nodes[pivot.parent].children ??= []).push(index);
    } else {
      sceneNodes.push(index);
    }
  });
  if (pivots.length) {
    const inverseBind = world.flatMap((pose) => toMatrix(invertTransform(toGltfTransform(pose))));

    document.skins.push({
      name: exchange.hierarchyName,
      joints: pivots.map((_pivot, index) => index),
      inverseBindMatrices: builder.addFloats(inverseBind, 'MAT4'),
    });
  }
  const textureFor = (texture: string | undefined) => {
    const image = texture ? nameImage(texture) : undefined;

    if (!texture || !image) {
      return undefined;
    }
    if (!imageIndex.has(image)) {
      document.images.push({ name: getStem(texture), uri: image });
      document.textures.push({ source: document.images.length - 1 });
      imageIndex.set(image, document.textures.length - 1);
      images[texture.toLowerCase()] = image;
    }
    return imageIndex.get(image)!;
  };
  const nodeNames = nameMeshNodes(meshes);
  const materialNames = new Set<string>();
  const sidecarMeshes: SidecarMesh[] = meshes.map((mesh, meshIndex) => {
    const chunk = findW3dObject(model.chunks, mesh.name);
    const stored = chunk?.id === W3D_CHUNK.MESH ? readW3dMeshTables(chunk) : undefined;
    const attributes: Record<string, number> = {
      POSITION: builder.addFloats(toGltfVectors(mesh.positions), 'VEC3', true),
    };

    if (mesh.normals) {
      attributes.NORMAL = builder.addFloats(toGltfVectors(normalizeNormals(mesh.normals)), 'VEC3');
    }
    mesh.texcoords.forEach((uvs, set) => {
      attributes[`TEXCOORD_${set}`] = builder.addFloats(flipV(uvs), 'VEC2');
    });
    if (mesh.colors) {
      attributes.COLOR_0 = builder.addFloats(
        Array.from(mesh.colors, (value, at) => (at % 4 === 3 ? value / 255 : toLinear(value / 255))),
        'VEC4',
      );
    }
    if (mesh.joints && mesh.weights) {
      const vertexCount = mesh.positions.length / 3;
      const joints = new Uint16Array(vertexCount * 4);
      const weights = new Float64Array(vertexCount * 4);

      for (let vertex = 0; vertex < vertexCount; vertex++) {
        joints.set(mesh.joints.subarray(vertex * 2, vertex * 2 + 2), vertex * 4);
        weights.set(mesh.weights.subarray(vertex * 2, vertex * 2 + 2), vertex * 4);
      }
      attributes.JOINTS_0 = builder.addIntegers(joints, 'VEC4');
      attributes.WEIGHTS_0 = builder.addFloats(weights, 'VEC4');
    }
    const keyed: Record<string, string> = {};
    const primitives: GltfPrimitive[] = mesh.materials.flatMap((material, group) => {
      const indices: number[] = [];

      mesh.triangleMaterials.forEach((owner, triangle) => {
        if (owner === group) {
          indices.push(mesh.indices[triangle * 3], mesh.indices[triangle * 3 + 1], mesh.indices[triangle * 3 + 2]);
        }
      });
      if (!indices.length) {
        return [];
      }
      const base = `${nodeNames[meshIndex]}-${material.texture ? getStem(material.texture) : 'material'}`;
      let name = base;

      for (let suffix = 2; materialNames.has(name.toLowerCase()); suffix++) {
        name = `${base}-${suffix}`;
      }
      materialNames.add(name.toLowerCase());
      keyed[name] = material.key;
      const gltfMaterial = buildMaterial(name, material, mesh, textureFor);

      materials[name] = {
        mesh: mesh.name,
        passes: material.passes.map((pass) =>
          describePass(pass, nameImage, (shown) => textureFor(shown), listPassTables(material.key, pass), stored),
        ),
      };
      document.materials.push(gltfMaterial);
      return [
        {
          attributes,
          indices: builder.addIntegers(indices, 'SCALAR', GLTF_INDEX_TARGET),
          material: document.materials.length - 1,
        },
      ];
    });

    document.meshes.push({ name: nodeNames[meshIndex], primitives });
    const node: GltfNode = { name: nodeNames[meshIndex], mesh: document.meshes.length - 1, extras: { bigfsMesh: mesh.name } };

    if (mesh.isSkin && pivots.length) {
      node.skin = 0;
    }
    document.nodes.push(node);
    const nodeIndex = document.nodes.length - 1;

    if (!mesh.isSkin && mesh.bone !== undefined) {
      (document.nodes[mesh.bone].children ??= []).push(nodeIndex);
    } else {
      sceneNodes.push(nodeIndex);
    }
    return {
      node: nodeNames[meshIndex],
      w3d: mesh.name,
      isSkin: mesh.isSkin,
      texcoords: mesh.texcoordSources,
      materials: keyed,
      ...(stored ? { settings: describeMeshSettings(stored) } : {}),
    };
  });

  const animationNames = nameAnimations(exchange.clips);

  document.animations = exchange.clips.map((clip, clipIndex): GltfAnimation => {
    const animation: GltfAnimation = { name: animationNames[clipIndex], channels: [], samplers: [] };
    const times = builder.addFloats(
      Array.from({ length: clip.frameCount }, (_frame, frame) => toKeyTime(frame, timeBase)),
      'SCALAR',
      true,
    );

    for (const [pivot, frames] of clip.locals) {
      const converted = frames.map(toGltfTransform);

      animation.samplers.push({ input: times, output: builder.addFloats(converted.flatMap((pose) => pose.t), 'VEC3') });
      animation.channels.push({ sampler: animation.samplers.length - 1, target: { node: pivot, path: 'translation' } });
      animation.samplers.push({ input: times, output: builder.addFloats(converted.flatMap((pose) => pose.q), 'VEC4') });
      animation.channels.push({ sampler: animation.samplers.length - 1, target: { node: pivot, path: 'rotation' } });
    }
    return animation;
  }).filter((animation) => animation.channels.length > 0);

  document.scenes.push({ name: getStem(model.file), nodes: sceneNodes });
  document.scene = 0;
  const sidecar: ModelSidecar = {
    format: 'bigfs-w3d-gltf',
    version: 1,
    model: model.file,
    skeleton: skeleton?.file,
    hierarchy: exchange.hierarchyName,
    timeBase,
    pivots: pivots.map((pivot) => pivot.name),
    meshes: sidecarMeshes,
    clips: exchange.clips.map((clip, clipIndex) => ({
      animation: animationNames[clipIndex],
      file: clip.file,
      frameRate: clip.frameRate,
      frameCount: clip.frameCount,
      codec: clip.codec,
      hasVisibility: clip.hasVisibility,
    })),
    images,
    materials,
    notes: exchange.notes,
  };

  return { glb: builder.writeGlb(), sidecar, model: exchange };
};
