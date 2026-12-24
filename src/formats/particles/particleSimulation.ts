import type { FxListDef, FxNugget } from './particleIni';
import type { ParticleDef, Range, Vec3, Volume } from './particleDef';

export const STEP_HZ = 30;
export const BATCH_LIMIT = 512;
export const WORLD_LIMIT = 30_000;
export const MAX_DEPTH = 4;
export const MAX_LIST_DEPTH = 4;
export const FIRE_BUDGET = { lists: 32, systems: 256 } as const;
export const NUGGET_DELAY_FRAMES_PER_MS = 0.005;

export const getNuggetDelayFrames = (milliseconds: number): number =>
  Math.ceil(Math.max(0, milliseconds) * NUGGET_DELAY_FRAMES_PER_MS);
const MIN_CYLINDER_RADIUS = 0.1;

const MAX_SIZE_BONUS = 50;
const MIN_WIND_ANGLE_CHANGE = 0.005;
const WIND_ANGLE_CHANGE_DEFAULT = 0.15;
const TWO_PI = Math.PI * 2;
const FLT_EPSILON = 2 ** -23;


export interface Particle {
  position: Vec3;
  previous: Vec3;
  velocity: Vec3;
  emitter: Vec3;
  size: number;
  previousSize: number;
  sizeRate: number;
  sizeRateDamping: number;
  angle: number;
  previousAngle: number;
  angularRate: number;
  angularDamping: number;
  velocityDamping: number;
  age: number;
  lifetime: number;
  color: Vec3;
  previousColor: Vec3;
  colorRate: Vec3;
  colorSlot: number;
  colorValues: Vec3[];
  alpha: number;
  previousAlpha: number;
  alphaRate: number;
  alphaSlot: number;
  alphaValues: number[];
  windJitter: number;
  sheetStart: number;
  attached?: number;
  hasCollided: boolean;
}

export interface LiveSystem {
  id: number;
  name: string;
  origin: Vec3;
  previousOrigin: Vec3;
  turn: number;
  delayLeft: number;
  burstLeft: number;
  systemLifetime: number;
  age: number;
  isEmitting: boolean;
  driven: boolean;
  slave?: number;
  depth: number;
  sizeBonus: number;
  cylinderRadius: number;
  wind: {
    angle: number;
    change: number;
    start: number;
    end: number;
    angleChange: number;
  };
  particles: Particle[];
  dropped: number;
}

export interface DefinitionSource {
  findSystem(name: string): ParticleDef | undefined;
  findFxList(name: string): FxListDef | undefined;
}

export class Random {
  private state: number;

  public constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }

  public nextUnit(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;

    let t = this.state;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public rollRange(range: Range): number {
    return range.low + (range.high - range.low) * this.nextUnit();
  }

  public signed(): number {
    return this.nextUnit() * 2 - 1;
  }

  public nextDirection(): Vec3 {
    const z = this.signed();
    const angle = this.nextUnit() * TWO_PI;
    const r = Math.sqrt(Math.max(0, 1 - z * z));

    return [r * Math.cos(angle), r * Math.sin(angle), z];
  }

  public directionXY(): [number, number] {
    const angle = this.nextUnit() * TWO_PI;

    return [Math.cos(angle), Math.sin(angle)];
  }
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec3): Vec3 => {
  const size = length(a);

  return size > 1e-12 ? scale(a, 1 / size) : [0, 0, 0];
};

export const rollVolumeOffset = (volume: Volume, random: Random): Vec3 => {
  switch (volume.type) {
    case 'line': {
      const t = random.nextUnit();

      return add(volume.start, scale(sub(volume.end, volume.start), t));
    }
    case 'box': {
      const [hx, hy, hz] = volume.halfSize;
      const inside: Vec3 = [
        hx * random.signed(),
        hy * random.signed(),
        hz * random.signed(),
      ];

      if (!volume.hollow) {
        return inside;
      }
      const face = random.nextUnit() < 0.5 ? -1 : 1;
      const axis = Math.min(2, Math.floor(random.nextUnit() * 3));

      inside[axis] = volume.halfSize[axis] * face;
      return inside;
    }
    case 'sphere': {
      const direction = random.nextDirection();
      const reach = volume.hollow
        ? volume.radius
        : volume.radius * random.nextUnit();

      return scale(direction, reach);
    }
    case 'cylinder': {
      const [x, y] = random.directionXY();
      const reach = volume.hollow
        ? volume.radius
        : volume.radius * random.nextUnit();

      return [
        x * reach + volume.offset[0],
        y * reach + volume.offset[1],
        volume.length * 0.5 * random.signed() + volume.offset[2],
      ];
    }
    default:
      return [0, 0, 0];
  }
};

