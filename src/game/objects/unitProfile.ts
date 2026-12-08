import type { SageDocument } from '../../formats/ini/sageIniParser';
import { evaluateMacroBody } from '../../formats/ini/sageIniPreprocessor';
import { readBlockAtLine } from './cahSystem';
import type { IniBlock } from './cahSystem';

export interface UnitLocomotion {
  speed: number;
  turnRate: number;
  turnThreshold: number;
  arrivalDistance: number;
  hasHighSpeedTurns?: boolean;
  surfaces?: string[];
}

export interface ProjectileArc {
  firstHeight: number;
  secondHeight: number;
  firstPercentIndent: number;
  secondPercentIndent: number;
  ignoresTerrainHeight: boolean;
  firstPercentHeight: number;
  secondPercentHeight: number;
  curveFlattenMinDist: number;
}

export interface UnitProjectile {
  template: string;
  arc: ProjectileArc;
  detonationFx?: string;
  groundHitFx?: string;
}

export type PreAttackType = 'PER_SHOT' | 'PER_ATTACK' | 'PER_POSITION' | 'PER_CLIP';

export interface UnitWeapon {
  name: string;
  slot: number;
  range: number;
  minimumRange: number;
  isMelee: boolean;
  preAttackDelay: number;
  preAttackType: PreAttackType;
  delayBetweenShots: number;
  firingDuration: number;
  clipSize: number;
  clipReloadTime: number;
  aimDelta: number;
  weaponSpeed: number;
  minWeaponSpeed: number;
  maxWeaponSpeed: number;
  scalesWeaponSpeed: boolean;
  fireFx?: string;
  preAttackFx?: string;
  projectile?: UnitProjectile;
}

export interface UnitProfile {
  locomotion?: UnitLocomotion;
  weapon?: UnitWeapon;
  radius: number;
}

export interface UnitProfileSources {
  readDefinition(keyword: 'Weapon' | 'Locomotor', name: string): Promise<IniBlock | undefined>;
  readObject(name: string): Promise<SageDocument | undefined>;
  resolveMacro(name: string): string | undefined;
}

export const RETAIL_HZ = 5;
const RETAIL_FRAME_SECONDS = 1 / RETAIL_HZ;
const CLIP_RELOAD_STEP = 3;
const DEFAULT_TURN_TIME_MS = 1000;
export const DEFAULT_TURN_THRESHOLD_DEGREES = 15;
export const DEFAULT_CLOSE_ENOUGH_DIST = 1;
const DEFAULT_PERCENT_HEIGHTS = [0.33, 0.66] as const;
const DEFAULT_RADIUS = 5;
const MAX_MACRO_DEPTH = 4;
const SLOTS = ['PRIMARY', 'SECONDARY', 'TERTIARY'];
const PRE_ATTACK_TYPES: readonly PreAttackType[] = ['PER_SHOT', 'PER_ATTACK', 'PER_POSITION', 'PER_CLIP'];

const lastWritten = (block: IniBlock, key: string) => block.fields.get(key)?.at(-1);

type NumberReader = ReturnType<typeof createNumberReader>;

const createNumberReader = (resolveMacro: (name: string) => string | undefined) => {
  const evaluate = (written: string) => {
    const evaluated = evaluateMacroBody(written, resolveMacro);

    return evaluated && 'value' in evaluated ? evaluated.value : undefined;
  };

  return (tokens: string | readonly string[] | undefined): number | undefined => {
    const written = typeof tokens === 'string' ? tokens : tokens?.join(' ');

    if (written?.trim().startsWith('#')) {
      return evaluate(written);
    }

    let text = typeof tokens === 'string' ? tokens : tokens?.[0];

    for (let depth = 0; text !== undefined && depth <= MAX_MACRO_DEPTH; depth++) {
      const trimmed = text.trim();
      const value = Number(trimmed.replace(/%$/, ''));

      if (trimmed && Number.isFinite(value)) {
        return trimmed.endsWith('%') ? value / 100 : value;
      }
      if (trimmed.startsWith('#')) {
        return evaluate(trimmed);
      }
      text = resolveMacro(trimmed);
    }
    return undefined;
  };
};

export const toRetailFrames = (ms: number): number =>
  Number.isFinite(ms) && ms > 0 ? Math.ceil((Math.ceil(ms) * RETAIL_HZ) / 1000) : 0;

const readFrames = (tokens: string[] | undefined, readNumber: NumberReader): number => {
  const read = (tag: string) => {
    const token = tokens?.find((each) => each.toLowerCase().startsWith(`${tag}:`));

    return token === undefined ? undefined : readNumber(token.slice(tag.length + 1));
  };
  const min = read('min');

  if (min === undefined) {
    return toRetailFrames(readNumber(tokens) ?? 0);
  }
  return (toRetailFrames(min) + toRetailFrames(read('max') ?? min)) / 2;
};

