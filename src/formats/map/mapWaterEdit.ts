import { findChunk, type MapFile, type MapSplice } from './mapFile';
import {
  RIVER_VERSIONS,
  STANDING_WATER_VERSION,
  WAVE_SETTING_KEYS,
  WAVE_VERSIONS,
  writeRivers,
  writeStandingWater,
  writeStandingWaves,
  type MapRiver,
  type MapRiverLine,
  type MapStandingWater,
  type MapStandingWave,
  type MapWaveSettings,
} from './mapWater';
import { findUnencodableCharacters } from '../../core/windows1252';
import { l10n } from '../../core/l10n';

export type WaterTarget = 'lake' | 'river' | 'wave';

export interface WaterRecords {
  lake: MapStandingWater;
  river: MapRiver;
  wave: MapStandingWave;
}

export type WaterFields<T extends WaterTarget> = Partial<Omit<WaterRecords[T], 'id' | 'settings'>> &
  (T extends 'wave' ? { settings?: Partial<MapWaveSettings> } : unknown);

export type WaterEdit = {
  [T in WaterTarget]:
    | { kind: 'waterAdd'; target: T; fields: WaterFields<T> }
    | { kind: 'waterSet'; target: T; index: number; fields: WaterFields<T> }
    | { kind: 'waterDelete'; target: T; index: number };
}[WaterTarget];

export type WaterDraft = { [T in WaterTarget]?: (WaterRecords[T] | null)[] };

export const MAX_WATER_POINTS = 4096;

export const MIN_LAKE_POINTS = 3;

export const MIN_LINE_POINTS = 2;

export const WATER_CHUNK_NAMES: Record<WaterTarget, string> = {
  lake: 'StandingWaterAreas',
  river: 'RiverAreas',
  wave: 'StandingWaveAreas',
};

const TARGET_NOUNS: Record<WaterTarget, string> = { lake: l10n.t('water area'), river: 'river', wave: l10n.t('wave line') };

export const DEFAULT_LAKE: Omit<MapStandingWater, 'id' | 'name' | 'points' | 'height'> = {
  layerName: '',
  uvScrollSpeed: Math.fround(0.06),
  additiveBlend: false,
  bumpTexture: 'WaterRippleBump.tga',
  skyTexture: 'SkyEnv.tga',
  fxShader: 'Wtr_Moat.W3D',
  depthColors: 'LUTDepthTint.tga',
};

export const DEFAULT_RIVER: Omit<MapRiver, 'id' | 'name' | 'lines' | 'height'> = {
  layerName: '',
  uvScrollSpeed: Math.fround(0.06),
  additiveBlend: true,
  riverTexture: 'TWWaterEmpty.tga',
  noiseTexture: 'Noise0000.tga',
  alphaEdgeTexture: 'TWAlphaEdge.tga',
  sparkleTexture: 'WaterSurfaceBubbles.tga',
  color: [255, 255, 255],
  reserved: 0,
  alpha: 1,
  minimumWaterLod: 'Medium',
};

export const DEFAULT_WAVE: Omit<MapStandingWave, 'id' | 'name' | 'points'> = {
  layerName: '',
  uvScrollSpeed: 0,
  additiveBlend: false,
  reserved: 0,
  settings: {
    finalWidth: 28,
    finalHeight: 18,
    initialWidthFraction: 50,
    initialHeightFraction: 100,
    initialVelocity: 5,
    timeToFade: 2000,
    timeToCompress: 1000,
    timeOffsetSecondWave: 3000,
    distanceFromShore: 40,
  },
  waveTexture: 'wave256.tga',
  pcaWave: 0,
};

const readRecords = <T extends WaterTarget>(map: MapFile, target: T): WaterRecords[T][] | undefined => {
  const records = (target === 'lake' ? map.standingWater : target === 'river' ? map.rivers : map.waves) as WaterRecords[T][] | undefined;

  return records ?? (findChunk(map.chunks, WATER_CHUNK_NAMES[target]) ? undefined : []);
};