export const rollBirthVelocity = (
  def: ParticleDef,
  offset: Vec3,
  random: Random,
): Vec3 => {
  const velocity = def.velocity;

  switch (velocity.type) {
    case 'ortho':
      return [
        random.rollRange(velocity.x),
        random.rollRange(velocity.y),
        random.rollRange(velocity.z),
      ];
    case 'spherical':
      return scale(random.nextDirection(), random.rollRange(velocity.speed));
    case 'hemispherical': {
      const [x, y, z] = random.nextDirection();

      return scale([x, y, Math.abs(z)], random.rollRange(velocity.speed));
    }
    case 'cylindrical': {
      const [x, y] = random.directionXY();
      const out = random.rollRange(velocity.radial);

      return [x * out, y * out, random.rollRange(velocity.normal)];
    }
    case 'outward': {
      const speed = random.rollRange(velocity.speed);
      const other = random.rollRange(velocity.otherSpeed);
      const volume = def.volume;

      if (volume.type === 'cylinder') {
        const flat = normalize([offset[0], offset[1], 0]);

        return [flat[0] * speed, flat[1] * speed, other];
      }
      if (volume.type === 'sphere' || volume.type === 'box') {
        return scale(normalize(offset), speed);
      }
      if (volume.type === 'line') {
        const along = normalize(sub(volume.end, volume.start));
        const side = normalize(cross(along, [0, 0, 1]));
        const up = normalize(cross(side, along));

        return add(scale(side, speed), scale(up, other));
      }
      return scale(random.nextDirection(), speed);
    }
  }
};

const keyRate = (
  frames: number[],
  slot: number,
  target: number,
  from: number,
): number => {
  const here = frames[slot];
  const there = frames[slot + 1];

  if (there === undefined || there === 0 || there <= here) {
    return 0;
  }
  return (target - from) / (there - here);
};

const reachedKey = (frames: number[], current: number, age: number) => {
  const frame = frames[current + 1];

  return frame === undefined || frame === 0 || age < frame
    ? undefined
    : current + 1;
};

export const computeAngleAwayFrom = (position: Vec3, emitter: Vec3): number => {
  const x = position[0] - emitter[0];
  const y = position[1] - emitter[1];

  if (Math.abs(y) < FLT_EPSILON) {
    return x > 0 ? TWO_PI : Math.PI;
  }

  const size = Math.hypot(x, y);
  const theta = Math.acos(Math.max(-1, Math.min(1, y / size)));

  return x > 0 ? theta + Math.PI : Math.PI - theta;
};

const windFalloff = (distance: number, full: number, zero: number) => {
  if (distance <= full) {
    return 1;
  }
  if (distance >= zero || zero <= full) {
    return 0;
  }
  return (zero - distance) / (zero - full);
};

export class ParticleWorld {
  public readonly systems: LiveSystem[] = [];
  public dropped = 0;
  public frame = 0;
  private random: Random;
  private nextId = 1;
  private live = 0;
  private pending: { at: number; name: string; origin: Vec3; depth: number }[] =
    [];

  public constructor(
    private source: DefinitionSource,
    private seed = 1,
  ) {
    this.random = new Random(seed);
  }

  public setSource(source: DefinitionSource): void {
    this.source = source;
  }

  public get liveParticles(): number {
    return this.live;
  }

  public clear(): void {
    this.systems.length = 0;
    this.pending.length = 0;
    this.live = 0;
    this.dropped = 0;
    this.frame = 0;
    this.random = new Random(this.seed);
  }