export const toWholeFrames = (ms: number): number => Math.max(1, Math.ceil(ms / (1000 * RETAIL_FRAME_SECONDS))) * RETAIL_FRAME_SECONDS;

const pickLocomotorSet = (object: IniBlock, condition = 'SET_NORMAL') => {
  const sets = object.children.filter((child) => child.keyword.toLowerCase() === 'locomotorset');
  const isCondition = (wanted: string) => (set: IniBlock) => lastWritten(set, 'condition')?.[0]?.toUpperCase() === wanted;

  return sets.find(isCondition(condition)) ?? sets.find(isCondition('SET_NORMAL')) ?? sets[0];
};

const pickWeapon = (object: IniBlock): { name: string; slot: number } | undefined => {
  const sets = object.children.filter((child) => child.keyword.toLowerCase() === 'weaponset');
  const set =
    sets.find((each) => /^none$/i.test(lastWritten(each, 'conditions')?.[0] ?? 'None')) ?? sets[0];
  const weapons = (set?.fields.get('weapon') ?? [])
    .map(([slot, name]) => ({ slot: SLOTS.indexOf(slot?.toUpperCase() ?? ''), name }))
    .filter(({ slot, name }) => slot >= 0 && name && !/^none$/i.test(name))
    .sort((a, b) => a.slot - b.slot);

  return weapons[0];
};

const findArcBehavior = (projectile: IniBlock | undefined) =>
  projectile?.children.find(
    (child) => child.keyword.toLowerCase() === 'behavior' && /^bezierprojectilebehavior$/i.test(child.values[0] ?? ''),
  );

const readArc = (projectile: IniBlock | undefined, readNumber: NumberReader): ProjectileArc => {
  const behavior = findArcBehavior(projectile);
  const read = (key: string, fallback: number) => (behavior && readNumber(lastWritten(behavior, key))) ?? fallback;

  return {
    firstHeight: read('firstheight', 0),
    secondHeight: read('secondheight', 0),
    firstPercentIndent: read('firstpercentindent', 0),
    secondPercentIndent: read('secondpercentindent', 1),
    ignoresTerrainHeight: /^yes$/i.test((behavior && lastWritten(behavior, 'ignoreterrainheight')?.[0]) ?? ''),
    firstPercentHeight: read('firstpercentheight', DEFAULT_PERCENT_HEIGHTS[0]),
    secondPercentHeight: read('secondpercentheight', DEFAULT_PERCENT_HEIGHTS[1]),
    curveFlattenMinDist: read('curveflattenmindist', 0),
  };
};

const readWeapon = async (
  name: string,
  slot: number,
  block: IniBlock,
  sources: UnitProfileSources,
  readNumber: NumberReader,
): Promise<UnitWeapon> => {
  const number = (key: string, fallback = 0) => readNumber(lastWritten(block, key)) ?? fallback;
  const frames = (key: string) => readFrames(lastWritten(block, key), readNumber);
  const reloadFrames = frames('clipreloadtime');
  const flag = (key: string) => /^yes$/i.test(lastWritten(block, key)?.[0] ?? '');
  const text = (key: string) => {
    const value = lastWritten(block, key)?.[0];

    return value && !/^none$/i.test(value) ? value : undefined;
  };
  const nuggets = block.children.filter((child) => child.keyword.toLowerCase() === 'projectilenugget');
  const nugget = nuggets.find((each) => !each.fields.has('requiredupgradenames')) ?? nuggets[0];
  const template = nugget && lastWritten(nugget, 'projectiletemplatename')?.[0];
  const warheadName = nugget && lastWritten(nugget, 'warheadtemplatename')?.[0];
  const [projectileObject, warhead] = await Promise.all([
    template ? attempt(async () => { const parsed = await sources.readObject(template); return parsed && findObjectBlock(parsed); }) : undefined,
    warheadName ? attempt(() => sources.readDefinition('Weapon', warheadName)) : undefined,
  ]);
  const preAttackType = (lastWritten(block, 'preattacktype')?.[0] ?? '').toUpperCase() as PreAttackType;
  const detonationFx = warhead && lastWritten(warhead, 'firefx')?.[0];
  const arcBehavior = findArcBehavior(projectileObject);
  const groundHitFx = arcBehavior && lastWritten(arcBehavior, 'groundhitfx')?.[0];

  return {
    name,
    slot,
    range: number('attackrange'),
    minimumRange: number('minimumattackrange'),
    isMelee: flag('meleeweapon'),
    preAttackDelay: frames('preattackdelay') / RETAIL_HZ,
    preAttackType: PRE_ATTACK_TYPES.includes(preAttackType) ? preAttackType : 'PER_SHOT',
    delayBetweenShots: frames('delaybetweenshots') / RETAIL_HZ,
    firingDuration: frames('firingduration') / RETAIL_HZ,
    clipSize: Math.max(0, Math.floor(number('clipsize'))),
    clipReloadTime: (Math.floor(reloadFrames / CLIP_RELOAD_STEP) * CLIP_RELOAD_STEP) / RETAIL_HZ,
    aimDelta: (number('acceptableaimdelta') * Math.PI) / 180,
    weaponSpeed: number('weaponspeed'),
    minWeaponSpeed: number('minweaponspeed'),
    maxWeaponSpeed: number('maxweaponspeed'),
    scalesWeaponSpeed: flag('scaleweaponspeed'),
    fireFx: text('firefx'),
    preAttackFx: text('preattackfx'),
    projectile: template
      ? {
          template,
          arc: readArc(projectileObject, readNumber),
          ...(detonationFx && !/^none$/i.test(detonationFx) ? { detonationFx } : {}),
          ...(groundHitFx && !/^none$/i.test(groundHitFx) ? { groundHitFx } : {}),
        }
      : undefined,
  };
};

