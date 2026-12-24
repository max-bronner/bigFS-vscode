import type { ParticleDef } from "../particles/particleDef";
import { BATCH_LIMIT, Random } from "../particles/particleSimulation";
import type { LiveSystem, Particle } from "../particles/particleSimulation";
import type { EmitterKey, EmitterVec3, EmitterVolume, W3dEmitter } from "./w3dEmitters";

export const EMITTER_STEP_HZ = 30;
const MAX_CATCH_UP = 600;

export interface EmitterPlacement {
  origin: EmitterVec3;
  turn(vector: EmitterVec3): EmitterVec3;
}

export interface EmitterPlayer {
  readonly systems: LiveSystem[];
  readonly definitions: ReadonlyMap<string, ParticleDef>;
  readonly frame: number;
  restart(): void;
  stepTo(seconds: number, place: (index: number) => EmitterPlacement): void;
}

const SHADERS: Record<W3dEmitter["blend"], string> = {
  additive: "ADDITIVE",
  alpha: "ALPHA",
  multiply: "MULTIPLY",
  alphaTest: "ALPHA_TEST",
};

const ZERO_RANGE = { low: 0, high: 0 };
const ONE_RANGE = { low: 1, high: 1 };

export const getEmitterSystemName = (index: number, emitter: W3dEmitter): string => `w3d:${index}:${emitter.name}`;

export const createEmitterDefinition = (index: number, emitter: W3dEmitter): ParticleDef => ({
  name: getEmitterSystemName(index, emitter),
  form: "block",
  particleName: emitter.textureName || undefined,
  shader: SHADERS[emitter.blend],
  type: "PARTICLE",
  lifetime: { low: emitter.lifetime * EMITTER_STEP_HZ, high: emitter.lifetime * EMITTER_STEP_HZ },
  systemLifetime: 0,
  initialDelay: ZERO_RANGE,
  burstCount: { low: emitter.burstSize, high: emitter.burstSize },
  burstDelay: ZERO_RANGE,
  size: ZERO_RANGE,
  startSizeRate: ZERO_RANGE,
  oneShot: false,
  groundAligned: false,
  upTowardsEmitter: false,
  volume: { type: "point" },
  velocity: { type: "ortho", x: ZERO_RANGE, y: ZERO_RANGE, z: ZERO_RANGE },
  gravity: 0,
  drift: [0, 0, 0],
  velocityDamping: ZERO_RANGE,
  attachToBone: false,
  sizeRate: ZERO_RANGE,
  sizeRateDamping: ONE_RANGE,
  angleZ: ZERO_RANGE,
  angularRateZ: ZERO_RANGE,
  angularDamping: ONE_RANGE,
  colors: [],
  alphas: [],
  hasAlphaBlock: emitter.opacities.length > 0,
  colorScale: ZERO_RANGE,
  flipbook:
    emitter.sheetSide > 1
      ? { totalFrames: emitter.sheetSide ** 2, framesPerRow: emitter.sheetSide, speed: 0 }
      : undefined,
  slavePosOffset: [0, 0, 0],
});

export const sampleEmitterCurve = <T>(
  keys: readonly EmitterKey<T>[],
  seconds: number,
  fallback: T,
  mix: (from: T, to: T, along: number) => T,
): T => {
  if (!keys.length) {
    return fallback;
  }
  if (seconds <= keys[0].time) {
    return keys[0].value;
  }
  for (let at = 1; at < keys.length; at++) {
    if (seconds <= keys[at].time) {
      const span = keys[at].time - keys[at - 1].time;

      return span > 0 ? mix(keys[at - 1].value, keys[at].value, (seconds - keys[at - 1].time) / span) : keys[at].value;
    }
  }
  return keys[keys.length - 1].value;
};

const mixNumber = (from: number, to: number, along: number) => from + (to - from) * along;
const mixColour = (from: EmitterVec3, to: EmitterVec3, along: number): EmitterVec3 => [
  mixNumber(from[0], to[0], along),
  mixNumber(from[1], to[1], along),
  mixNumber(from[2], to[2], along),
];

const rollVolume = (volume: EmitterVolume, random: Random): EmitterVec3 => {
  const [a, b, c] = volume.values;

  switch (volume.shape) {
    case "box":
      return [a * random.signed(), b * random.signed(), c * random.signed()];
    case "sphere":
    case "hollowSphere": {
      const [x, y, z] = random.nextDirection();
      const radius = volume.shape === "sphere" ? a * Math.cbrt(random.nextUnit()) : a;

      return [x * radius, y * radius, z * radius];
    }
    default:
      return [0, 0, 0];
  }
};

const normalise = ([x, y, z]: EmitterVec3): EmitterVec3 => {
  const size = Math.hypot(x, y, z);

  return size > 1e-9 ? [x / size, y / size, z / size] : [0, 0, 0];
};

interface ParticleExtras {
  sizeOffset: number;
}

const createLiveSystem = (index: number, emitter: W3dEmitter): LiveSystem => ({
  id: index + 1,
  name: getEmitterSystemName(index, emitter),
  origin: [0, 0, 0],
  previousOrigin: [0, 0, 0],
  turn: 0,
  delayLeft: 0,
  burstLeft: 0,
  systemLifetime: 0,
  age: 0,
  isEmitting: true,
  driven: false,
  depth: 0,
  sizeBonus: 0,
  cylinderRadius: 0,
  wind: { angle: 0, change: 1, start: 0, end: 0, angleChange: 0 },
  particles: [],
  dropped: 0,
});

