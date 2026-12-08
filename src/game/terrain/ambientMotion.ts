import type { W3dSurface } from '../../formats/w3d/w3dMaterialTypes';
import { IDENTITY_UV_TRANSFORM, sampleUvTransform, type UvTransform } from '../../formats/w3d/w3dUvMapper';
import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import { poseAt } from '../../formats/w3d/w3dPose';
import type { SceneSkeleton } from '../../formats/w3d/w3dScene';
import { toBoneMatrix } from '../../formats/w3d/w3dSkin';

export const getSurfaceUvTransforms = (
  surface: Pick<W3dSurface, 'mappers'>,
  seconds: number,
): [UvTransform, UvTransform] => {
  const sample = (stage: 0 | 1) => {
    const mapper = surface.mappers?.[stage];

    return mapper ? sampleUvTransform(mapper, seconds) : IDENTITY_UV_TRANSFORM;
  };

  return [sample(0), sample(1)];
};

export interface Breeze {
  direction: number;
  intensity: number;
  lean: number;
  period: number;
  randomness: number;
}

export const GENERALS_BREEZE: Breeze = {
  direction: Math.PI / 3,
  intensity: (0.07 * Math.PI) / 4,
  lean: (0.07 * Math.PI) / 4,
  period: 5,
  randomness: 0.2,
};

export const SWAY_TYPES = 10;

const MASK_64 = (1n << 64n) - 1n;

const mix = (value: bigint): bigint => {
  let z = (value + 0x9e3779b97f4a7c15n) & MASK_64;

  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK_64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK_64;
  return z ^ (z >> 31n);
};

const getJitter = (kind: number, stream: number): number =>
  (Number(mix(BigInt(kind * 2 + stream + 1)) >> 40n) / 16_777_216) * 2 - 1;

const JITTERS = Array.from({ length: SWAY_TYPES }, (_, kind) => [getJitter(kind, 0), getJitter(kind, 1)] as const);

export const getSwayOffsets = (breeze: Breeze, seconds: number): Float32Array => {
  const out = new Float32Array((SWAY_TYPES + 1) * 3);

  if (!Number.isFinite(seconds) || !Number.isFinite(breeze.period) || breeze.period <= 0) {
    return out;
  }

  const [x, y] = [Math.sin(breeze.direction), Math.cos(breeze.direction)];
  const delta = Math.min(Math.max(breeze.randomness, 0), 1) * 0.5;

  JITTERS.forEach(([rateJitter, sizeJitter], kind) => {
    const rate = Math.max(1 + delta * rateJitter, 0);
    const size = 1 + delta * sizeJitter;
    const angle = breeze.lean + breeze.intensity * Math.cos((Math.PI * 2 * seconds * rate) / breeze.period);

    out.set([x * Math.sin(angle) * size, y * Math.sin(angle) * size, (Math.cos(angle) - 1) * size], (kind + 1) * 3);
  });
  return out;
};

const I64_LIMIT = 2 ** 63;

const quantise = (value: number): bigint => {
  if (!Number.isFinite(value)) {
    return 0n;
  }

  const rounded = Math.sign(value) * Math.round(Math.abs(value));
  const clamped = Math.min(Math.max(rounded, -I64_LIMIT), I64_LIMIT - 1024);

  return BigInt.asUintN(64, BigInt(clamped));
};

export const getSwayType = (x: number, y: number): number => Number(mix(mix(quantise(x)) ^ quantise(y)) % 10n) + 1;

export type AnimationMode = 'LOOP' | 'ONCE' | 'ONCE_BACKWARDS' | 'LOOP_BACKWARDS' | 'PING_PONG' | 'MANUAL';

const MODES: readonly AnimationMode[] = ['LOOP', 'ONCE', 'ONCE_BACKWARDS', 'LOOP_BACKWARDS', 'PING_PONG', 'MANUAL'];

export const parseAnimationMode = (text: string | undefined): AnimationMode | undefined =>
  MODES.find((mode) => mode === text?.trim().toUpperCase());

export interface AnimationStart {
  startsAtFirst: boolean;
  startsAtLast: boolean;
}

export const getStartFrame = (mode: AnimationMode, flags: AnimationStart, frameCount: number): number => {
  const last = Math.max(frameCount, 1) - 1;

  if (flags.startsAtFirst) {
    return 0;
  }
  if (flags.startsAtLast) {
    return last;
  }
  return mode === 'ONCE_BACKWARDS' || mode === 'LOOP_BACKWARDS' ? last : 0;
};

const wrap = (value: number, period: number) => {
  if (!(period > 0) || !Number.isFinite(period) || !Number.isFinite(value)) {
    return 0;
  }

  const out = value - Math.floor(value / period) * period;

  return out < period ? out : 0;
};