  public spawn(
    name: string,
    origin: Vec3,
    delayFrames = 0,
    depth = 0,
    driven = false,
    systemLife?: number,
  ): number | undefined {
    const def = this.source.findSystem(name);

    if (!def || depth > MAX_DEPTH) {
      return undefined;
    }

    const wind = { angle: 0, change: 1, start: 0, end: 0, angleChange: 0 };

    if (def.wind) {
      wind.start = this.random.rollRange(def.wind.start);
      wind.end = this.random.rollRange(def.wind.end);
      wind.angle = this.random.rollRange({ low: wind.start, high: wind.end });
      wind.angleChange = WIND_ANGLE_CHANGE_DEFAULT;
    }

    const system: LiveSystem = {
      id: this.nextId++,
      name,
      origin: [...origin],
      previousOrigin: [...origin],
      turn: 0,
      delayLeft: driven
        ? 0
        : Math.max(0, delayFrames) + this.random.rollRange(def.initialDelay),
      burstLeft: 0,
      systemLifetime:
        def.systemLifetime > 0 && systemLife !== undefined && systemLife > 0
          ? systemLife
          : def.systemLifetime,
      age: 0,
      isEmitting: true,
      driven,
      depth,
      sizeBonus: 0,
      cylinderRadius: def.volume.type === 'cylinder' ? def.volume.radius : 0,
      wind,
      particles: [],
      dropped: 0,
    };

    this.systems.push(system);
    if (def.slaveSystem && !driven) {
      system.slave = this.spawn(def.slaveSystem, origin, 0, depth + 1, true);
    }
    return system.id;
  }

  public fire(name: string, origin: Vec3, depth = 0): number[] {
    const started: number[] = [];

    this.fireList(name, origin, depth, 0, { lists: 0 }, started);
    return started;
  }

  private fireList(
    name: string,
    origin: Vec3,
    depth: number,
    listDepth: number,
    spent: { lists: number },
    started: number[],
  ): void {
    const list = this.source.findFxList(name);

    if (!list || listDepth > MAX_LIST_DEPTH || spent.lists >= FIRE_BUDGET.lists) {
      return;
    }
    spent.lists++;
    for (const entry of list.entries) {
      if (entry.isMuted) {
      } else if (entry.kind === 'particleSystem') {
        started.push(
          ...this.playNugget(
            entry.nugget,
            origin,
            depth,
            FIRE_BUDGET.systems - started.length,
          ),
        );
      } else if (entry.kind === 'effect' && entry.effect.fxList) {
        this.fireList(entry.effect.fxList, origin, depth, listDepth + 1, spent, started);
      }
      if (entry.stopsList) {
        break;
      }
    }
  }

  private playNugget(
    nugget: FxNugget,
    origin: Vec3,
    depth: number,
    room: number,
  ): number[] {
    const delay: Range = {
      low: getNuggetDelayFrames(nugget.initialDelay.low),
      high: getNuggetDelayFrames(nugget.initialDelay.high),
    };

    return Array.from({ length: Math.max(0, Math.min(nugget.count, room)) }, () => {
      const angle = this.random.nextUnit() * TWO_PI;
      const radius = this.random.rollRange(nugget.radius);
      const at: Vec3 = [
        origin[0] + nugget.offset[0] + radius * Math.cos(angle),
        origin[1] + nugget.offset[1] + radius * Math.sin(angle),
        origin[2] + nugget.offset[2] + this.random.rollRange(nugget.height),
      ];

      return this.spawn(
        nugget.system,
        at,
        Math.max(0, this.random.rollRange(delay)),
        depth,
        false,
        nugget.systemLife,
      );
    }).filter((id): id is number => id !== undefined);
  }

  public find(id: number | undefined): LiveSystem | undefined {
    return id === undefined
      ? undefined
      : this.systems.find((system) => system.id === id);
  }

  public setTurn(id: number, turn: number): void {
    const system = this.find(id);

    if (system) {
      system.turn = turn;
    }
  }

  public setOrigin(id: number, origin: Vec3): void {
    const system = this.find(id);

    if (system) {
      system.origin = [...origin];
    }
  }

