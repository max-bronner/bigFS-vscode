import { l10n } from '../../core/l10n';
import type { MapScriptParameter } from '../../formats/map/mapFile';

export type ScriptChoiceSource =
  | 'team'
  | 'unit'
  | 'waypoint'
  | 'area'
  | 'path'
  | 'player'
  | 'script'
  | 'flag'
  | 'counter'
  | 'template'
  | 'sound'
  | 'speech'
  | 'music'
  | 'movie'
  | 'label'
  | 'science'
  | 'upgrade'
  | 'specialPower'
  | 'commandButton'
  | 'used';

export type ScriptControl =
  | { control: 'integer' }
  | { control: 'real' }
  | { control: 'angle' }
  | { control: 'position' }
  | { control: 'enum'; options: () => { int: number; text: string; label: string }[] }
  | { control: 'name'; source: ScriptChoiceSource }
  | { control: 'pair'; pairs: () => { int: number; text: string }[] };

export interface ScriptParameterSpec {
  noun: () => string;
  input: ScriptControl;
}

const numbered = (labels: () => string[], first = 0): (() => { int: number; text: string; label: string }[]) => () =>
  labels().map((label, at) => ({ int: at + first, text: '', label }));

const pairs = (list: string): (() => { int: number; text: string }[]) => () =>
  list.split(',').map((item) => {
    const [int, text] = item.split(' ');

    return { int: Number(int), text };
  });

const name = (noun: () => string, source: ScriptChoiceSource): ScriptParameterSpec => ({ noun, input: { control: 'name', source } });

const STATUSES = '22 IS_ATTACKING,0 DESTROYED,4 NO_COLLISIONS,23 NO_AUTO_ACQUIRE,58 DEPLOYED,60 UNATTACKABLE,72 HUNT_WHEN_IDLE,98 ATTACHED,103 HOLDING_THE_SHARD,104 USER_DEFINED_1';
const KINDS = '7 STRUCTURE,8 INFANTRY,9 CAVALRY,62 FS_FACTORY,90 HERO,103 BASE_FOUNDATION,132 ARCHER';