export const getNewWaterFields = <T extends WaterTarget>(map: MapFile, target: T): Omit<WaterRecords[T], 'id'> => {
  const first = readRecords(map, target)?.[0];
  let fields: Record<string, unknown>;

  if (target === 'lake') {
    const lake = first as MapStandingWater | undefined;

    fields = { ...(lake ?? DEFAULT_LAKE), name: '', points: [], height: lake?.height ?? 0 };
  } else if (target === 'river') {
    const river = first as MapRiver | undefined;

    fields = { ...(river ?? DEFAULT_RIVER), color: [...(river ?? DEFAULT_RIVER).color], name: '', lines: [], height: river?.height ?? 0 };
  } else {
    const wave = (first as MapStandingWave | undefined) ?? DEFAULT_WAVE;

    fields = { ...wave, settings: { ...wave.settings }, name: '', points: [] };
  }
  delete fields.id;
  return fields as unknown as Omit<WaterRecords[T], 'id'>;
};

const fail = (message: string): never => {
  throw new Error(message);
};

const checkString = (key: string, value: unknown): string => {
  if (typeof value !== 'string') {
    return fail(l10n.t('{0} must be text', key));
  }
  if (value.length > 255) {
    return fail(l10n.t('{0} holds up to 255 characters', key));
  }
  if (findUnencodableCharacters(value).length) {
    return fail(l10n.t('{0} holds a character a map cannot store', key));
  }
  return value;
};

const checkFloat = (key: string, value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 3.4e38 ? value : fail(l10n.t('{0} must be a number', key));

const checkWord = (key: string, value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff ? value : fail(l10n.t('{0} must be a whole number from 0', key));

const checkByte = (key: string, value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255 ? value : fail(l10n.t('{0} must be 0 to 255', key));

const checkFlag = (key: string, value: unknown): boolean => (typeof value === 'boolean' ? value : fail(l10n.t('{0} must be on or off', key)));

const checkPoint = (value: unknown): [number, number] =>
  Array.isArray(value) && value.length === 2 ? [checkFloat(l10n.t('A point'), value[0]), checkFloat(l10n.t('A point'), value[1])] : fail(l10n.t('A point holds two numbers'));

const checkList = (key: string, value: unknown): unknown[] =>
  Array.isArray(value) ? (value.length <= MAX_WATER_POINTS ? value : fail(l10n.t('{0} holds up to {1}', key, MAX_WATER_POINTS))) : fail(l10n.t('{0} must be a list', key));

const FIELD_CHECKS: { [T in WaterTarget]: Record<string, (key: string, value: unknown) => unknown> } = {
  lake: {
    name: checkString,
    layerName: checkString,
    uvScrollSpeed: checkFloat,
    additiveBlend: checkFlag,
    bumpTexture: checkString,
    skyTexture: checkString,
    points: (key, value) => checkList(key, value).map(checkPoint),
    height: checkWord,
    fxShader: checkString,
    depthColors: checkString,
  },
  river: {
    name: checkString,
    layerName: checkString,
    uvScrollSpeed: checkFloat,
    additiveBlend: checkFlag,
    riverTexture: checkString,
    noiseTexture: checkString,
    alphaEdgeTexture: checkString,
    sparkleTexture: checkString,
    color: (key, value) =>
      Array.isArray(value) && value.length === 3 ? value.map((channel) => checkByte(key, channel)) : fail(l10n.t('{0} holds three channels', key)),
    reserved: checkByte,
    alpha: checkFloat,
    height: checkWord,
    minimumWaterLod: checkString,
    lines: (key, value) =>
      checkList(key, value).map((line): MapRiverLine => {
        const { a, b } = (line ?? {}) as Partial<MapRiverLine>;

        return { a: checkPoint(a), b: checkPoint(b) };
      }),
  },
  wave: {
    name: checkString,
    layerName: checkString,
    uvScrollSpeed: checkFloat,
    additiveBlend: checkFlag,
    points: (key, value) => checkList(key, value).map(checkPoint),
    reserved: checkWord,
    waveTexture: checkString,
    pcaWave: checkWord,
    settings: (key, value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return fail(l10n.t('{0} must be a set of numbers', key));
      }

      const entries = Object.entries(value);

      entries.forEach(([name]) => (WAVE_SETTING_KEYS as readonly string[]).includes(name) || fail(l10n.t('{0} is not a wave setting', name)));
      return Object.fromEntries(entries.map(([name, setting]) => [name, checkWord(name, setting)]));
    },
  },
};

const checkFields = <T extends WaterTarget>(target: T, fields: unknown): WaterFields<T> => {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    return fail(l10n.t('This water edit is not one the map editor sends'));
  }

  const checks = FIELD_CHECKS[target];

  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, (checks[key] ?? (() => fail(l10n.t('A {0} has no {1}', TARGET_NOUNS[target], key))))(key, value)]),
  ) as WaterFields<T>;
};

