import { ParticleWorld, STEP_HZ } from '../../formats/particles/particleSimulation';
import { poseAt } from '../../formats/w3d/w3dPose';
import type { Pose, Vec3 } from '../../formats/w3d/w3dPose';
import type { ModelScene, SceneSkeleton } from '../../formats/w3d/w3dScene';
import {
  findPhaseAt,
  listPhaseClips,
  planAbility,
} from '../../game/objects/abilityPlan';
import type { AbilityPlanSources, PlannedEffect } from '../../game/objects/abilityPlan';
import { getClipRateScale } from '../../game/objects/clipRate';
import { toConditionsKey } from '../../game/objects/conditionsKey';
import { findBodyDraw, wearsNoModel } from '../../game/objects/drawStates';
import type { ComposedPart, ObjectComposition } from '../../game/objects/objectComposition';
import {
  getPlacedBonePoint,
  invertAffine,
  multiplyMatrices,
  placePart,
} from '../../game/objects/placeComposedParts';
import type { Matrix4, PlacedModel } from '../../game/objects/placeComposedParts';
import { getPointOnArc } from '../../game/objects/projectileArc';
import { createModelRenderer } from '../shared/modelRenderer';
import type { ModelRenderer } from '../shared/modelRenderer';
import { createParticleRenderer } from '../shared/createParticleRenderer';
import { createRendererPool } from './rendererPool';
import type { CameraBasis } from '../shared/orbitBasis';
import { getClipFrame, getClipSeconds } from '../shared/viewer/clipTiming';
import { advanceOrders, getUnitCombat, listActionConditions } from './playgroundOrders';
import { SHAPE_VERTEX_FLOATS, addDummy, addGroundCircle, addStreak } from './playgroundShapes';
import {
  findClip,
  findComposition,
  findModel,
  findTemplate,
  playground,
} from './playgroundStore';
import type { PlaygroundInstance } from './playgroundStore';
import { bindFrameBlock } from './terrainFrame';
import type { SceneFrame, TerrainScenePass } from './terrainFrame';
import { FRAME_BLOCK, createProgram } from './terrainShaders';

export interface PlaygroundPassHost {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  onChange(): void;
  isFrozen?(): boolean;
  isFaded?(): boolean;
  isHidden?(): boolean;
  groundHeight(x: number, y: number): number;
  listLiving?(): readonly PlaygroundInstance[];
  advanceLiving?(now: number, seconds: number): boolean;
}

export interface PlaygroundPass extends TerrainScenePass {
  fireEffect(name: string, list: boolean, at: Vec3): void;
  stopInstance(id: number, isRemoved?: boolean): void;
  readonly stats: PlaygroundStats;
}

export interface PlaygroundStats {
  instances: number;
  partsDrawn: number;
  playing: number;
  systems: number;
  particles: number;
  models: number;
  ordered: number;
  projectiles: number;
  ghost: boolean;
  circles: number;
  conditions: Record<number, string>;
  clipRates: Record<number, { speed: number; scale: number }>;
}

interface Attached {
  id: number;
  instance: number;
  bone?: string;
  offset?: Vec3;
  stopsAt?: number;
}

interface InstanceLook {
  key: string;
  composition: ObjectComposition;
  generation: number;
  since: Map<string, number>;
  shots: number;
}

interface TimedLook {
  composition: { parts: readonly Pick<ComposedPart, 'id' | 'animation'>[] };
  since: ReadonlyMap<string, number>;
  shots: number;
}

export const getPartStarts = (
  parts: readonly Pick<ComposedPart, 'id' | 'animation'>[],
  last: TimedLook | undefined,
  shots: number,
  clock: number,
): Map<string, number> => {
  const isSameShot = last?.shots === shots;

  return new Map(
    parts.map((part) => {
      const before = last?.composition.parts.find((each) => each.id === part.id);
      const started = isSameShot && before && before.animation === part.animation ? last.since.get(part.id) : undefined;

      return [part.id, started ?? clock];
    }),
  );
};

