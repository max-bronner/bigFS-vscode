import { DEEP, WET, isPassable, readGround } from '../../formats/map/mapGround';
import type { MapGround } from '../../formats/map/mapGround';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import {
  chooseWander,
  createRandom,
  findFleeGoal,
  isScanFrame,
} from '../../game/objects/animalWander';
import type { CritterTemplate, GroundPoint, Random } from '../../game/objects/animalWander';
import { stepTowards } from '../../game/objects/unitMotion';
import type { UnitLocomotion } from '../../game/objects/unitProfile';
import { RETAIL_HZ } from '../../game/objects/unitProfile';
import { planScriptMoves } from './livingScripts';
import { isWaypoint } from './mapModel';
import { findComposition, findModel, findTemplate, loadEffects } from './playgroundStore';
import type { PlaygroundAction, PlaygroundInstance } from './playgroundStore';
import type { FromMapPage, HeightsView, MapView, ObjectView, TerrainView } from './protocol';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

export interface LivingHost {
  post(message: FromMapPage): void;
  getMap(): MapView;
  getHeights(): HeightsView | undefined;
  getTerrain(): TerrainView | undefined;
  groundHeight(x: number, y: number): number;
  getFocus(): { x: number; y: number; distance: number } | undefined;
  showObjects(): void;
  previewObjects(indexes: readonly number[]): void;
  forgetInstance(id: number): void;
  fireEffect(name: string, at: Vec3): void;
  listMovers(): { x: number; y: number; radius: number; isMoving: boolean }[];
  onStatus(): void;
}

export interface LivingStats {
  running: boolean;
  animals: number;
  near: number;
  walking: number;
  frames: number;
  emitted: number;
  scripted: number;
  unsupported: Record<string, number>;
  stepMs: number;
  maxStepMs: number;
  positions: Record<number, [number, number]>;
}

interface Animal {
  index: number;
  critter: CritterTemplate;
  origin: { x: number; y: number; z: number };
  lift: number;
  x: number;
  y: number;
  angle: number;
  goals: GroundPoint[];
  isFleeing: boolean;
  action?: PlaygroundAction;
  view: ObjectView;
  instance: PlaygroundInstance;
  isNear: boolean;
  shown: { x: number; y: number; angle: number };
  canSwim: boolean;
  canWalk: boolean;
  canFly: boolean;
  isPlacedWet: boolean;
}

interface Emitter {
  x: number;
  y: number;
  z: number;
  radius: number;
  fx: string[];
  reloadSeconds: number;
  restsUntil: number;
}

const LOGIC_SECONDS = 1 / RETAIL_HZ;
const MAX_LOGIC_FRAMES = 5;
export const NEAR_LIMIT = 24;
export const NEAR_DISTANCE = 900;
const NEAR_SECONDS = 0.5;
const FAR_SECONDS = 0.1;
export const LIVING_ID_BASE = 1_000_000;
const MAX_ANIMALS = 2000;
const RIVER_BED_SLACK = 2;
const SEED = 0x5eed;
const STEP_LIMIT = 0.25;

const getConditions = (animal: Animal): string[] => (animal.isFleeing ? ['PANICKING'] : []);

