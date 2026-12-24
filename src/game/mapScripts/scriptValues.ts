import type { MapScriptCall } from '../../formats/map/mapFile';
import { getParameterKind, type ScriptNameKind } from '../../formats/map/mapScriptRefs';
import { l10n } from '../../core/l10n';
import { getParameterSpec } from './scriptParameters';

export type ScriptValueKind =
  | ScriptNameKind
  | 'script'
  | 'flag'
  | 'counter'
  | 'timer'
  | 'comparison'
  | 'boolean'
  | 'math'
  | 'attitude'
  | 'position'
  | 'number'
  | 'text';

export interface ScriptValue {
  kind: ScriptValueKind;
  raw: string;
  shown: string;
  position?: [number, number, number];
}

const KINDS_BY_TYPE: Readonly<Record<number, ScriptValueKind>> = {
  0: 'number',
  1: 'number',
  2: 'script',
  4: 'counter',
  5: 'flag',
  6: 'comparison',
  8: 'boolean',
  13: 'script',
  16: 'position',
  17: 'number',
  20: 'attitude',
  57: 'math',
};

export const getValueKind = (call: string, index: number, type: number): ScriptValueKind => {
  const named = getParameterKind(call, index, type);

  if (named) {
    return named;
  }

  const kind = KINDS_BY_TYPE[type] ?? 'text';

  return kind === 'counter' && /TIMER|COUNTDOWN/i.test(call) ? 'timer' : kind;
};

const comparisons = (): string[] => [
  l10n.t('less than'),
  l10n.t('at most'),
  l10n.t('equal to'),
  l10n.t('at least'),
  l10n.t('more than'),
  l10n.t('not'),
];

const attitudes = (): Record<number, string> => ({
  [-3]: l10n.t('peaceful'),
  [-2]: l10n.t('sleeping'),
  [-1]: l10n.t('passive'),
  [0]: l10n.t('normal'),
  [1]: l10n.t('alert'),
  [2]: l10n.t('aggressive'),
});

const operators = ['+', '−', '×', '÷'];

export const listScriptValues = (call: MapScriptCall): ScriptValue[] =>
  call.parameters.map((shown, index): ScriptValue => {
    const stored = call.record?.values[index];
    const kind = getValueKind(call.name, index, stored?.type ?? -1);
    const int = stored?.int ?? 0;
    const value: ScriptValue = { kind, raw: stored?.text || shown, shown, ...(stored?.position ? { position: stored.position } : {}) };

    if (kind === 'comparison') {
      value.shown = comparisons()[int] ?? shown;
    } else if (kind === 'boolean') {
      value.shown = int ? l10n.t('true') : l10n.t('false');
    } else if (kind === 'attitude') {
      value.shown = attitudes()[int] ?? shown;
    } else if (kind === 'math') {
      value.shown = operators[int] ?? shown;
    } else if (stored && getParameterSpec(stored.type).input.control === 'enum') {
      const { input } = getParameterSpec(stored.type);
      const option = input.control === 'enum' ? input.options().find((candidate) => (candidate.text ? candidate.text === stored.text : candidate.int === int)) : undefined;

      value.shown = option?.label ?? shown;
    } else if (stored && getParameterSpec(stored.type).input.control === 'angle') {
      value.shown = l10n.t('{0}°', Math.round((stored.real * 180) / Math.PI));
    } else if (stored && kind !== 'number' && kind !== 'position') {
      value.raw = stored.text;
      value.shown = kind === 'team' || kind === 'unit' ? stored.text.slice(stored.text.indexOf('/') + 1) : stored.text || (kind === 'text' ? shown : '');
    }
    return value;
  });