const SPECS: Record<number, ScriptParameterSpec> = {
  0: { noun: () => l10n.t('number'), input: { control: 'integer' } },
  1: { noun: () => l10n.t('number'), input: { control: 'real' } },
  2: name(() => l10n.t('script'), 'script'),
  3: name(() => l10n.t('team'), 'team'),
  4: name(() => l10n.t('counter or timer'), 'counter'),
  5: name(() => l10n.t('flag'), 'flag'),
  6: { noun: () => l10n.t('comparison'), input: { control: 'enum', options: numbered(() => [l10n.t('less than'), l10n.t('at most'), l10n.t('equal to'), l10n.t('at least'), l10n.t('more than'), l10n.t('not')]) } },
  7: name(() => l10n.t('waypoint'), 'waypoint'),
  8: { noun: () => l10n.t('true or false'), input: { control: 'enum', options: numbered(() => [l10n.t('false'), l10n.t('true')]) } },
  9: name(() => l10n.t('area'), 'area'),
  10: name(() => l10n.t('text'), 'used'),
  11: name(() => l10n.t('player'), 'player'),
  12: name(() => l10n.t('sound'), 'sound'),
  13: name(() => l10n.t('script'), 'script'),
  14: name(() => l10n.t('unit'), 'unit'),
  15: name(() => l10n.t('object type'), 'template'),
  16: { noun: () => l10n.t('position'), input: { control: 'position' } },
  17: { noun: () => l10n.t('angle'), input: { control: 'angle' } },
  18: name(() => l10n.t('team state'), 'used'),
  19: {
    noun: () => l10n.t('relation'),
    input: {
      control: 'enum',
      options: () => [
        { int: 0, text: 'Enemy', label: l10n.t('enemy') },
        { int: 1, text: 'Neutral', label: l10n.t('neutral') },
        { int: 2, text: 'Friend', label: l10n.t('friend') },
      ],
    },
  },
  20: { noun: () => l10n.t('attitude'), input: { control: 'enum', options: numbered(() => [l10n.t('peaceful'), l10n.t('sleeping'), l10n.t('passive'), l10n.t('normal'), l10n.t('alert'), l10n.t('aggressive')], -3) } },
  21: name(() => l10n.t('speech'), 'speech'),
  22: name(() => l10n.t('music track'), 'music'),
  23: name(() => l10n.t('movie'), 'movie'),
  24: name(() => l10n.t('waypoint path'), 'path'),
  25: name(() => l10n.t('message text'), 'label'),
  27: { noun: () => l10n.t('kind of object'), input: { control: 'pair', pairs: pairs(KINDS) } },
  28: name(() => l10n.t('attack priority set'), 'used'),
  31: name(() => l10n.t('special power'), 'specialPower'),
  32: name(() => l10n.t('science'), 'science'),
  33: name(() => l10n.t('upgrade'), 'upgrade'),
  34: name(() => l10n.t('command button'), 'commandButton'),
  37: {
    noun: () => l10n.t('ground or air'),
    input: {
      control: 'enum',
      options: () => [
        { int: 1, text: '', label: l10n.t('on the ground') },
        { int: 2, text: '', label: l10n.t('in the air') },
        { int: 3, text: '', label: l10n.t('on the ground or in the air') },
        { int: 0, text: '', label: l10n.t('none') },
      ],
    },
  },
  39: name(() => l10n.t('command button'), 'commandButton'),
  41: { noun: () => l10n.t('object status'), input: { control: 'pair', pairs: pairs(STATUSES) } },
  42: name(() => l10n.t('command button'), 'commandButton'),
  47: name(() => l10n.t('faction'), 'used'),
  48: name(() => l10n.t('object list'), 'used'),
  49: name(() => l10n.t('reveal name'), 'used'),
  50: {
    noun: () => l10n.t('availability'),
    input: {
      control: 'enum',
      options: () => ['Available', 'Disabled', 'Hidden'].map((text) => ({ int: 0, text, label: text })),
    },
  },
  51: name(() => l10n.t('camera'), 'used'),
  52: { noun: () => l10n.t('number'), input: { control: 'real' } },
  54: name(() => l10n.t('unit name to set'), 'used'),
  55: name(() => l10n.t('team name to set'), 'used'),
  57: { noun: () => l10n.t('operator'), input: { control: 'enum', options: numbered(() => ['+', '−', '×', '÷']) } },
  61: name(() => l10n.t('object type'), 'template'),
  62: name(() => l10n.t('hero'), 'template'),
};

export const getParameterSpec = (type: number): ScriptParameterSpec => {
  const spec = SPECS[type];

  if (spec) {
    return spec;
  }
  if ([30, 35, 36, 38, 56, 63, 68].includes(type)) {
    return { noun: () => l10n.t('number'), input: { control: 'integer' } };
  }
  return name(() => l10n.t('value'), 'used');
};

export const createParameter = (type: number): MapScriptParameter => {
  const { input } = getParameterSpec(type);

  if (input.control === 'position') {
    return { type, int: 0, real: 0, text: '', position: [0, 0, 0] };
  }
  if (type === 6) {
    return { type, int: 2, real: 0, text: '' };
  }
  if (type === 8) {
    return { type, int: 1, real: 0, text: '' };
  }
  if (type === 37) {
    return { type, int: 3, real: 0, text: '' };
  }
  if (type === 11) {
    return { type, int: 0, real: 0, text: '<This Player>' };
  }
  if (input.control === 'enum') {
    const first = type === 20 ? { int: 0, text: '' } : input.options()[0];

    return { type, int: first.int, real: 0, text: first.text };
  }
  return { type, int: 0, real: 0, text: '' };
};

export const formatParameter = (value: MapScriptParameter): string =>
  value.position
    ? `(${value.position.map((part) => Math.round(part * 10) / 10).join(', ')})`
    : value.text || (value.real ? String(Math.round(value.real * 1000) / 1000) : String(value.int));

export const isRequiredName = (type: number): boolean => [12, 15, 21, 22, 31, 32, 33, 34, 39, 42, 61, 62].includes(type);