export const readUnitWeapon = (name: string, slot: number, block: IniBlock, sources: UnitProfileSources): Promise<UnitWeapon | undefined> =>
  attempt(() =>
    readWeapon(
      name,
      slot,
      block,
      sources,
      createNumberReader((macro) => {
        try {
          return sources.resolveMacro(macro);
        } catch {
          return undefined;
        }
      }),
    ),
  );

const readRadius = (object: IniBlock, readNumber: NumberReader) => {
  const major = readNumber(lastWritten(object, 'geometrymajorradius')) ?? DEFAULT_RADIUS;
  const minor = readNumber(lastWritten(object, 'geometryminorradius')) ?? 0;

  return /^box$/i.test(lastWritten(object, 'geometry')?.[0] ?? '') ? Math.hypot(major, minor) : major;
};

export const findObjectBlock = (parsed: SageDocument): IniBlock | undefined => {
  const block = parsed.blocks.find((each) => /^(object|childobject|objectreskin)$/i.test(each.keyword));

  return block && readBlockAtLine(parsed, block.startLine);
};

export const readObjectUnitProfile = async (parsed: SageDocument, sources: UnitProfileSources): Promise<UnitProfile> => {
  const object = findObjectBlock(parsed);

  return object ? readUnitProfile(object, sources) : { radius: DEFAULT_RADIUS };
};

export const readUnitProfile = async (object: IniBlock, sources: UnitProfileSources): Promise<UnitProfile> => {
  const readNumber = createNumberReader((name) => {
    try {
      return sources.resolveMacro(name);
    } catch {
      return undefined;
    }
  });
  const set = pickLocomotorSet(object);
  const speed = set && readNumber(lastWritten(set, 'speed'));
  const locomotorName = set && lastWritten(set, 'locomotor')?.[0];
  const picked = pickWeapon(object);
  const [locomotor, weaponBlock] = await Promise.all([
    locomotorName ? attempt(() => sources.readDefinition('Locomotor', locomotorName)) : undefined,
    picked ? attempt(() => sources.readDefinition('Weapon', picked.name)) : undefined,
  ]);
  const weapon =
    picked && weaponBlock ? await attempt(() => readWeapon(picked.name, picked.slot, weaponBlock, sources, readNumber)) : undefined;

  return {
    radius: readRadius(object, readNumber),
    ...(speed !== undefined && Number.isFinite(speed) ? { locomotion: readLocomotion(Math.max(speed, 0), locomotor, readNumber) } : {}),
    ...(weapon ? { weapon } : {}),
  };
};

const readLocomotion = (speed: number, locomotor: IniBlock | undefined, readNumber: NumberReader): UnitLocomotion => {
  const read = (key: string) => {
    const value = locomotor && readNumber(lastWritten(locomotor, key));

    return value !== undefined && Number.isFinite(value) ? value : undefined;
  };
  const turnTime = read('turntime');
  const closeEnough = read('closeenoughdist');
  const surfaces = (locomotor && lastWritten(locomotor, 'surfaces'))?.map((surface) => surface.toUpperCase());

  return {
    speed,
    turnRate: (2 * Math.PI) / toWholeFrames(turnTime && turnTime > 0 ? turnTime : DEFAULT_TURN_TIME_MS),
    turnThreshold: ((read('turnthreshold') ?? DEFAULT_TURN_THRESHOLD_DEGREES) * Math.PI) / 180,
    arrivalDistance: closeEnough && closeEnough > 0 ? closeEnough : DEFAULT_CLOSE_ENOUGH_DIST,
    ...(/^yes$/i.test((locomotor && lastWritten(locomotor, 'enablehighspeedturnmodelconditions')?.[0]) ?? '')
      ? { hasHighSpeedTurns: true }
      : {}),
    ...(surfaces?.length ? { surfaces } : {}),
  };
};

const attempt = async <T>(read: () => Promise<T> | T): Promise<T | undefined> => {
  try {
    return await read();
  } catch {
    return undefined;
  }
};