  public stop(id: number | undefined): void {
    const system = this.find(id);

    if (system) {
      system.isEmitting = false;
    }
  }

  public step(): void {
    this.frame++;
    for (let index = 0; index < this.systems.length; index++) {
      const system = this.systems[index];
      const def = this.source.findSystem(system.name);

      if (!def || !this.stepSystem(system, def)) {
        this.live -= system.particles.length;
        this.stopAttached(system.particles);
        this.stop(system.slave);
        this.systems.splice(index--, 1);
      }
    }
  }

  private stopAttached(particles: Particle[]): void {
    for (const particle of particles) {
      this.stop(particle.attached);
    }
  }

  private stepSystem(system: LiveSystem, def: ParticleDef): boolean {
    const moved = sub(system.origin, system.previousOrigin);

    system.previousOrigin = [...system.origin];

    if (system.delayLeft > 0) {
      system.delayLeft -= 1;
      return true;
    }
    if (system.systemLifetime > 0 && system.age >= system.systemLifetime) {
      system.isEmitting = false;
    }
    if (system.driven && !this.find(this.masterOf(system))) {
      system.isEmitting = false;
    }

    if (system.isEmitting && !system.driven) {
      if (system.burstLeft > 0) {
        if (!def.oneShot) {
          system.burstLeft -= 1;
        }
      } else {
        const count = Math.max(
          0,
          Math.min(BATCH_LIMIT, Math.trunc(this.random.rollRange(def.burstCount))),
        );

        for (let number = 0; number < count; number++) {
          const behind = 1 - number / count;
          const particle = this.admit(
            system,
            def,
            system.origin,
            moved,
            behind,
          );

          if (!particle) {
            continue;
          }
          if (def.perParticleSystem) {
            particle.attached = this.spawn(
              def.perParticleSystem,
              particle.position,
              0,
              system.depth + 1,
            );
          }
          this.pushSlave(system, def, particle.position);
        }
        system.burstLeft = Math.trunc(
          Math.max(0, this.random.rollRange(def.burstDelay)),
        );
      }
    }

    if (def.volume.type === 'cylinder') {
      system.cylinderRadius = Math.max(
        system.cylinderRadius + def.volume.radiusRate,
        MIN_CYLINDER_RADIUS,
      );
    }

    const wind = this.windPush(system, def);
    const integrateAlpha = def.shader !== 'ADDITIVE';
    const colorFrames = def.colors.map((key) => key.frame);
    const alphaFrames = def.alphas.map((key) => key.frame);
    const before = system.particles.length;
    const events: Vec3[] = [];

    system.particles = system.particles.filter((particle) => {
      let alive = this.updateParticle(
        particle,
        def,
        system,
        wind,
        integrateAlpha,
        colorFrames,
        alphaFrames,
      );

      if (alive && def.event && !particle.hasCollided) {
        if (particle.position[2] <= def.event.heightOffset) {
          particle.hasCollided = true;
          events.push([
            particle.position[0],
            particle.position[1],
            particle.position[2] + def.event.heightOffset,
          ]);
          if (def.event.killAfterEvent) {
            alive = false;
          }
        }
      }
      if (particle.attached !== undefined) {
        if (alive) {
          this.setOrigin(particle.attached, particle.position);
        } else {
          this.stop(particle.attached);
        }
      }
      return alive;
    });
    this.live -= before - system.particles.length;
    system.age++;

    if (def.event?.fx) {
      for (const at of events) {
        this.fire(def.event.fx, at, system.depth + 1);
      }
    }
    return system.isEmitting || system.particles.length > 0;
  }

  private masterOf(slave: LiveSystem): number | undefined {
    return this.systems.find((system) => system.slave === slave.id)?.id;
  }

