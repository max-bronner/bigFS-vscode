import { createView, readChunks, readName } from "./w3dChunks";
import { readW3dShader } from "./readW3dMeshTables";

export type EmitterVec3 = [number, number, number];

export interface EmitterVolume {
  shape: "box" | "sphere" | "hollowSphere" | "point";
  values: EmitterVec3;
}

export interface EmitterKey<T> {
  time: number;
  value: T;
}

export type EmitterBlend = "additive" | "alpha" | "multiply" | "alphaTest";

export interface W3dEmitter {
  name: string;
  textureName: string;
  lifetime: number;
  emissionRate: number;
  burstSize: number;
  maxEmissions: number;
  velocity: EmitterVec3;
  acceleration: EmitterVec3;
  creationVolume: EmitterVolume;
  velocityVolume: EmitterVolume;
  outwardVelocity: number;
  blend: EmitterBlend;
  sheetSide: number;
  firstFrame: number;
  colors: EmitterKey<EmitterVec3>[];
  opacities: EmitterKey<number>[];
  sizes: EmitterKey<number>[];
  sizeRandom: number;
}

const CHUNK = {
  EMITTER: 0x500,
  HEADER: 0x501,
  INFO: 0x503,
  INFO_V2: 0x504,
  PROPS: 0x505,
  FRAME_KEYFRAMES: 0x50b,
} as const;

const INFO_SIZE = 332;
const INFO_V2_SIZE = 124;
const PROPS_HEADER_SIZE = 40;
const KEY_SIZE = 8;
const VOLUME_SIZE = 32;
const FRAME_HEADER_SIZE = 16;
const MAX_KEYS = 256;
const MAX_SHEET_SIDE = 16;

const VOLUME_SHAPES: EmitterVolume["shape"][] = ["box", "sphere", "hollowSphere"];

const readVec3 = (view: DataView, at: number): EmitterVec3 => [
  view.getFloat32(at, true),
  view.getFloat32(at + 4, true),
  view.getFloat32(at + 8, true),
];

const readVolume = (view: DataView, at: number): EmitterVolume => ({
  shape: VOLUME_SHAPES[view.getUint32(at, true)] ?? "point",
  values: readVec3(view, at + 4),
});

const readKeys = <T>(
  view: DataView,
  at: number,
  count: number,
  read: (at: number) => T,
): { keys: EmitterKey<T>[]; end: number } => {
  const fitting = Math.min(count, MAX_KEYS, Math.max(0, Math.floor((view.byteLength - at) / KEY_SIZE)));
  const keys = Array.from({ length: fitting }, (_, index) => ({
    time: view.getFloat32(at + index * KEY_SIZE, true),
    value: read(at + index * KEY_SIZE + 4),
  }));

  return { keys, end: at + fitting * KEY_SIZE };
};

const readBlend = (shader: Uint8Array): EmitterBlend => {
  const { srcBlend, destBlend, alphaTest } = readW3dShader(shader);

  if (destBlend === 1) {
    return "additive";
  }
  if (srcBlend === 0 && destBlend === 2) {
    return "multiply";
  }
  return destBlend === 0 && alphaTest ? "alphaTest" : "alpha";
};

const readEmitter = (payload: Uint8Array): W3dEmitter | undefined => {
  const emitter: Partial<W3dEmitter> = {
    name: "",
    creationVolume: { shape: "point", values: [0, 0, 0] },
    velocityVolume: { shape: "point", values: [0, 0, 0] },
    outwardVelocity: 0,
    burstSize: 1,
    blend: "additive",
    sheetSide: 1,
    firstFrame: 0,
    colors: [],
    opacities: [],
    sizes: [],
    sizeRandom: 0,
  };
  let hasInfo = false;

  for (const { type, payload: chunk } of readChunks(payload)) {
    const view = createView(chunk);

    if (type === CHUNK.HEADER && chunk.length >= 20) {
      emitter.name = readName(chunk, 4, 16);
    } else if (type === CHUNK.INFO && chunk.length >= INFO_SIZE) {
      hasInfo = true;
      emitter.textureName = readName(chunk, 0, 260);
      emitter.lifetime = view.getFloat32(268, true);
      emitter.emissionRate = view.getFloat32(272, true);
      emitter.maxEmissions = view.getFloat32(276, true);
      emitter.velocity = readVec3(view, 300);
      emitter.acceleration = readVec3(view, 312);
    } else if (type === CHUNK.INFO_V2 && chunk.length >= INFO_V2_SIZE) {
      emitter.burstSize = Math.max(1, view.getUint32(0, true));
      emitter.creationVolume = readVolume(view, 4);
      emitter.velocityVolume = readVolume(view, 4 + VOLUME_SIZE);
      emitter.outwardVelocity = view.getFloat32(4 + VOLUME_SIZE * 2, true);
      emitter.blend = readBlend(chunk.subarray(76, 92));
      emitter.sheetSide = Math.min(MAX_SHEET_SIDE, 2 ** Math.min(4, view.getUint32(96, true)));
    } else if (type === CHUNK.PROPS && chunk.length >= PROPS_HEADER_SIZE) {
      const [colourCount, opacityCount, sizeCount] = [0, 4, 8].map((at) => view.getUint32(at, true));
      const colours = readKeys(view, PROPS_HEADER_SIZE, colourCount, (at) => [
        chunk[at] / 255,
        chunk[at + 1] / 255,
        chunk[at + 2] / 255,
      ] as EmitterVec3);
      const opacities = readKeys(view, colours.end, opacityCount, (at) => view.getFloat32(at, true));
      const sizes = readKeys(view, opacities.end, sizeCount, (at) => view.getFloat32(at, true));

      emitter.colors = colours.keys;
      emitter.opacities = opacities.keys;
      emitter.sizes = sizes.keys;
      emitter.sizeRandom = view.getFloat32(20, true);
    } else if (type === CHUNK.FRAME_KEYFRAMES && chunk.length >= FRAME_HEADER_SIZE + KEY_SIZE) {
      emitter.firstFrame = Math.max(0, Math.floor(view.getFloat32(FRAME_HEADER_SIZE + 4, true)));
    }
  }

  return hasInfo &&
    Number.isFinite(emitter.lifetime) &&
    emitter.lifetime! > 0 &&
    Number.isFinite(emitter.emissionRate)
    ? (emitter as W3dEmitter)
    : undefined;
};

export const readW3dEmitters = (chunks: readonly { type: number; payload: Uint8Array }[]): W3dEmitter[] =>
  chunks.flatMap(({ type, payload }) => {
    if (type !== CHUNK.EMITTER) {
      return [];
    }
    try {
      const emitter = readEmitter(payload);

      return emitter ? [emitter] : [];
    } catch {
      return [];
    }
  });