interface Drawn {
  user: number;
  template: string;
  matrix: Matrix4;
  houseColour: Vec3 | null;
  conditions: string[];
  shared: string[];
  shots: number;
  playsOnce: boolean;
  speed: number;
  weaponCycle: number;
  fade?: number;
  tint?: Vec3;
}

const ORDER_LOOKS = [['MOVING'], ['TURN_LEFT'], ['TURN_RIGHT'], ['ATTACKING']];
const MAX_STEPS = 8;
const MAX_SYSTEMS = 512;
const MAX_POSES = 1024;
const GHOST_USER = -1;
const FIRST_PROJECTILE_USER = -2;
const GHOST_FADE = 0.5;
const EDIT_FADE = 0.35;
const BLOCKED_TINT: Vec3 = [1.6, 0.35, 0.3];
const HIT_TINT: Vec3 = [1.7, 1.5, 1.4];
const NEUTRAL_CIRCLE: Vec3 = [0.9, 0.9, 0.9];
const MAX_SHAPE_FLOATS = (64 + 64) * 40 * 6 * 7 * 3;

const SHAPE_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec4 aColor;
${FRAME_BLOCK}
out vec4 vColor;
void main() {
  vColor = aColor;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;
const SHAPE_FRAGMENT = `#version 300 es
precision mediump float;
in vec4 vColor;
out vec4 outColor;
void main() {
  outColor = vColor;
}`;

const toInstanceMatrix = ({ position: [x, y, z], angle }: { position: Vec3; angle: number }): Matrix4 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, x, y, z, 1];
};

const toFlightMatrix = ([x, y, z]: Vec3, direction: Vec3): Matrix4 => {
  const forward = normalize(direction);
  const side = normalize([-forward[1], forward[0], 0].every((axis) => axis === 0) ? [0, 1, 0] : [-forward[1], forward[0], 0]);
  const up: Vec3 = [
    forward[1] * side[2] - forward[2] * side[1],
    forward[2] * side[0] - forward[0] * side[2],
    forward[0] * side[1] - forward[1] * side[0],
  ];

  return [...forward, 0, ...side, 0, ...up, 0, x, y, z, 1];
};

const toLocalDirection = (inverse: Matrix4, [x, y, z]: Vec3): Vec3 => {
  const local: Vec3 = [
    inverse[0] * x + inverse[4] * y + inverse[8] * z,
    inverse[1] * x + inverse[5] * y + inverse[9] * z,
    inverse[2] * x + inverse[6] * y + inverse[10] * z,
  ];
  const length = Math.hypot(...local) || 1;

  return local.map((axis) => axis / length) as Vec3;
};

const toLocalPlane = (m: Matrix4, [nx, ny, nz, d]: readonly number[]): number[] => [
  m[0] * nx + m[1] * ny + m[2] * nz,
  m[4] * nx + m[5] * ny + m[6] * nz,
  m[8] * nx + m[9] * ny + m[10] * nz,
  m[12] * nx + m[13] * ny + m[14] * nz + d,
];

const toLocalPoint = (inverse: Matrix4, [x, y, z]: Vec3): Vec3 => [
  inverse[0] * x + inverse[4] * y + inverse[8] * z + inverse[12],
  inverse[1] * x + inverse[5] * y + inverse[9] * z + inverse[13],
  inverse[2] * x + inverse[6] * y + inverse[10] * z + inverse[14],
];

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(...v) || 1;

  return [v[0] / length, v[1] / length, v[2] / length];
}

const readBasis = (m: Float32Array, eye: Vec3): CameraBasis => ({
  eye,
  right: normalize([m[0], m[4], m[8]]),
  up: normalize([m[1], m[5], m[9]]),
  forward: normalize([m[3], m[7], m[11]]),
});

const modelKeys = new WeakMap<ComposedPart, string>();