const checkShape = (target: WaterTarget, fields: { points?: unknown[]; lines?: unknown[] }): void => {
  if (target === 'lake' && fields.points && fields.points.length < MIN_LAKE_POINTS) {
    fail(l10n.t('A lake needs at least {0} points.', MIN_LAKE_POINTS));
  }
  if (target === 'river' && fields.lines && fields.lines.length < MIN_LINE_POINTS) {
    fail(l10n.t('A river needs at least {0} cross-sections.', MIN_LINE_POINTS));
  }
  if (target === 'wave' && fields.points && fields.points.length < MIN_LINE_POINTS) {
    fail(l10n.t('A wave line needs at least {0} points.', MIN_LINE_POINTS));
  }
};

const mergeFields = <T extends WaterTarget>(record: Omit<WaterRecords[T], 'id'>, fields: WaterFields<T>): Omit<WaterRecords[T], 'id'> => {
  const settings = (fields as { settings?: Partial<MapWaveSettings> }).settings;
  const merged = { ...record, ...fields } as unknown as Omit<WaterRecords[T], 'id'>;

  if (settings) {
    (merged as Omit<MapStandingWave, 'id'>).settings = { ...(record as Omit<MapStandingWave, 'id'>).settings, ...settings };
  }
  return merged;
};

const isWaterTarget = (target: unknown): target is WaterTarget => target === 'lake' || target === 'river' || target === 'wave';

export const addWaterEdit = (draft: WaterDraft, map: MapFile, edit: WaterEdit): void => {
  const { target } = edit;

  if (!isWaterTarget(target)) {
    fail(l10n.t('This water edit is not one the map editor sends'));
  }

  const read = readRecords(map, target);

  if (!read) {
    fail(l10n.t('The {0} chunk could not be read, so it is kept', WATER_CHUNK_NAMES[target]));
  }

  const records = (draft[target] ??= [...read!] as never) as (WaterRecords[typeof target] | null)[];

  if (edit.kind === 'waterAdd') {
    const fields = checkFields(target, edit.fields);
    const start = getNewWaterFields(map, target);

    checkShape(target, { points: [], lines: [], ...fields } as { points?: unknown[]; lines?: unknown[] });

    const id = records.reduce((highest, record) => Math.max(highest, record?.id ?? 0), 0) + 1;

    records.push({ ...mergeFields(start, fields), id } as WaterRecords[typeof target]);
    return;
  }

  const record = Number.isInteger(edit.index) && edit.index >= 0 && edit.index < read!.length ? records[edit.index] : undefined;

  if (!record) {
    fail(l10n.t('There is no such {0}', TARGET_NOUNS[target]));
  }
  if (edit.kind === 'waterDelete') {
    records[edit.index] = null;
    return;
  }

  const fields = checkFields(target, edit.fields);

  checkShape(target, fields as { points?: unknown[]; lines?: unknown[] });
  records[edit.index] = { ...mergeFields(record!, fields), id: record!.id } as WaterRecords[typeof target];
};

const NEW_CHUNK_VERSIONS: Record<WaterTarget, number> = {
  lake: STANDING_WATER_VERSION,
  river: RIVER_VERSIONS[RIVER_VERSIONS.length - 1],
  wave: WAVE_VERSIONS[WAVE_VERSIONS.length - 1],
};

export const toWaterSplices = (
  map: MapFile,
  draft: WaterDraft,
  buildChunk: (name: string, version: number, payload: Uint8Array) => Uint8Array,
): { splices: MapSplice[]; appended: Uint8Array[] } => {
  const splices: MapSplice[] = [];
  const appended: Uint8Array[] = [];

  for (const target of ['lake', 'river', 'wave'] as const) {
    const records = draft[target]?.filter((record) => record !== null);

    if (!records) {
      continue;
    }

    const name = WATER_CHUNK_NAMES[target];
    const chunk = findChunk(map.chunks, name);
    const version = chunk?.version ?? NEW_CHUNK_VERSIONS[target];
    const payload =
      target === 'lake'
        ? writeStandingWater(records as MapStandingWater[])
        : target === 'river'
          ? writeRivers(records as MapRiver[])
          : writeStandingWaves(records as MapStandingWave[], version);

    if (chunk) {
      splices.push({ start: chunk.start, end: chunk.end, bytes: payload });
    } else {
      appended.push(buildChunk(name, version, payload));
    }
  }
  return { splices, appended };
};
