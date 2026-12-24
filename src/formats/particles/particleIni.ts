import { readFxEffect } from './fxEffects';
import { parseIniNumber } from './particleDefinitions';
import type { IniDefinition, IniLine } from './particleDefinitions';
import type { FxEffect } from './fxEffects';
import type { ParticleDef, Range, Vec3, Velocity, Volume, Wind } from './particleDef';
import type { SageToken } from '../ini/sageIniParser';

export interface FxNugget {
  system: string;
  module: number;
  count: number;
  offset: Vec3;
  radius: Range;
  height: Range;
  initialDelay: Range;
  systemLife?: number;
}

export interface FxSound {
  name: string;
  module: number;
}

interface FxListEntryBase {
  module: number;
  stopsList: boolean;
  isMuted?: boolean;
}

export type FxListEntry =
  | (FxListEntryBase & { kind: 'particleSystem'; nugget: FxNugget })
  | (FxListEntryBase & { kind: 'sound'; sound: FxSound })
  | (FxListEntryBase & { kind: 'effect'; effect: FxEffect });

export interface FxListDef {
  name: string;
  entries: FxListEntry[];
  nuggets: FxNugget[];
  sounds: FxSound[];
  effects: FxEffect[];
}

const RANGE_ZERO: Range = { low: 0, high: 0 };
const MAX_NUGGET_COUNT = 16;
const RANGE_ONE: Range = { low: 1, high: 1 };

const readRange = (values: SageToken[]): Range | undefined => {
  const numbers = values.map((value) => parseIniNumber(value.text));

  if (numbers.length === 1 && !isNaN(numbers[0])) {
    return { low: numbers[0], high: numbers[0] };
  }
  if (numbers.length >= 2 && !isNaN(numbers[0]) && !isNaN(numbers[1])) {
    return { low: numbers[0], high: numbers[1] };
  }
  return undefined;
};

const coordOf = (values: SageToken[]): Vec3 => {
  const out: Vec3 = [0, 0, 0];

  values.slice(0, 3).forEach((value, index) => {
    const number = parseIniNumber(value.text);

    out[index] = isNaN(number) ? 0 : number;
  });
  return out;
};

const flagOf = (values: SageToken[]) => /^yes$/i.test(values[0]?.text ?? '');

const numberOf = (values: SageToken[], fallback: number) => {
  const number = parseIniNumber(values[0]?.text ?? '');

  return isNaN(number) ? fallback : number;
};

const blankDef = (name: string, form: 'block' | 'flat'): ParticleDef => ({
  name,
  form,
  shader: 'ADDITIVE',
  type: 'PARTICLE',
  lifetime: { ...RANGE_ZERO },
  systemLifetime: 0,
  initialDelay: { ...RANGE_ZERO },
  burstCount: { ...RANGE_ZERO },
  burstDelay: { ...RANGE_ZERO },
  size: { ...RANGE_ZERO },
  startSizeRate: { ...RANGE_ZERO },
  oneShot: false,
  groundAligned: false,
  upTowardsEmitter: false,
  volume: { type: 'point' },
  velocity: {
    type: 'ortho',
    x: { ...RANGE_ZERO },
    y: { ...RANGE_ZERO },
    z: { ...RANGE_ZERO },
  },
  gravity: 0,
  drift: [0, 0, 0],
  velocityDamping: { ...RANGE_ZERO },
  attachToBone: false,
  sizeRate: { ...RANGE_ZERO },
  sizeRateDamping: { ...RANGE_ONE },
  angleZ: { ...RANGE_ZERO },
  angularRateZ: { ...RANGE_ZERO },
  angularDamping: { ...RANGE_ONE },
  colors: Array.from({ length: 8 }, () => ({
    rgb: [0, 0, 0] as Vec3,
    frame: 0,
  })),
  alphas: Array.from({ length: 8 }, () => ({
    value: { ...RANGE_ZERO },
    frame: 0,
  })),
  hasAlphaBlock: false,
  colorScale: { ...RANGE_ZERO },
  slavePosOffset: [0, 0, 0],
});