export const createLivingMap = (host: LivingHost) => {
  let critters: Map<string, CritterTemplate> | undefined;
  let isAsked = false;
  let isRunning = false;
  let animals: Animal[] = [];
  let emitters: Emitter[] = [];
  let licks: GroundPoint[] = [];
  let views: ObjectView[] | undefined;
  let objectsOf: readonly ObjectView[] | undefined;
  let hidden: Set<number> = new Set();
  let ground: MapGround | undefined;
  let random: Random = createRandom(SEED);
  let frame = 0;
  let logicClock: number | undefined;
  let nearClock = -Infinity;
  let farClock = -Infinity;
  let lastNow: number | undefined;
  let isFlushDue = false;
  let isShowDue = false;
  let farMoved = new Set<number>();
  const stats: LivingStats = {
    running: false,
    animals: 0,
    near: 0,
    walking: 0,
    frames: 0,
    emitted: 0,
    scripted: 0,
    unsupported: {},
    stepMs: 0,
    maxStepMs: 0,
    positions: {},
  };

  const flushLater = () => {
    if (isFlushDue) {
      return;
    }
    isFlushDue = true;
    queueMicrotask(() => {
      isFlushDue = false;
      if (!isRunning) {
        return;
      }
      if (isShowDue) {
        isShowDue = false;
        host.showObjects();
      }
      if (farMoved.size) {
        host.previewObjects([...farMoved]);
        farMoved = new Set();
      }
    });
  };

  const readMapGround = (): MapGround | undefined => {
    const heights = host.getHeights();
    const terrain = host.getTerrain();

    return heights
      ? readGround(
          {
            width: heights.width,
            height: heights.height,
            border: heights.border,
            boundaries: heights.boundaries,
            samples: heights.samples,
            verticalScale: terrain?.verticalScale ?? 1,
            planes: terrain?.passability?.flags,
          },
          terrain?.water ?? [],
        )
      : undefined;
  };

  const getLocomotion = (animal: Animal): UnitLocomotion | undefined => {
    const locomotion = findTemplate(animal.critter.template)?.unit?.locomotion;

    return locomotion && animal.isFleeing && animal.critter.panicSpeed ? { ...locomotion, speed: animal.critter.panicSpeed } : locomotion;
  };

  const canStand = (animal: Animal, x: number, y: number): boolean => {
    if (!ground) {
      return true;
    }

    const cell = ground.getCell(x, y);

    if (cell < 0) {
      return false;
    }
    if (animal.canFly) {
      return true;
    }
    if (animal.canWalk) {
      return isPassable(ground, cell) || (animal.canSwim && (ground.flags[cell] & DEEP) !== 0);
    }
    if ((ground.flags[cell] & WET) !== 0) {
      return true;
    }
    return !animal.isPlacedWet && ground.getHeight(x, y) <= ground.getHeight(animal.origin.x, animal.origin.y) + RIVER_BED_SLACK;
  };

  const readSurfaces = (animal: Animal) => {
    const surfaces = findTemplate(animal.critter.template)?.unit?.locomotion?.surfaces;

    animal.canWalk = !surfaces || surfaces.includes('GROUND');
    animal.canSwim = !!surfaces?.includes('WATER');
    animal.canFly = !!surfaces?.includes('AIR');
  };

  const isLookReady = (template: string): boolean => {
    if (!findTemplate(template)?.scene) {
      return false;
    }
    return [[], ['MOVING']].every((conditions) => {
      const composition = findComposition(template, conditions, conditions);

      return !!composition && composition.parts.every((part) => !part.model || findModel(part.model, part.textures) !== undefined);
    });
  };

  const build = () => {
    const map = host.getMap();
    const objects = map.objects;

    objectsOf = objects;
    ground = readMapGround();
    random = createRandom(SEED);
    frame = 0;
    logicClock = undefined;
    lastNow = undefined;
    nearClock = -Infinity;
    farClock = -Infinity;
    views = [...objects];
    hidden = new Set();
    animals = [];
    emitters = [];
    licks = [];

    for (const object of objects) {
      const critter = !isWaypoint(object) ? critters?.get(object.template.toLowerCase()) : undefined;

      if (!critter) {
        continue;
      }
      if (critter.isSaltLick) {
        licks.push({ x: object.x, y: object.y });
      }
      if (critter.emitter) {
        emitters.push({
          x: object.x,
          y: object.y,
          z: host.groundHeight(object.x, object.y),
          radius: critter.radius,
          fx: critter.emitter.fx,
          reloadSeconds: critter.emitter.reloadSeconds,
          restsUntil: -Infinity,
        });
      }
      if (!critter.wander || animals.length >= MAX_ANIMALS) {
        continue;
      }

      const view = { ...object };
      const z = host.groundHeight(object.x, object.y) + object.z;
      const cell = ground?.getCell(object.x, object.y) ?? -1;
      const animal: Animal = {
        index: object.index,
        critter,
        origin: { x: object.x, y: object.y, z },
        lift: object.z,
        x: object.x,
        y: object.y,
        angle: object.angle,
        goals: [],
        isFleeing: false,
        view,
        instance: {
          id: LIVING_ID_BASE + object.index,
          template: object.template,
          position: [object.x, object.y, z],
          angle: object.angle,
          houseColour: null,
          conditions: [],
        },
        isNear: false,
        shown: { x: object.x, y: object.y, angle: object.angle },
        canWalk: true,
        canSwim: false,
        canFly: false,
        isPlacedWet: !!ground && cell >= 0 && (ground.flags[cell] & WET) !== 0,
      };

      views[object.index] = view;
      animals.push(animal);
    }

    for (const template of new Set(animals.map((animal) => animal.critter.template))) {
      findTemplate(template);
      for (const [own, shared] of [[[], []], [[], ['MOVING']], [['PANICKING'], []], [['PANICKING'], ['MOVING']]]) {
        findComposition(template, [...own, ...shared], shared);
      }
    }
    loadEffects([...new Set(emitters.flatMap((emitter) => emitter.fx))].map((name) => ({ name, list: true })));

    const planned = planScriptMoves(
      map.scripts,
      objects,
      map.waypointLinks,
      new Set(animals.map((animal) => animal.index)),
      random,
    );

    for (const animal of animals) {
      const order = planned.orders.get(animal.index);

      if (order?.kind === 'walk') {
        animal.goals = [...order.goals];
      } else if (order?.kind === 'teleport') {
        animal.x = order.to.x;
        animal.y = order.to.y;
        animal.instance.position = [animal.x, animal.y, host.groundHeight(animal.x, animal.y) + animal.lift];
        farMoved.add(animal.index);
      }
    }
    stats.scripted = planned.orders.size;
    stats.unsupported = Object.fromEntries(planned.unsupported);
    stats.emitted = 0;
    stats.maxStepMs = 0;
    isShowDue = true;
    flushLater();
    updateStats();
    host.onStatus();
  };

  const tearDown = () => {
    animals.filter((animal) => animal.isNear).forEach((animal) => host.forgetInstance(animal.instance.id));
    animals = [];
    emitters = [];
    licks = [];
    views = undefined;
    objectsOf = undefined;
    hidden = new Set();
    farMoved = new Set();
    host.showObjects();
  };

  const updateStats = () => {
    stats.running = isRunning;
    stats.animals = animals.length;
    stats.near = animals.filter((animal) => animal.isNear).length;
    stats.walking = animals.filter((animal) => animal.goals.length).length;
    stats.frames = frame;
    stats.positions = Object.fromEntries(animals.map((animal) => [animal.index, [Math.round(animal.x), Math.round(animal.y)]]));
  };

  const findThreat = (at: GroundPoint, reach: number, movers: readonly { x: number; y: number }[]): GroundPoint | undefined => {
    let best: GroundPoint | undefined;
    let nearest = reach * reach;

    for (const mover of movers) {
      const distance = (mover.x - at.x) ** 2 + (mover.y - at.y) ** 2;

      if (distance <= nearest) {
        nearest = distance;
        best = mover;
      }
    }
    return best;
  };

  const findSaltLick = (at: GroundPoint, reach: number): GroundPoint | undefined => findThreat(at, reach, licks);

  const runLogicFrame = (movers: readonly { x: number; y: number }[]) => {
    for (const animal of animals) {
      const wander = animal.critter.wander!;

      if (!getLocomotion(animal)) {
        continue;
      }
      readSurfaces(animal);
      if (animal.isFleeing) {
        if (!animal.goals.length) {
          animal.isFleeing = false;
        }
        continue;
      }
      if (isScanFrame(frame, wander)) {
        const threat = findThreat(animal, wander.fleeRange, movers);
        const goal = threat && findFleeGoal(animal, threat, wander.fleeDistance, (x, y) => canStand(animal, x, y));

        if (goal) {
          animal.goals = [goal];
          animal.isFleeing = true;
          continue;
        }
      }
      if (animal.goals.length) {
        continue;
      }

      const choice = chooseWander(
        { x: animal.x, y: animal.y, z: host.groundHeight(animal.x, animal.y) + animal.lift, angle: animal.angle, origin: animal.origin },
        wander,
        random,
        (x, y) => canStand(animal, x, y),
        findSaltLick(animal, wander.fleeRange),
      );

      if (choice.kind !== 'stay') {
        animal.goals = [choice.goal];
      }
    }
    frame++;
  };

  const move = (seconds: number) => {
    for (const animal of animals) {
      const locomotion = getLocomotion(animal);
      const goal = animal.goals[0];

      if (!locomotion || !goal) {
        animal.action = undefined;
        continue;
      }

      const step = stepTowards({ x: animal.x, y: animal.y, angle: animal.angle, speed: animal.action?.speed }, goal, locomotion, seconds);
      const isBlocked = (step.x !== animal.x || step.y !== animal.y) && !canStand(animal, step.x, step.y) && canStand(animal, animal.x, animal.y);

      if (isBlocked) {
        animal.goals = [];
        animal.action = undefined;
        continue;
      }
      animal.x = step.x;
      animal.y = step.y;
      animal.angle = step.angle;
      animal.action = {
        isMoving: step.isMoving,
        turning: step.turning,
        isAttacking: false,
        ...(step.isHighSpeed ? { isHighSpeed: true } : {}),
        ...(step.speed ? { speed: step.speed } : {}),
      };
      if (step.hasArrived) {
        animal.goals.shift();
        if (!animal.goals.length) {
          animal.action = undefined;
        }
      }
    }
  };

  const emit = (now: number, movers: readonly { x: number; y: number; radius: number; isMoving: boolean }[]) => {
    const walkers = [
      ...movers.filter((mover) => mover.isMoving),
      ...animals.filter((animal) => animal.action?.isMoving).map((animal) => ({ x: animal.x, y: animal.y, radius: animal.critter.radius })),
    ];

    for (const emitter of emitters) {
      if (now < emitter.restsUntil) {
        continue;
      }

      const hit = walkers.some((walker) => Math.hypot(walker.x - emitter.x, walker.y - emitter.y) <= emitter.radius + walker.radius);

      if (hit) {
        host.fireEffect(emitter.fx[random.below(emitter.fx.length)], [emitter.x, emitter.y, emitter.z]);
        emitter.restsUntil = now + emitter.reloadSeconds;
        stats.emitted++;
      }
    }
  };

  const pickNear = () => {
    const focus = host.getFocus();
    const ranked = focus
      ? animals
          .map((animal) => ({ animal, distance: Math.hypot(animal.x - focus.x, animal.y - focus.y) }))
          .filter(({ animal, distance }) => distance <= NEAR_DISTANCE && isLookReady(animal.critter.template))
          .sort((a, b) => a.distance - b.distance)
          .slice(0, NEAR_LIMIT)
      : [];
    const chosen = new Set(ranked.map(({ animal }) => animal));
    let isChanged = false;

    for (const animal of animals) {
      const isNear = chosen.has(animal);

      if (isNear === animal.isNear) {
        continue;
      }
      isChanged = true;
      animal.isNear = isNear;
      if (!isNear) {
        host.forgetInstance(animal.instance.id);
        farMoved.add(animal.index);
      }
    }
    if (isChanged) {
      hidden = new Set(animals.filter((animal) => animal.isNear).map((animal) => animal.index));
      isShowDue = true;
      flushLater();
    }
  };

  const place = (isFarDue: boolean) => {
    for (const animal of animals) {
      const z = host.groundHeight(animal.x, animal.y) + animal.lift;

      animal.view.x = animal.x;
      animal.view.y = animal.y;
      animal.view.angle = animal.angle;
      animal.instance.position = [animal.x, animal.y, z];
      animal.instance.angle = animal.angle;
      animal.instance.conditions = getConditions(animal);
      animal.instance.action = animal.action;
      if (
        isFarDue &&
        !animal.isNear &&
        (animal.shown.x !== animal.x || animal.shown.y !== animal.y || animal.shown.angle !== animal.angle)
      ) {
        animal.shown = { x: animal.x, y: animal.y, angle: animal.angle };
        farMoved.add(animal.index);
      }
    }
    if (farMoved.size) {
      flushLater();
    }
  };

  return {
    stats,
    start(): void {
      if (isRunning) {
        return;
      }
      isRunning = true;
      if (critters) {
        build();
        return;
      }
      if (!isAsked) {
        isAsked = true;
        const templates = [...new Set(host.getMap().objects.filter((object) => !isWaypoint(object)).map((object) => object.template))];

        host.post({ kind: 'loadCritters', templates });
      }
      updateStats();
    },
    stop(): void {
      if (!isRunning) {
        return;
      }
      isRunning = false;
      tearDown();
      updateStats();
      host.onStatus();
    },
    receive(templates: readonly CritterTemplate[]): void {
      critters = new Map(templates.map((critter) => [critter.template.toLowerCase(), critter]));
      if (isRunning) {
        build();
      }
    },
    forget(): void {
      critters = undefined;
      isAsked = false;
    },
    sync(objects: readonly ObjectView[]): void {
      if (isRunning && critters && objectsOf && objects !== objectsOf) {
        tearDown();
        build();
      }
    },
    advance(now: number, seconds: number): boolean {
      if (!isRunning || !animals.length && !emitters.length) {
        return false;
      }

      const started = performance.now();
      const step = Math.min(Math.max(seconds, 0), STEP_LIMIT);
      const movers = host.listMovers();

      logicClock ??= now - LOGIC_SECONDS;
      for (let frames = 0; now - logicClock >= LOGIC_SECONDS && frames < MAX_LOGIC_FRAMES; frames++) {
        logicClock += LOGIC_SECONDS;
        runLogicFrame(movers);
      }
      if (now - logicClock >= LOGIC_SECONDS) {
        logicClock = now;
      }
      if (step > 0) {
        move(step);
      }
      emit(now, movers);
      if (lastNow === undefined || now - nearClock >= NEAR_SECONDS || now < nearClock) {
        nearClock = now;
        pickNear();
      }

      const isFarDue = now - farClock >= FAR_SECONDS || now < farClock;

      if (isFarDue) {
        farClock = now;
      }
      place(isFarDue);
      lastNow = now;
      updateStats();
      stats.stepMs = performance.now() - started;
      stats.maxStepMs = Math.max(stats.maxStepMs, stats.stepMs);
      return animals.length > 0;
    },
    getViews: (): readonly ObjectView[] | undefined => (isRunning ? views : undefined),
    getHidden: (): ReadonlySet<number> => hidden,
    listDrawn(): PlaygroundInstance[] {
      return isRunning ? animals.filter((animal) => animal.isNear).map((animal) => animal.instance) : [];
    },
    isRunning: () => isRunning,
    describe(): string {
      if (!isRunning) {
        return '';
      }
      if (!critters) {
        return l10n.t('Finding the critters…');
      }
      if (!animals.length) {
        return emitters.length ? l10n.t('{0} armed', formatCount(emitters.length, l10n.t('critter emitter'), l10n.t('critter emitters'))) : l10n.t('No critters on this map');
      }

      const unsupported = Object.values(stats.unsupported).reduce((sum, count) => sum + count, 0);

      return [
        l10n.t('{0} living', formatCount(animals.length, l10n.t('critter'), l10n.t('critters'))),
        stats.scripted ? l10n.t('{0} sent by scripts', stats.scripted) : '',
        unsupported ? l10n.t('{0} on them not run', formatCount(unsupported, l10n.t('script call'), l10n.t('script calls'))) : '',
      ]
        .filter(Boolean)
        .join(', ');
    },
  };
};

export type LivingMap = ReturnType<typeof createLivingMap>;