export const getIdleFrame = (
  mode: AnimationMode,
  frameCount: number,
  frameRate: number,
  start: number,
  seconds: number,
): number => {
  const last = Math.max(frameCount, 1) - 1;
  const from = Number.isFinite(start) ? Math.min(Math.max(start, 0), last) : 0;
  const advanced = seconds * frameRate;

  if (last <= 0 || !Number.isFinite(advanced) || mode === 'MANUAL') {
    return from;
  }

  const frame = {
    ONCE: () => from + wrap(advanced, last - from),
    ONCE_BACKWARDS: () => from - wrap(advanced, from),
    LOOP: () => wrap(from + advanced, last),
    LOOP_BACKWARDS: () => wrap(from - advanced, last),
    PING_PONG: () => {
      const phase = wrap(from + advanced, last * 2);

      return phase <= last ? phase : last * 2 - phase;
    },
  }[mode]();

  return Number.isFinite(frame) ? Math.min(Math.max(frame, 0), last) : from;
};

export const listMovingBones = (parents: readonly number[], driven: Iterable<number>): boolean[] => {
  const moves = parents.map(() => false);

  for (const bone of driven) {
    if (bone > 0 && bone < moves.length) {
      moves[bone] = true;
    }
  }
  parents.forEach((parent, bone) => {
    if (parent >= 0 && parent < bone && moves[parent]) {
      moves[bone] = true;
    }
  });
  return moves;
};

export const MAX_POSED_BONES = 64;

export const BONE_FLOATS = 12;

export interface IdleRig {
  skeleton: SceneSkeleton;
  animation: W3dAnimation;
  slots: Uint8Array;
  bones: number[];
  unbinds: Float64Array[];
}

const invertRigid = (m: Float64Array): Float64Array => {
  const out = Float64Array.from([m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1]);

  for (let row = 0; row < 3; row++) {
    out[12 + row] = -(out[row] * m[12] + out[4 + row] * m[13] + out[8 + row] * m[14]);
  }
  return out;
};

const multiplyRowsInto = (a: Float64Array, b: Float64Array, out: Float32Array, at: number) => {
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 4; column++) {
      out[at + row * 4 + column] =
        a[row] * b[column * 4] +
        a[4 + row] * b[column * 4 + 1] +
        a[8 + row] * b[column * 4 + 2] +
        a[12 + row] * b[column * 4 + 3];
    }
  }
};

const IDENTITY_ROWS = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

export const createIdleRig = (skeleton: SceneSkeleton, animation: W3dAnimation): IdleRig | undefined => {
  const moving = listMovingBones(skeleton.parents, animation.channels.map((channel) => channel.pivot));
  const bones = moving.flatMap((moves, bone) => (moves ? [bone] : []));

  if (!bones.length || bones.length >= MAX_POSED_BONES) {
    return undefined;
  }

  const slots = new Uint8Array(skeleton.parents.length);
  const bind = poseAt(skeleton);

  bones.forEach((bone, at) => {
    slots[bone] = at + 1;
  });
  return {
    skeleton,
    animation,
    slots,
    bones,
    unbinds: bones.map((bone) => invertRigid(toBoneMatrix(bind.world[bone].t, bind.world[bone].q))),
  };
};

export const writeBonePalette = (rig: IdleRig, frame: number, out: Float32Array): void => {
  const pose = poseAt(rig.skeleton, rig.animation, frame);

  out.set(IDENTITY_ROWS);
  rig.bones.forEach((bone, at) => {
    const posed = pose.world[bone];

    multiplyRowsInto(toBoneMatrix(posed.t, posed.q), rig.unbinds[at], out, (at + 1) * BONE_FLOATS);
  });
};

const REACH_SAMPLES = 32;

export const getIdleReach = (rig: IdleRig, bounds: { min: readonly number[]; max: readonly number[] }): number => {
  const palette = new Float32Array(MAX_POSED_BONES * BONE_FLOATS);
  const last = Math.max(rig.animation.frameCount - 1, 0);
  let reach = 0;

  for (let sample = 0; sample <= REACH_SAMPLES; sample++) {
    writeBonePalette(rig, (last * sample) / REACH_SAMPLES, palette);
    for (let slot = 0; slot <= rig.bones.length; slot++) {
      const m = palette.subarray(slot * BONE_FLOATS, slot * BONE_FLOATS + BONE_FLOATS);

      for (let corner = 0; corner < 8; corner++) {
        const [x, y, z] = [0, 1, 2].map((axis) => ((corner >> axis) & 1 ? bounds.max[axis] : bounds.min[axis]));

        reach = Math.max(
          reach,
          Math.hypot(
            m[0] * x + m[1] * y + m[2] * z + m[3],
            m[4] * x + m[5] * y + m[6] * z + m[7],
            m[8] * x + m[9] * y + m[10] * z + m[11],
          ),
        );
      }
    }
  }
  return reach;
};
