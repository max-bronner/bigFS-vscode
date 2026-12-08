import { DEFAULT_BASE_HEIGHT, DEFAULT_BORDER, MAX_BASE_HEIGHT, checkMapSize, planStarts, type PlannedStart, type SizeCheck } from '../../formats/map/mapBuilder';
import { CELL_SIZE } from '../../formats/map/mapGround';
import { MAX_SKIRMISH_PLAYERS, getStartWaypointName } from '../../formats/map/mapSides';
import { DEFAULT_GENERATOR_SETTINGS, START_LAYOUTS, getLayoutSymmetry, type GeneratorSettings, type StartLayout } from './generatorSettings';
import { planLayoutAnchors } from './layoutAnchors';
import { l10n } from '../../core/l10n';

export type SetupGame = 'rotwk' | 'bfme2';

export interface BaseSetup {
  width: number;
  length: number;
  border: number;
  baseTexture: string;
  baseHeight: number;
  players: number;
  layout: StartLayout;
  weather: number;
  game: SetupGame;
  hasPreview: boolean;
}

export const SIZE_CHIPS = [
  { label: l10n.t('Small'), size: 300 },
  { label: l10n.t('Medium'), size: 450 },
  { label: l10n.t('Large'), size: 600 },
] as const;

export const SETUP_GAMES: readonly { value: SetupGame; label: string }[] = [
  { value: 'rotwk', label: 'ROTWK' },
  { value: 'bfme2', label: 'BFME II' },
];

export const DEFAULT_BASE_SETUP: BaseSetup = {
  width: 450,
  length: 450,
  border: DEFAULT_BORDER,
  baseTexture: '',
  baseHeight: DEFAULT_BASE_HEIGHT,
  players: 4,
  layout: 'ring',
  weather: 0,
  game: 'rotwk',
  hasPreview: true,
};

const MAX_READ_SIZE = 100_000;

const MAX_TEXTURE_NAME = 128;

const pickOne = <T extends string>(value: unknown, options: readonly { value: T }[], fallback: T): T =>
  options.some((option) => option.value === value) ? (value as T) : fallback;

const whole = (value: unknown, low: number, high: number, fallback: number): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high ? value : fallback;

export const readBaseSetup = (value: unknown, fallback: BaseSetup = DEFAULT_BASE_SETUP): BaseSetup => {
  const given = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof BaseSetup, unknown>>;

  return {
    width: whole(given.width, 1, MAX_READ_SIZE, fallback.width),
    length: whole(given.length, 1, MAX_READ_SIZE, fallback.length),
    border: whole(given.border, 0, MAX_READ_SIZE, fallback.border),
    baseTexture: typeof given.baseTexture === 'string' ? given.baseTexture.trim().slice(0, MAX_TEXTURE_NAME) : fallback.baseTexture,
    baseHeight:
      typeof given.baseHeight === 'number' && Number.isFinite(given.baseHeight) && given.baseHeight >= 0 && given.baseHeight <= MAX_BASE_HEIGHT
        ? given.baseHeight
        : fallback.baseHeight,
    players: whole(given.players, 0, MAX_SKIRMISH_PLAYERS, fallback.players),
    layout: pickOne(given.layout, START_LAYOUTS, fallback.layout),
    weather: whole(given.weather, 0, 1, fallback.weather),
    game: pickOne(given.game, SETUP_GAMES, fallback.game),
    hasPreview: typeof given.hasPreview === 'boolean' ? given.hasPreview : fallback.hasPreview,
  };
};

export const checkBaseSetup = (setup: BaseSetup): SizeCheck => checkMapSize(setup.width, setup.length, setup.border);

export const getPlayableSize = (setup: Pick<BaseSetup, 'width' | 'length' | 'border'>): { columns: number; rows: number; width: number; length: number } => {
  const columns = Math.max(0, setup.width - 2 * setup.border);
  const rows = Math.max(0, setup.length - 2 * setup.border);

  return { columns, rows, width: columns * CELL_SIZE, length: rows * CELL_SIZE };
};

export const formatPlayableSize = (setup: Pick<BaseSetup, 'width' | 'length' | 'border'>): string => {
  const size = getPlayableSize(setup);
  const number = (value: number) => value.toLocaleString('en-US');

  return l10n.t('{0} × {1} cells · {2} × {3} units', number(size.columns), number(size.rows), number(size.width), number(size.length));
};

const START_MARGIN = 450;

export const toGenerationBase = (setup: BaseSetup): Pick<GeneratorSettings, 'width' | 'height' | 'border' | 'players' | 'layout' | 'weather'> => ({
  width: setup.width,
  height: setup.length,
  border: setup.border,
  players: setup.players,
  layout: setup.layout,
  weather: setup.weather,
});

export const toGeneratorBase = (setup: BaseSetup): Pick<GeneratorSettings, 'width' | 'height' | 'border' | 'players' | 'layout' | 'symmetry' | 'weather'> => ({
  ...toGenerationBase(setup),
  symmetry: getLayoutSymmetry(setup.layout),
});

export const planSetupStarts = (setup: BaseSetup): PlannedStart[] => {
  const points: [number, number][] =
    setup.layout === 'ring' || setup.players < 2
      ? planStarts(setup.width, setup.length, setup.border, setup.players).map((start) => [start.x, start.y])
      : planLayoutAnchors({ ...DEFAULT_GENERATOR_SETTINGS, ...toGeneratorBase(setup), seed: 1 }, START_MARGIN).starts.map(([x, y]) => [Math.round(x), Math.round(y)]);

  return points.map(([x, y], at) => ({ name: getStartWaypointName(at + 1), x, y }));
};
