import { normalize } from '../../core/vec3';
import type { ParticleDef } from '../../formats/particles/particleDef';
import { ParticleWorld, STEP_HZ } from '../../formats/particles/particleSimulation';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import { createParticleRenderer } from '../shared/createParticleRenderer';
import type { CameraBasis } from '../shared/orbitBasis';
import { getFrustumPlanes, isBoxVisible } from './frustum';
import type { PlacedParticles } from './objectPass';
import type { SceneFrame, TerrainScenePass } from './terrainFrame';

export const PARTICLE_REACH = 1600;
export const MAX_SHOWN_SYSTEMS = 64;
export const PARTICLE_BUDGET = 6000;
const SYSTEM_RADIUS = 40;
const KEEP_REACH = 1.15;
const MAX_STEPS = 8;

export interface ObjectParticleHost {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  listParticles(): readonly PlacedParticles[];
  findSystem(name: string): ParticleDef | undefined;
  requestSystems(names: string[]): void;
  getTextures(): Record<string, string | null>;
  onChange(): void;
}

export interface ObjectParticleStats {
  attachments: number;
  shown: number;
  systems: number;
  particles: number;
  steps: number;
  stepMs: number;
  drawMs: number;
}

export interface ObjectParticlePass extends TerrainScenePass {
  readonly stats: ObjectParticleStats;
}

const keyParticles = (particles: readonly PlacedParticles[]): string[] => {
  const seen = new Map<number, number>();

  return particles.map(({ index }) => {
    const ordinal = seen.get(index) ?? 0;

    seen.set(index, ordinal + 1);
    return `${index}:${ordinal}`;
  });
};

export const selectShownParticles = (
  particles: readonly PlacedParticles[],
  eye: Vec3,
  planes: readonly number[][],
  isRunning: (at: number) => boolean,
  reach = PARTICLE_REACH,
  max = MAX_SHOWN_SYSTEMS,
): number[] => {
  const candidates: { at: number; distance: number }[] = [];

  particles.forEach(({ origin: [x, y, z] }, at) => {
    const distance = Math.hypot(x - eye[0], y - eye[1], z - eye[2]);

    if (
      distance <= reach * (isRunning(at) ? KEEP_REACH : 1) &&
      isBoxVisible(planes as number[][], [x - SYSTEM_RADIUS, y - SYSTEM_RADIUS, z - SYSTEM_RADIUS, x + SYSTEM_RADIUS, y + SYSTEM_RADIUS, z + SYSTEM_RADIUS * 2])
    ) {
      candidates.push({ at, distance });
    }
  });
  return candidates
    .sort((a, b) => a.distance - b.distance)
    .slice(0, Math.max(0, max))
    .map(({ at }) => at);
};

const LEAST_BEAT = 60;

const keepsBeat = ({ burstDelay, initialDelay, systemLifetime }: Pick<ParticleDef, 'burstDelay' | 'initialDelay' | 'systemLifetime'>): boolean =>
  burstDelay.low >= LEAST_BEAT && burstDelay.low === burstDelay.high && initialDelay.low === initialDelay.high && !(systemLifetime > 0);

export const getJoinDelay = (def: Pick<ParticleDef, 'burstDelay' | 'initialDelay' | 'systemLifetime'>, frame: number): number => {
  const beat = def.burstDelay.low;

  return keepsBeat(def) ? (beat - (Math.max(0, Math.round(frame)) % beat)) % beat : 0;
};

const readBasis = (m: Float32Array, eye: Vec3): CameraBasis => ({
  eye,
  right: normalize([m[0], m[4], m[8]]),
  up: normalize([m[1], m[5], m[9]]),
  forward: normalize([m[3], m[7], m[11]]),
});

export const createObjectParticlePass = (host: ObjectParticleHost): ObjectParticlePass => {
  const { gl } = host;
  const glOne = gl as unknown as WebGLRenderingContext;
  const world = new ParticleWorld({ findSystem: host.findSystem, findFxList: () => undefined }, 7);
  const renderer = createParticleRenderer(glOne, host.canvas, host.findSystem, host.onChange);
  const stats: ObjectParticleStats = { attachments: 0, shown: 0, systems: 0, particles: 0, steps: 0, stepMs: 0, drawMs: 0 };
  const running = new Map<string, number>();
  const requested = new Set<string>();
  let worldStart: number | undefined;
  let lastSeconds: number | undefined;
  let loadedTextures = -1;
  let listed: readonly PlacedParticles[] = [];
  let keys: string[] = [];

  const updateShown = (frame: SceneFrame) => {
    const particles = host.listParticles();

    if (particles !== listed) {
      listed = particles;
      keys = keyParticles(particles);
    }

    const shown = selectShownParticles(particles, frame.eye as Vec3, getFrustumPlanes(frame.viewProjection), (at) => running.has(keys[at]));
    const wanted = new Set(shown.map((at) => keys[at]));
    const missing = new Set<string>();

    for (const [key, id] of running) {
      if (!wanted.has(key)) {
        world.stop(id);
        running.delete(key);
      }
    }
    for (const at of shown) {
      const { system, origin, turn } = particles[at];
      const id = running.get(keys[at]);

      if (id !== undefined) {
        world.setOrigin(id, origin);
        world.setTurn(id, turn);
        continue;
      }
      const def = host.findSystem(system);

      if (!def) {
        if (!requested.has(system.toLowerCase())) {
          missing.add(system);
        }
        continue;
      }
      if (world.liveParticles >= PARTICLE_BUDGET) {
        continue;
      }

      const started = world.spawn(system, origin, getJoinDelay(def, frame.seconds * STEP_HZ));

      if (started !== undefined) {
        world.setTurn(started, turn);
        running.set(keys[at], started);
      }
    }
    if (missing.size) {
      missing.forEach((name) => requested.add(name.toLowerCase()));
      host.requestSystems([...missing]);
    }
    stats.attachments = particles.length;
    stats.shown = running.size;
  };

  const pass: ObjectParticlePass = {
    stats,
    update(clock) {
      const isMoving = clock !== lastSeconds;

      lastSeconds = clock;
      worldStart ??= clock;

      const due = Math.floor((clock - worldStart) * STEP_HZ);
      const started = performance.now();

      for (stats.steps = 0; world.frame < due && stats.steps < MAX_STEPS; stats.steps++) {
        world.step();
      }
      stats.stepMs = performance.now() - started;
      if (world.frame < due) {
        worldStart = clock - world.frame / STEP_HZ;
        keys.forEach((key, at) => {
          const id = running.get(key);
          const def = id === undefined ? undefined : host.findSystem(listed[at].system);

          if (def && keepsBeat(def)) {
            world.stop(id!);
            running.delete(key);
          }
        });
      }
      stats.systems = world.systems.length;
      stats.particles = world.liveParticles;
      return isMoving && world.systems.length > 0;
    },
    drawTransparent(frame) {
      if (frame.isMirror) {
        return;
      }

      const started = performance.now();

      updateShown(frame);
      stats.drawMs = 0;
      if (!renderer || !world.systems.length) {
        return;
      }

      const textures = host.getTextures();
      const textureCount = Object.keys(textures).length;

      if (textureCount !== loadedTextures) {
        loadedTextures = textureCount;
        renderer.loadTextures(textures);
      }

      gl.bindVertexArray(null);
      renderer.draw(world.systems, frame.viewProjection, readBasis(frame.viewProjection, frame.eye as Vec3), 1);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.enable(gl.DEPTH_TEST);
      stats.drawMs = performance.now() - started;
    },
    dispose() {
      renderer?.dispose();
      world.clear();
      running.clear();
    },
  };

  return pass;
};