const getModelKey = (part: ComposedPart) => {
  let key = modelKeys.get(part);

  if (key === undefined) {
    key = `${part.model ?? ''}|${part.textures ? JSON.stringify(part.textures) : ''}`.toLowerCase();
    modelKeys.set(part, key);
  }
  return key;
};

export const createPlaygroundPass = (host: PlaygroundPassHost): PlaygroundPass => {
  const { gl } = host;
  const glOne = gl as unknown as WebGLRenderingContext;
  const renderers = createRendererPool<ModelRenderer, ModelScene, Pose>((scene) => {
    const renderer = createModelRenderer(glOne, host.onChange);

    renderer.setModel(scene);
    return renderer;
  });
  const poses = new Map<string, Pose>();
  const placed = new Map<string | undefined, PlacedModel>();
  const looks = new Map<number, InstanceLook>();
  const placedParts = new Map<number, Map<string, PlacedModel>>();
  const projectileUsers = new Map<string, number>();
  let nextProjectileUser = FIRST_PROJECTILE_USER;
  const world = new ParticleWorld(
    {
      findSystem: (name) => playground.library.systems.get(name.toLowerCase()),
      findFxList: (name) => playground.library.fxLists.get(name.toLowerCase()),
    },
    11,
  );
  const particles = createParticleRenderer(
    glOne,
    host.canvas,
    (name) => playground.library.systems.get(name.toLowerCase()),
    host.onChange,
  );
  const shapeProgram = createProgram(gl, SHAPE_VERTEX, SHAPE_FRAGMENT);
  const shapeVao = gl.createVertexArray()!;
  const shapeBuffer = gl.createBuffer()!;
  const stats: PlaygroundStats = {
    instances: 0,
    partsDrawn: 0,
    playing: 0,
    systems: 0,
    particles: 0,
    models: 0,
    ordered: 0,
    projectiles: 0,
    ghost: false,
    circles: 0,
    conditions: {},
    clipRates: {},
  };
  let attached: Attached[] = [];
  let worldStart: number | undefined;
  let clock = 0;
  let ordersClock: number | undefined;
  let loadedTextures = 0;
  let posesGeneration = playground.generation;
  const preloaded = new Set<string>();

  bindFrameBlock(gl, shapeProgram);
  gl.bindVertexArray(shapeVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, SHAPE_VERTEX_FLOATS * 4, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, SHAPE_VERTEX_FLOATS * 4, 12);
  gl.bindVertexArray(null);

  playground.instances.forEach((instance) => {
    instance.playing = undefined;
    instance.order = undefined;
    instance.action = undefined;
    instance.weaponClock = undefined;
    instance.hitUntil = undefined;
  });
  playground.projectiles = [];

  const sources: AbilityPlanSources = {
    getClip: (name) => {
      const clip = findClip(name);

      return clip ? { seconds: getClipSeconds(clip.animation), frameRate: clip.animation.frameRate } : undefined;
    },
    findSystem: (name) => playground.library.systems.get(name.toLowerCase()),
    findFxList: (name) => playground.library.fxLists.get(name.toLowerCase()),
  };

  const getConditions = (instance: PlaygroundInstance): string[] => {
    const { playing } = instance;
    const own =
      playing?.plan && playing.start !== undefined
        ? (findPhaseAt(playing.plan.phases, clock - playing.start)?.conditions ?? instance.conditions)
        : instance.conditions;

    return [...own, ...listActionConditions(instance.action)];
  };

  const getLook = (drawn: Drawn): InstanceLook | undefined => {
    const key = `${drawn.template.toLowerCase()}|${toConditionsKey(drawn.conditions)}|${toConditionsKey(drawn.shared)}`;
    const last = looks.get(drawn.user);

    if (last?.key === key && last.generation === playground.generation) {
      if (last.shots !== drawn.shots) {
        last.since = getPartStarts(last.composition.parts, last, drawn.shots, clock);
        last.shots = drawn.shots;
      }
      return last;
    }

    const composition = findComposition(drawn.template, drawn.conditions, drawn.shared);

    if (!composition) {
      return last;
    }

    const since = getPartStarts(composition.parts, last, drawn.shots, clock);

    const look = { key, composition, generation: playground.generation, since, shots: drawn.shots };

    looks.set(drawn.user, look);
    renderers.release(drawn.user);
    return look;
  };

  const startSystems = (instance: PlaygroundInstance, effect: Pick<PlannedEffect, 'kind' | 'name' | 'bone' | 'offset'>, stopsAt?: number) => {
    if (world.systems.length >= MAX_SYSTEMS) {
      return [];
    }

    const origin = getEffectOrigin(instance, effect) ?? instance.position;
    const ids = (effect.kind === 'fxList' ? world.fire(effect.name, origin) : [world.spawn(effect.name, origin)]).filter(
      (id): id is number => id !== undefined,
    );

    attached.push(...ids.map((id) => ({ id, instance: instance.id, bone: effect.bone, offset: effect.offset, stopsAt })));
    return ids;
  };

  const getEffectOrigin = (instance: PlaygroundInstance, { bone, offset }: { bone?: string; offset?: Vec3 }): Vec3 | undefined => {
    if (offset) {
      const matrix = toInstanceMatrix(instance);

      return [0, 1, 2].map(
        (row) => matrix[row] * offset[0] + matrix[4 + row] * offset[1] + matrix[8 + row] * offset[2] + matrix[12 + row],
      ) as Vec3;
    }

    const body = placedParts.get(instance.id)?.get('');

    return body ? getPlacedBonePoint(body, bone) : undefined;
  };

  const advanceAbility = (instance: PlaygroundInstance) => {
    const playing = instance.playing!;

    if (!playing.plan) {
      const clips = listPhaseClips(playing.picked);
      const isReady =
        clips.every((clip) => findClip(clip) !== undefined) &&
        playing.picked.every((phase) => findComposition(instance.template, phase.conditions));

      if (!isReady) {
        return;
      }
      playing.plan = planAbility(playing.ability, playing.picked, sources);
      playing.start = clock;
    }

    const plan = playing.plan;
    const time = clock - playing.start!;

    plan.effects.forEach((effect, at) => {
      if (!playing.started.has(at) && (effect.delay ?? 0) <= time) {
        playing.started.add(at);
        startSystems(instance, effect, effect.until === undefined ? undefined : playing.start! + effect.until);
      }
    });

    const isRunning = attached.some((each) => each.instance === instance.id && world.find(each.id));

    if (time >= plan.end || (time >= plan.settled && !isRunning)) {
      instance.playing = undefined;
    }
  };

  const timedUsers = new Set<number>();

  const getWeaponCycle = (instance: PlaygroundInstance): number => {
    const weapon = getUnitCombat(instance)?.firingWeapon;

    if (!weapon) {
      return 0;
    }
    return instance.action?.weapon?.phase === 'reloading'
      ? weapon.clipReloadTime
      : weapon.preAttackDelay + weapon.firingDuration;
  };

  const drawComposed = (
    drawn: Drawn,
    frame: SceneFrame,
    view: number[],
    towardsLight: Vec3,
    kept?: Map<string, PlacedModel>,
    isMain = true,
  ) => {
    const template = findTemplate(drawn.template);
    const look = getLook(drawn);

    if (!template?.scene || !look) {
      return;
    }

    const body = findBodyDraw(template.scene);

    kept?.clear();
    placed.clear();
    placed.set(undefined, { matrix: drawn.matrix });

    for (const part of look.composition.parts) {
      const owner = placed.get(part.parent);

      if (!part.isShown || !owner) {
        continue;
      }
      if (part.parent === undefined && part.draw && !part.object && wearsNoModel(template.scene, part.draw, drawn.conditions)) {
        continue;
      }

      const scene = part.model ? findModel(part.model, part.textures) : undefined;
      const clip = part.animation ? findClip(part.animation) : undefined;
      const at = placePart(part.placement, owner, []);

      if (!at) {
        continue;
      }

      const skeleton: SceneSkeleton | undefined = scene?.skeleton;
      const animation = clip?.animation;
      const scale =
        animation && part.timing
          ? getClipRateScale(part.timing, {
              speed: drawn.speed,
              naturalSeconds: getClipSeconds(animation),
              frameSeconds: animation.frameCount / (animation.frameRate || 1),
              weaponCycle: drawn.weaponCycle,
            })
          : 1;
      const seconds = (clock - (look.since.get(part.id) ?? clock)) * scale;
      const frameAt = !animation
        ? 0
        : part.holdsLastFrame
          ? Math.max(0, animation.frameCount - 1)
          : getClipFrame(animation, seconds, drawn.playsOnce && (part.parent === undefined || !!part.object));

      if (isMain && part.timing && animation && drawn.user >= 0 && !timedUsers.has(drawn.user)) {
        timedUsers.add(drawn.user);
        stats.clipRates[drawn.user] = { speed: drawn.speed, scale };
      }
      const shownFrame = animation?.playsWholeFrames ? Math.floor(frameAt) : frameAt;
      const poseKey = `${getModelKey(part)}|${part.animation ?? ''}|${shownFrame}`;
      let pose: Pose | undefined = poses.get(poseKey);

      if (!pose && skeleton && animation) {
        pose = poseAt(skeleton, animation, shownFrame);
        poses.set(poseKey, pose);
      }
      const model = { matrix: at, skeleton, pose };

      placed.set(part.id, model);
      if (kept && part.parent === undefined && (part.draw === body || !kept.has(''))) {
        kept.set('', model);
      }
      kept?.set(part.id, model);

      const inverse = invertAffine(at);

      if (!scene || !inverse) {
        continue;
      }

      const pooled = renderers.take(drawn.user, getModelKey(part), scene);

      if (pooled.pose !== pose) {
        pooled.renderer.setPose(pose);
        pooled.pose = pose;
      }
      pooled.renderer.draw(multiplyMatrices(view, at), {
        light: toLocalDirection(inverse, towardsLight),
        showBones: false,
        isFloor: part.isFloor,
        subObjectRules: part.subObjectRules,
        houseColour: drawn.houseColour,
        seconds: frame.seconds,
        fade: drawn.fade,
        tint: drawn.tint,
        clipPlane: frame.isMirror ? toLocalPlane(at, frame.clipPlane) : undefined,
        camera: {
          eye: toLocalPoint(inverse, frame.eye),
          up: toLocalDirection(inverse, [0, 0, 1]),
          rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        },
      });
      if (isMain) {
        stats.partsDrawn++;
      }
    }
  };

  const preloadOrderLooks = (instance: PlaygroundInstance) => {
    for (const action of ORDER_LOOKS) {
      const conditions = [...instance.conditions, ...action];
      const key = `${instance.id}|${playground.generation}|${toConditionsKey(conditions)}`;

      if (preloaded.has(key)) {
        continue;
      }

      const composition = findComposition(instance.template, conditions, action);

      if (composition) {
        preloaded.add(key);
        composition.parts.forEach((part) => {
          if (part.model) {
            findModel(part.model, part.textures);
          }
          if (part.animation) {
            findClip(part.animation);
          }
        });
      }
    }
  };

  const drawInstance = (
    instance: PlaygroundInstance,
    frame: SceneFrame,
    view: number[],
    towardsLight: Vec3,
    isMain = true,
    fade?: number,
  ) => {
    if (instance.isDummy) {
      return;
    }

    let kept = placedParts.get(instance.id);

    if (!kept) {
      kept = new Map();
      placedParts.set(instance.id, kept);
    }

    const conditions = getConditions(instance);
    const shared = listActionConditions(instance.action);

    if (isMain) {
      preloadOrderLooks(instance);
      stats.conditions[instance.id] = toConditionsKey(conditions);
    }
    drawComposed(
      {
        user: instance.id,
        template: instance.template,
        matrix: toInstanceMatrix(instance),
        houseColour: instance.houseColour,
        conditions,
        shared,
        shots: instance.shots ?? 0,
        playsOnce: !!instance.playing || !!instance.action?.weapon,
        speed: instance.action?.speed ?? 0,
        weaponCycle: getWeaponCycle(instance),
        tint: (instance.hitUntil ?? 0) > clock ? HIT_TINT : undefined,
        fade,
      },
      frame,
      view,
      towardsLight,
      isMain ? kept : undefined,
      isMain,
    );
  };

  const drawInstancesAgain = (frame: SceneFrame) => {
    const instances = [...(host.isHidden?.() ? [] : playground.instances), ...(host.listLiving?.() ?? [])];

    if (!instances.length) {
      return;
    }
    gl.bindVertexArray(null);

    const view = Array.from(frame.viewProjection);
    const towardsLight = normalize(frame.rig.lights[0].direction.map((axis) => -axis) as Vec3);

    instances.forEach((instance) => drawInstance(instance, frame, view, towardsLight, false));
    restoreState();
  };

  const drawProjectiles = (frame: SceneFrame, view: number[], towardsLight: Vec3, streaks: number[]) => {
    for (const projectile of playground.projectiles) {
      if (clock < projectile.start) {
        continue;
      }

      const t = Math.min((clock - projectile.start) / Math.max(projectile.seconds, 1e-3), 1);
      const at = getPointOnArc(projectile.points, t);
      const ahead = getPointOnArc(projectile.points, Math.min(t + 0.02, 1));
      const behind = getPointOnArc(projectile.points, Math.max(t - 0.02, 0));
      const direction: Vec3 = [ahead[0] - behind[0], ahead[1] - behind[1], ahead[2] - behind[2]];
      const composition = projectile.template ? findComposition(projectile.template, []) : undefined;

      if (!composition?.parts.some((part) => part.model && !/^none$/i.test(part.model) && part.isShown)) {
        addStreak(streaks, at, direction);
        continue;
      }

      const key = projectile.template.toLowerCase();
      let user = projectileUsers.get(key);

      if (user === undefined) {
        user = nextProjectileUser--;
        projectileUsers.set(key, user);
      }
      findTemplate(projectile.template);
      drawComposed(
        {
          user,
          template: projectile.template,
          matrix: toFlightMatrix(at, direction),
          houseColour: projectile.houseColour,
          conditions: [],
          shared: [],
          shots: 0,
          playsOnce: false,
          speed: 0,
          weaponCycle: 0,
        },
        frame,
        view,
        towardsLight,
      );
    }
  };

  const releaseUnused = () => {
    const release = (user: number) => {
      looks.delete(user);
      renderers.release(user);
    };

    if (!playground.ghost && looks.has(GHOST_USER)) {
      release(GHOST_USER);
    }

    const flying = new Set(playground.projectiles.map((projectile) => projectile.template.toLowerCase()));

    for (const [key, user] of projectileUsers) {
      if (!flying.has(key)) {
        release(user);
        projectileUsers.delete(key);
      }
    }
  };

  const buildShapes = (): { opaque: number[]; blended: number[] } => {
    const opaque: number[] = [];
    const blended: number[] = [];

    stats.circles = 0;
    for (const instance of playground.instances) {
      if (instance.isDummy) {
        addDummy(opaque, instance.position, instance.angle, 1, (instance.hitUntil ?? 0) > clock ? HIT_TINT : undefined);
      }
      if (playground.selection.has(instance.id) && blended.length < MAX_SHAPE_FLOATS) {
        const radius = getUnitCombat(instance)?.radius ?? 10;

        addGroundCircle(blended, instance.position, Math.max(radius, 6), instance.houseColour ?? NEUTRAL_CIRCLE, host.groundHeight);
        stats.circles++;
      }
    }

    const ghost = playground.ghost;

    if (ghost?.isDummy) {
      addDummy(blended, ghost.position, ghost.angle, GHOST_FADE, ghost.isPlaceable ? undefined : BLOCKED_TINT);
    }
    return { opaque, blended };
  };

  const drawShapes = (vertices: number[]) => {
    if (!vertices.length) {
      return;
    }
    gl.useProgram(shapeProgram);
    gl.bindVertexArray(shapeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);
    gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length / SHAPE_VERTEX_FLOATS);
    gl.bindVertexArray(null);
  };

  const restoreState = () => {
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.enable(gl.DEPTH_TEST);
  };

  const getShooters = (instance: PlaygroundInstance): Vec3[] => {
    const parts = placedParts.get(instance.id);
    const members = looks
      .get(instance.id)
      ?.composition.parts.filter((part) => part.placement.kind === 'slot' && part.object && part.isShown)
      .map((part) => parts?.get(part.id)?.matrix)
      .filter((matrix): matrix is Matrix4 => !!matrix)
      .map((matrix): Vec3 => [matrix[12], matrix[13], matrix[14]]);

    return members?.length ? members : [instance.position];
  };

  const pass: PlaygroundPass = {
    stats,
    update(seconds) {
      clock = seconds;
      worldStart ??= seconds;
      playground.instances.forEach((instance) => instance.playing && advanceAbility(instance));

      const isOrdering = advanceOrders(seconds, seconds - (ordersClock ?? seconds), {
        groundHeight: host.groundHeight,
        getShooters,
        fireEffect: (name, at) => pass.fireEffect(name, true, at),
      });

      const isLiving = host.advanceLiving?.(seconds, seconds - (ordersClock ?? seconds)) ?? false;

      ordersClock = seconds;

      const alive = new Set(world.systems.map((system) => system.id));

      attached = attached.filter((each) => alive.has(each.id));
      for (const each of attached) {
        const instance = playground.instances.find((one) => one.id === each.instance);
        const origin = instance && getEffectOrigin(instance, each);

        if (origin) {
          world.setOrigin(each.id, origin);
        }
        if (each.stopsAt !== undefined && seconds >= each.stopsAt) {
          world.stop(each.id);
          each.stopsAt = undefined;
        }
      }

      const due = Math.floor((seconds - worldStart) * STEP_HZ);

      for (let steps = 0; world.frame < due && steps < MAX_STEPS; steps++) {
        world.step();
      }
      if (world.frame < due) {
        worldStart = seconds - world.frame / STEP_HZ;
      }

      const textureCount = Object.keys(playground.textures).length;

      if (particles && textureCount !== loadedTextures) {
        loadedTextures = textureCount;
        particles.loadTextures(playground.textures);
      }
      stats.instances = playground.instances.length;
      stats.particles = world.liveParticles;
      stats.systems = world.systems.length;
      stats.playing = playground.instances.filter((instance) => instance.playing).length;
      stats.ordered = playground.instances.filter((instance) => instance.order).length;
      stats.projectiles = playground.projectiles.length;
      return (
        !host.isFrozen?.() &&
        (isOrdering ||
          isLiving ||
          world.systems.length > 0 ||
          playground.instances.some(
            (instance) =>
              !!instance.playing || looks.get(instance.id)?.composition.parts.some((part) => part.animation && part.isShown),
          ) ||
          (!!playground.ghost && !!looks.get(GHOST_USER)?.composition.parts.some((part) => part.animation)))
      );
    },
    drawOpaque(frame) {
      if (frame.isMirror) {
        drawInstancesAgain(frame);
        return;
      }
      stats.partsDrawn = 0;
      timedUsers.clear();
      releaseUnused();
      renderers.sweep();
      stats.models = renderers.size;

      const living = host.listLiving?.() ?? [];
      const isHidden = !!host.isHidden?.();

      if ((!playground.instances.length && !playground.ghost && !playground.projectiles.length && !living.length) || (isHidden && !living.length)) {
        return;
      }
      gl.bindVertexArray(null);
      if (poses.size > MAX_POSES || posesGeneration !== playground.generation) {
        poses.clear();
        posesGeneration = playground.generation;
      }

      const view = Array.from(frame.viewProjection);
      const towardsLight = normalize(frame.rig.lights[0].direction.map((axis) => -axis) as Vec3);

      const streaks: number[] = [];

      living.forEach((instance) => drawInstance(instance, frame, view, towardsLight));
      if (isHidden) {
        restoreState();
        return;
      }
      if (!host.isFaded?.()) {
        playground.instances.forEach((instance) => drawInstance(instance, frame, view, towardsLight));
      }
      drawProjectiles(frame, view, towardsLight, streaks);
      restoreState();
      drawShapes([...buildShapes().opaque, ...streaks]);
      stats.models = renderers.size;
      restoreState();
    },
    drawShadowCasters(frame) {
      drawInstancesAgain(frame);
    },
    drawTransparent(frame) {
      const ghost = playground.ghost;

      stats.ghost = false;
      if (frame.isMirror) {
        return;
      }
      const isHidden = !!host.isHidden?.();

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      if (!isHidden) {
        drawShapes(buildShapes().blended);
      }
      restoreState();
      if (!isHidden && host.isFaded?.() && playground.instances.length) {
        const view = Array.from(frame.viewProjection);
        const towardsLight = normalize(frame.rig.lights[0].direction.map((axis) => -axis) as Vec3);

        playground.instances.forEach((instance) => drawInstance(instance, frame, view, towardsLight, true, EDIT_FADE));
        restoreState();
      }
      if (ghost) {
        if (!ghost.isDummy) {
          findTemplate(ghost.template);
          drawComposed(
            {
              user: GHOST_USER,
              template: ghost.template,
              matrix: toInstanceMatrix(ghost),
              houseColour: ghost.houseColour,
              conditions: [],
              shared: [],
              shots: 0,
              playsOnce: false,
              speed: 0,
              weaponCycle: 0,
              fade: GHOST_FADE,
              tint: ghost.isPlaceable ? undefined : BLOCKED_TINT,
            },
            frame,
            Array.from(frame.viewProjection),
            normalize(frame.rig.lights[0].direction.map((axis) => -axis) as Vec3),
          );
        }
        stats.ghost = true;
        restoreState();
      }
      if (!particles || !world.systems.length) {
        return;
      }
      gl.bindVertexArray(null);
      particles.draw(world.systems, frame.viewProjection, readBasis(frame.viewProjection, frame.eye), 1);
      restoreState();
    },
    fireEffect(name, list, at) {
      if (world.systems.length >= MAX_SYSTEMS) {
        return;
      }
      if (list) {
        world.fire(name, at);
      } else {
        world.spawn(name, at);
      }
      host.onChange();
    },
    stopInstance(id, isRemoved = false) {
      attached.filter((each) => each.instance === id).forEach((each) => world.stop(each.id));
      attached = attached.filter((each) => each.instance !== id);
      if (isRemoved) {
        looks.delete(id);
        placedParts.delete(id);
        renderers.release(id);
        delete stats.conditions[id];
        delete stats.clipRates[id];
        [...preloaded].filter((key) => key.startsWith(`${id}|`)).forEach((key) => preloaded.delete(key));
      }
    },
    dispose() {
      renderers.dispose();
      particles?.dispose();
      if (!gl.isContextLost()) {
        gl.deleteProgram(shapeProgram);
        gl.deleteVertexArray(shapeVao);
        gl.deleteBuffer(shapeBuffer);
      }
    },
  };

  return pass;
};