export const createEmitterPlayer = (emitters: readonly W3dEmitter[], seed = 7): EmitterPlayer => {
  const definitions = new Map(
    emitters.map((emitter, index) => [getEmitterSystemName(index, emitter), createEmitterDefinition(index, emitter)]),
  );
  const extras = new WeakMap<Particle, ParticleExtras>();
  const systems: LiveSystem[] = [];
  let random = new Random(seed);
  let owed: number[] = [];
  let emitted: number[] = [];
  let frame = 0;

  const restart = () => {
    random = new Random(seed);
    frame = 0;
    owed = emitters.map(() => 0);
    emitted = emitters.map(() => 0);
    systems.length = 0;
    systems.push(...emitters.map((emitter, index) => createLiveSystem(index, emitter)));
  };

  const sampleLook = (emitter: W3dEmitter, particle: Particle, seconds: number) => {
    const extra = extras.get(particle);

    particle.size = Math.max(0, sampleEmitterCurve(emitter.sizes, seconds, 1, mixNumber) + (extra?.sizeOffset ?? 0));
    particle.color = [...sampleEmitterCurve(emitter.colors, seconds, [1, 1, 1] as EmitterVec3, mixColour)];
    particle.alpha = Math.max(0, Math.min(1, sampleEmitterCurve(emitter.opacities, seconds, 1, mixNumber)));
  };

  const birth = (emitter: W3dEmitter, system: LiveSystem, place: EmitterPlacement) => {
    const local = rollVolume(emitter.creationVolume, random);
    const away = normalise(local);
    const push = rollVolume(emitter.velocityVolume, random);
    const velocity = place.turn([
      emitter.velocity[0] + push[0] + away[0] * emitter.outwardVelocity,
      emitter.velocity[1] + push[1] + away[1] * emitter.outwardVelocity,
      emitter.velocity[2] + push[2] + away[2] * emitter.outwardVelocity,
    ]);
    const offset = place.turn(local);
    const position: EmitterVec3 = [
      place.origin[0] + offset[0],
      place.origin[1] + offset[1],
      place.origin[2] + offset[2],
    ];
    const particle: Particle = {
      position,
      previous: [...position],
      velocity,
      emitter: [...place.origin],
      size: 0,
      previousSize: 0,
      sizeRate: 0,
      sizeRateDamping: 1,
      angle: 0,
      previousAngle: 0,
      angularRate: 0,
      angularDamping: 1,
      velocityDamping: 1,
      age: 0,
      lifetime: emitter.lifetime * EMITTER_STEP_HZ,
      color: [1, 1, 1],
      previousColor: [1, 1, 1],
      colorRate: [0, 0, 0],
      colorSlot: 0,
      colorValues: [],
      alpha: 1,
      previousAlpha: 1,
      alphaRate: 0,
      alphaSlot: 0,
      alphaValues: [],
      windJitter: 0,
      sheetStart: emitter.firstFrame,
      hasCollided: false,
    };

    extras.set(particle, { sizeOffset: emitter.sizeRandom * random.signed() });
    sampleLook(emitter, particle, 0);
    particle.previousSize = particle.size;
    particle.previousColor = [...particle.color];
    particle.previousAlpha = particle.alpha;
    system.particles.push(particle);
  };

  const step = (place: (index: number) => EmitterPlacement) => {
    frame++;
    emitters.forEach((emitter, index) => {
      const system = systems[index];
      const placement = place(index);
      const acceleration = placement.turn(emitter.acceleration);
      const dt = 1 / EMITTER_STEP_HZ;

      system.previousOrigin = system.origin;
      system.origin = [...placement.origin];
      system.age++;

      system.particles = system.particles.filter((particle) => {
        particle.previous = [...particle.position];
        particle.previousSize = particle.size;
        particle.previousColor = [...particle.color];
        particle.previousAlpha = particle.alpha;
        for (let axis = 0; axis < 3; axis++) {
          particle.velocity[axis] += acceleration[axis] * dt;
          particle.position[axis] += particle.velocity[axis] * dt;
        }
        particle.age++;
        if (particle.age > particle.lifetime) {
          return false;
        }
        sampleLook(emitter, particle, particle.age / EMITTER_STEP_HZ);
        return true;
      });

      if (emitter.maxEmissions > 0 && emitted[index] >= emitter.maxEmissions) {
        return;
      }
      owed[index] += emitter.emissionRate * dt;
      while (owed[index] >= 1) {
        owed[index]--;
        emitted[index]++;
        for (let count = 0; count < emitter.burstSize; count++) {
          if (system.particles.length >= BATCH_LIMIT) {
            system.dropped++;
            continue;
          }
          birth(emitter, system, placement);
        }
        if (emitter.maxEmissions > 0 && emitted[index] >= emitter.maxEmissions) {
          owed[index] = 0;
        }
      }
    });
  };

  restart();

  return {
    systems,
    definitions,
    get frame() {
      return frame;
    },
    restart,
    stepTo: (seconds, place) => {
      const due = Math.floor(seconds * EMITTER_STEP_HZ);

      if (due < frame) {
        restart();
      }
      if (due - frame > MAX_CATCH_UP) {
        frame = due - MAX_CATCH_UP;
      }
      while (frame < due) {
        step(place);
      }
    },
  };
};