const flatVolume = (fields: Map<string, SageToken[]>): Volume => {
  const get = (key: string) => fields.get(key.toLowerCase()) ?? [];
  const hollow = flagOf(get('IsHollow'));

  switch ((get('VolumeType')[0]?.text ?? 'POINT').toUpperCase()) {
    case 'LINE':
      return {
        type: 'line',
        start: coordOf(get('VolLineStart')),
        end: coordOf(get('VolLineEnd')),
      };
    case 'BOX':
      return { type: 'box', halfSize: coordOf(get('VolBoxHalfSize')), hollow };
    case 'SPHERE':
      return {
        type: 'sphere',
        radius: numberOf(get('VolSphereRadius'), 0),
        hollow,
      };
    case 'CYLINDER':
      return {
        type: 'cylinder',
        radius: numberOf(get('VolCylinderRadius'), 0),
        radiusRate: 0,
        length: numberOf(get('VolCylinderLength'), 0),
        offset: [0, 0, 0],
        hollow,
      };
    default:
      return { type: 'point' };
  }
};

const flatVelocity = (fields: Map<string, SageToken[]>): Velocity => {
  const range = (key: string) =>
    readRange(fields.get(key.toLowerCase()) ?? []) ?? { ...RANGE_ZERO };

  switch ((fields.get('velocitytype')?.[0]?.text ?? 'ORTHO').toUpperCase()) {
    case 'SPHERICAL':
      return { type: 'spherical', speed: range('VelSpherical') };
    case 'HEMISPHERICAL':
      return { type: 'hemispherical', speed: range('VelHemispherical') };
    case 'CYLINDRICAL':
      return {
        type: 'cylindrical',
        radial: range('VelCylindricalRadial'),
        normal: range('VelCylindricalNormal'),
      };
    case 'OUTWARD':
      return {
        type: 'outward',
        speed: range('VelOutward'),
        otherSpeed: range('VelOutwardOther'),
      };
    default:
      return {
        type: 'ortho',
        x: range('VelOrthoX'),
        y: range('VelOrthoY'),
        z: range('VelOrthoZ'),
      };
  }
};

const moduleVolume = (
  type: string,
  fields: Map<string, SageToken[]>,
): Volume => {
  const get = (key: string) => fields.get(key.toLowerCase()) ?? [];
  const hollow = flagOf(get('IsHollow'));

  switch (type.toLowerCase()) {
    case 'pointemissionvolume':
      return { type: 'point' };
    case 'lineemissionvolume':
    case 'lightningemission':
      return {
        type: 'line',
        start: coordOf(get('StartPoint')),
        end: coordOf(get('EndPoint')),
      };
    case 'boxemissionvolume':
      return { type: 'box', halfSize: coordOf(get('HalfSize')), hollow };
    case 'sphereemissionvolume':
      return { type: 'sphere', radius: numberOf(get('Radius'), 0), hollow };
    case 'cylinderemissionvolume':
      return {
        type: 'cylinder',
        radius: numberOf(get('Radius'), 0),
        radiusRate: numberOf(get('RadiusRate'), 0),
        length: numberOf(get('Length'), 0),
        offset: coordOf(get('Offset')),
        hollow,
      };
    default:
      return { type: 'unread', module: type };
  }
};

const moduleVelocity = (
  type: string,
  fields: Map<string, SageToken[]>,
): Velocity => {
  const range = (key: string) =>
    readRange(fields.get(key.toLowerCase()) ?? []) ?? { ...RANGE_ZERO };

  switch (type.toLowerCase()) {
    case 'sphericalemissionvelocity':
      return { type: 'spherical', speed: range('Speed') };
    case 'hemisphericalemissionvelocity':
      return { type: 'hemispherical', speed: range('Speed') };
    case 'cylindricalemissionvelocity':
      return {
        type: 'cylindrical',
        radial: range('Radial'),
        normal: range('Normal'),
      };
    case 'outwardemissionvelocity':
      return {
        type: 'outward',
        speed: range('Speed'),
        otherSpeed: range('OtherSpeed'),
      };
    default:
      return { type: 'ortho', x: range('X'), y: range('Y'), z: range('Z') };
  }
};

const readWind = (fields: Map<string, SageToken[]>): Wind => {
  const number = (key: string, fallback: number) =>
    numberOf(fields.get(key.toLowerCase()) ?? [], fallback);
  const pair = (prefix: string): Range => ({
    low: number(`${prefix}Min`, 0),
    high: number(`${prefix}Max`, 0),
  });
  const motion = (fields.get('windmotion')?.[0]?.text ?? '').toLowerCase();

  return {
    motion:
      motion === 'pingpong'
        ? 'pingpong'
        : motion === 'circular'
          ? 'circular'
          : 'none',
    strength: number('WindStrength', 2),
    fullStrengthDist: number('WindFullStrengthDist', 75),
    zeroStrengthDist: number('WindZeroStrengthDist', 200),
    angleChange: pair('WindAngleChange'),
    start: pair('WindPingPongStartAngle'),
    end: pair('WindPingPongEndAngle'),
  };
};