  private admit(
    system: LiveSystem,
    def: ParticleDef,
    origin: Vec3,
    moved: Vec3,
    behind: number,
  ): Particle | undefined {
    if (
      system.particles.length >= BATCH_LIMIT ||
      this.live >= WORLD_LIMIT
    ) {
      system.dropped++;
      this.dropped++;
      return undefined;
    }

    const particle = this.birth(
      def,
      origin,
      moved,
      behind,
      system.cylinderRadius,
      system.turn,
    );

    if (def.startSizeRate.low !== 0 || def.startSizeRate.high !== 0) {
      particle.size += system.sizeBonus;
      particle.previousSize = particle.size;
      system.sizeBonus = Math.min(
        MAX_SIZE_BONUS,
        system.sizeBonus + this.random.rollRange(def.startSizeRate),
      );
    }
    system.particles.push(particle);
    this.live++;
    return particle;
  }

  private pushSlave(master: LiveSystem, def: ParticleDef, at: Vec3): void {
    const slave = this.find(master.slave);
    const slaveDef = slave && this.source.findSystem(slave.name);

    if (slave && slaveDef) {
      this.admit(slave, slaveDef, add(at, def.slavePosOffset), [0, 0, 0], 0);
    }
  }

  private birth(
    def: ParticleDef,
    origin: Vec3,
    moved: Vec3,
    behind: number,
    cylinderRadius: number,
    turn: number,
  ): Particle {
    const random = this.random;
    const own = rollVolumeOffset(
      def.volume.type === 'cylinder'
        ? { ...def.volume, radius: cylinderRadius }
        : def.volume,
      random,
    );
    const [local, velocity] = [own, rollBirthVelocity(def, own, random)].map(([x, y, z]): Vec3 => [
      Math.cos(turn) * x - Math.sin(turn) * y,
      Math.sin(turn) * x + Math.cos(turn) * y,
      z,
    ]);
    const lifetime = Math.max(0, Math.round(random.rollRange(def.lifetime)));
    const alphaValues = def.alphas.map((key) => random.rollRange(key.value));
    const colorValues = def.colors.map((key) => [...key.rgb] as Vec3);
    const scaleRange = {
      low: def.colorScale.low / 255,
      high: def.colorScale.high / 255,
    };

    if (scaleRange.low !== 0 || scaleRange.high !== 0) {
      for (let slot = 1; slot < 7; slot++) {
        colorValues[slot] = colorValues[slot].map((channel) =>
          channel !== 0
            ? Math.max(0, Math.min(1, channel + random.rollRange(scaleRange)))
            : channel,
        ) as Vec3;
      }
    }

    const position = sub(add(origin, local), scale(moved, behind));
    const size = random.rollRange(def.size);
    const angle = random.rollRange(def.angleZ);
    const color: Vec3 = [...colorValues[0]];
    const alpha = alphaValues[0];
    const colorFrames = def.colors.map((key) => key.frame);
    const alphaFrames = def.alphas.map((key) => key.frame);

    return {
      position,
      previous: [...position],
      velocity,
      emitter: [...origin],
      size,
      previousSize: size,
      sizeRate: random.rollRange(def.sizeRate),
      sizeRateDamping: random.rollRange(def.sizeRateDamping),
      angle,
      previousAngle: angle,
      angularRate: random.rollRange(def.angularRateZ),
      angularDamping: random.rollRange(def.angularDamping),
      velocityDamping: random.rollRange(def.velocityDamping),
      age: 0,
      lifetime,
      color,
      previousColor: [...color],
      colorRate: [0, 1, 2].map((channel) =>
        keyRate(colorFrames, 0, colorValues[1][channel], color[channel]),
      ) as Vec3,
      colorSlot: 0,
      colorValues,
      alpha,
      previousAlpha: alpha,
      alphaRate: keyRate(alphaFrames, 0, alphaValues[1], alpha),
      alphaSlot: 0,
      alphaValues,
      windJitter: def.wind ? random.rollRange({ low: 0.7, high: 1.3 }) : 0,
      sheetStart: Math.floor(random.nextUnit() * 4096),
      hasCollided: false,
    };
  }