const createFieldMap = (lines: IniLine[]) =>
  new Map(
    lines.map((entry) => [entry.keyword.text.toLowerCase(), entry.values]),
  );

const applyCommonFields = (def: ParticleDef, lines: IniLine[]): void => {
  for (const { keyword, values } of lines) {
    const key = keyword.text.toLowerCase();
    const range = readRange(values);
    const keySlot = /^(color|alpha)([1-8])$/.exec(key);

    if (keySlot) {
      const slot = Number(keySlot[2]) - 1;
      const numbers = values.map((value) => parseIniNumber(value.text));

      if (keySlot[1] === 'color' && numbers.length >= 4) {
        def.colors[slot] = {
          rgb: [numbers[0] / 255, numbers[1] / 255, numbers[2] / 255],
          frame: Math.max(0, numbers[3] || 0),
        };
      } else if (keySlot[1] === 'alpha' && numbers.length >= 3) {
        def.alphas[slot] = {
          value: { low: numbers[0], high: numbers[1] },
          frame: Math.max(0, numbers[2] || 0),
        };
      }
      continue;
    }

    switch (key) {
      case 'particlename':
        def.particleName = values[0]?.text;
        break;
      case 'shader':
        def.shader = (values[0]?.text ?? 'ADDITIVE').toUpperCase();
        break;
      case 'type':
        def.type = (values[0]?.text ?? 'PARTICLE').toUpperCase();
        break;
      case 'priority':
        def.priority = values[0]?.text;
        break;
      case 'systemlifetime':
        def.systemLifetime = range ? (range.low + range.high) / 2 : 0;
        break;
      case 'isoneshot':
        def.oneShot = flagOf(values);
        break;
      case 'isgroundaligned':
        def.groundAligned = flagOf(values);
        break;
      case 'isparticleuptowardsemitter':
        def.upTowardsEmitter = flagOf(values);
        break;
      case 'slavesystem':
        def.slaveSystem = values[0]?.text;
        break;
      case 'slaveposoffset':
        def.slavePosOffset = coordOf(values);
        break;
      case 'perparticleattachedsystem':
        def.perParticleSystem = values[0]?.text;
        break;
      case 'gravity':
        def.gravity = numberOf(values, 0);
        break;
      case 'driftvelocity':
        def.drift = coordOf(values);
        break;
      case 'particlesattachtobone':
        def.attachToBone = flagOf(values);
        break;
      default: {
        const target = (
          {
            lifetime: 'lifetime',
            initialdelay: 'initialDelay',
            burstcount: 'burstCount',
            burstdelay: 'burstDelay',
            size: 'size',
            startsizerate: 'startSizeRate',
            velocitydamping: 'velocityDamping',
            sizerate: 'sizeRate',
            sizeratedamping: 'sizeRateDamping',
            anglez: 'angleZ',
            angularratez: 'angularRateZ',
            angulardamping: 'angularDamping',
            colorscale: 'colorScale',
          } as Record<string, keyof ParticleDef>
        )[key];

        if (target && range) {
          (def as unknown as Record<string, Range>)[target] = range;
        }
      }
    }
  }
};

export const readParticleDef = (definition: IniDefinition): ParticleDef => {
  const flat = definition.keyword === 'ParticleSystem';
  const def = blankDef(definition.name, flat ? 'flat' : 'block');

  applyCommonFields(def, definition.lines);

  if (flat) {
    const fields = createFieldMap(definition.lines);

    def.volume = flatVolume(fields);
    def.velocity = flatVelocity(fields);
    def.hasAlphaBlock = true;
    if (fields.has('windmotion')) {
      def.wind = readWind(fields);
    }
    return def;
  }

  const modules = new Map(
    definition.modules.map((module, index) => [
      module.slot.toLowerCase(),
      {
        type: module.type,
        lines: definition.lines.filter((line) => line.moduleIndex === index),
      },
    ]),
  );

  const volume = modules.get('emissionvolume');
  const velocity = modules.get('emissionvelocity');
  const emitter = modules.get('emitter');
  const draw = modules.get('draw');
  const wind = modules.get('wind');
  const event = modules.get('event');

  if (emitter) {
    const fields = createFieldMap(emitter.lines);

    def.volume = flatVolume(fields);
    def.velocity = flatVelocity(fields);
  }
  if (volume) {
    def.volume = moduleVolume(volume.type, createFieldMap(volume.lines));
  }
  if (velocity) {
    def.velocity = moduleVelocity(velocity.type, createFieldMap(velocity.lines));
  }
  def.hasAlphaBlock = modules.has('alpha');
  if (draw) {
    def.drawModule = draw.type;

    const fields = createFieldMap(draw.lines);
    const totalFrames = numberOf(fields.get('totalframes') ?? [], 0);
    const framesPerRow = numberOf(fields.get('framesperrow') ?? [], 0);

    if (totalFrames > 0 && framesPerRow > 0) {
      def.flipbook = {
        totalFrames,
        framesPerRow,
        speed: numberOf(fields.get('speedmultiplier') ?? [], 1),
      };
    }
  }
  if (wind) {
    def.wind = readWind(createFieldMap(wind.lines));
  }
  if (event && /terraincollision/i.test(event.type)) {
    const fields = createFieldMap(event.lines);

    def.event = {
      fx: fields.get('eventfx')?.[0]?.text,
      heightOffset: numberOf(fields.get('heightoffset') ?? [], 0),
      killAfterEvent: flagOf(fields.get('killafterevent') ?? []),
    };
  }
  return def;
};

const readFxListEntry = (
  slot: string,
  module: number,
  fields: Map<string, SageToken[]>,
): FxListEntry => {
  const stopsList = flagOf(fields.get('stopifnuggetplayed') ?? []);
  const name = fields.get('name')?.[0]?.text;

  if (name && /^particlesystem$/i.test(slot)) {
    const systemLife = numberOf(fields.get('systemlife') ?? [], NaN);

    return {
      kind: 'particleSystem',
      module,
      stopsList,
      nugget: {
        system: name,
        module,
        offset: coordOf(fields.get('offset') ?? []),
        radius: readRange(fields.get('radius') ?? []) ?? { ...RANGE_ZERO },
        height: readRange(fields.get('height') ?? []) ?? { ...RANGE_ZERO },
        initialDelay: readRange(fields.get('initialdelay') ?? []) ?? {
          ...RANGE_ZERO,
        },
        count: Math.min(
          MAX_NUGGET_COUNT,
          Math.max(1, Math.round(numberOf(fields.get('count') ?? [], 1))),
        ),
        ...(isNaN(systemLife) ? {} : { systemLife }),
      },
    };
  }
  if (name && /^sound$/i.test(slot)) {
    return { kind: 'sound', module, stopsList, sound: { name, module } };
  }
  return {
    kind: 'effect',
    module,
    stopsList,
    effect: readFxEffect(slot, module, fields, parseIniNumber),
  };
};

export const readFxList = (definition: IniDefinition): FxListDef => {
  const entries = definition.modules.map((module, index) =>
    readFxListEntry(
      module.slot,
      index,
      createFieldMap(
        definition.lines.filter((line) => line.moduleIndex === index),
      ),
    ),
  );

  return {
    name: definition.name,
    entries,
    nuggets: entries.flatMap((entry) =>
      entry.kind === 'particleSystem' ? [entry.nugget] : [],
    ),
    sounds: entries.flatMap((entry) =>
      entry.kind === 'sound' ? [entry.sound] : [],
    ),
    effects: entries.flatMap((entry) =>
      entry.kind === 'effect' ? [entry.effect] : [],
    ),
  };
};

export const findStartedNames = (
  def: ParticleDef | FxListDef,
): { systems: string[]; fxLists: string[] } =>
  'nuggets' in def
    ? {
        systems: def.nuggets.map((nugget) => nugget.system),
        fxLists: def.effects.flatMap((effect) =>
          effect.fxList ? [effect.fxList] : [],
        ),
      }
    : {
        systems: [def.slaveSystem, def.perParticleSystem].filter(
          (name): name is string => !!name,
        ),
        fxLists: def.event?.fx ? [def.event.fx] : [],
      };

export const readFxDefinition = (definition: IniDefinition): ParticleDef | FxListDef =>
  definition.keyword === 'FXList' ? readFxList(definition) : readParticleDef(definition);