  private windPush(
    system: LiveSystem,
    def: ParticleDef,
  ):
    | { cos: number; sin: number; strength: number; full: number; zero: number }
    | undefined {
    const spec = def.wind;

    if (!spec || spec.motion === 'none') {
      return undefined;
    }

    const state = system.wind;

    if (spec.motion === 'circular') {
      if (state.angleChange === 0) {
        state.angleChange = Math.abs(this.random.rollRange(spec.angleChange));
      }
      state.angle =
        (state.angle + Math.max(state.angleChange, MIN_WIND_ANGLE_CHANGE)) %
        TWO_PI;
    } else {
      const low = Math.min(state.start, state.end);
      const high = Math.max(state.start, state.end);
      const half = (high - low) / 2;
      const fromEdge = Math.max(
        0,
        Math.min(state.angle - low, high - state.angle),
      );
      const ease = half > 0 ? Math.min(1, fromEdge / half) : 0;
      const step = Math.max(state.angleChange * ease, MIN_WIND_ANGLE_CHANGE);

      state.angle += state.change >= 0 ? step : -step;
      if (!(state.angle < high && state.angle > low)) {
        state.change = -state.change;
        state.angleChange = Math.abs(this.random.rollRange(spec.angleChange));
        state.start = this.random.rollRange(spec.start);
        state.end = this.random.rollRange(spec.end);
      }
    }

    return {
      cos: Math.cos(state.angle),
      sin: Math.sin(state.angle),
      strength: spec.strength,
      full: spec.fullStrengthDist,
      zero: spec.zeroStrengthDist,
    };
  }

  private updateParticle(
    particle: Particle,
    def: ParticleDef,
    system: LiveSystem,
    wind: ReturnType<ParticleWorld['windPush']>,
    integrateAlpha: boolean,
    colorFrames: number[],
    alphaFrames: number[],
  ): boolean {
    particle.previous = [...particle.position];
    particle.previousSize = particle.size;
    particle.previousAngle = particle.angle;
    particle.previousColor = [...particle.color];
    particle.previousAlpha = particle.alpha;

    if (def.attachToBone) {
      particle.position = [...system.origin];
    } else {
      particle.velocity[2] += def.gravity;
      particle.velocity = scale(particle.velocity, particle.velocityDamping);
      particle.position = add(
        particle.position,
        add(particle.velocity, def.drift),
      );
    }
    particle.angle += particle.angularRate;
    particle.angularRate *= particle.angularDamping;
    particle.size += particle.sizeRate;
    particle.sizeRate *= particle.sizeRateDamping;

    if (wind) {
      const distance = length(sub(particle.position, system.origin));
      const push =
        wind.strength *
        particle.windJitter *
        windFalloff(distance, wind.full, wind.zero);

      particle.position[0] += wind.cos * push;
      particle.position[1] += wind.sin * push;
    }
    if (def.upTowardsEmitter) {
      particle.angle = computeAngleAwayFrom(particle.position, particle.emitter);
      particle.previousAngle = particle.angle;
    }
    particle.age++;

    if (
      !particle.position.every(Number.isFinite) ||
      !Number.isFinite(particle.size)
    ) {
      return false;
    }

    for (let channel = 0; channel < 3; channel++) {
      particle.color[channel] = Math.max(
        0,
        Math.min(1, particle.color[channel] + particle.colorRate[channel]),
      );
    }

    const nextColor = reachedKey(colorFrames, particle.colorSlot, particle.age);

    if (nextColor !== undefined) {
      particle.colorSlot = nextColor;
      particle.colorRate = [0, 1, 2].map((channel) =>
        keyRate(
          colorFrames,
          nextColor,
          particle.colorValues[nextColor + 1]?.[channel] ?? 0,
          particle.color[channel],
        ),
      ) as Vec3;
    }

    if (integrateAlpha) {
      particle.alpha = Math.max(
        0,
        Math.min(1, particle.alpha + particle.alphaRate),
      );

      const nextAlpha = reachedKey(
        alphaFrames,
        particle.alphaSlot,
        particle.age,
      );

      if (nextAlpha !== undefined) {
        particle.alphaSlot = nextAlpha;
        particle.alpha = Math.max(
          0,
          Math.min(1, particle.alphaValues[nextAlpha]),
        );
        particle.alphaRate = keyRate(
          alphaFrames,
          nextAlpha,
          particle.alphaValues[nextAlpha + 1] ?? 0,
          particle.alpha,
        );
      }
    }
    return particle.age < particle.lifetime;
  }
}
