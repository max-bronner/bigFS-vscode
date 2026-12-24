import type { FxField, FxReference, FxUnit } from '../../game/fx/fxField';

export interface SliderScale {
  min: number;
  max: number;
  step: number;
}

export type FieldControl =
  | ({ kind: 'number'; isInteger: boolean } & SliderScale)
  | ({ kind: 'range'; isInteger: boolean } & SliderScale)
  | ({ kind: 'coord'; axes: readonly string[] } & SliderScale)
  | { kind: 'colour' }
  | { kind: 'flag' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'reference'; references: FxReference }
  | { kind: 'texture' }
  | { kind: 'names'; references?: FxReference }
  | { kind: 'key'; keyKind: 'Color' | 'Alpha' }
  | { kind: 'text' };

const UNIT_SCALES: Record<FxUnit, SliderScale> = {
  frames: { min: 0, max: 300, step: 1 },
  milliseconds: { min: 0, max: 5000, step: 10 },
  seconds: { min: 0, max: 30, step: 0.1 },
  worldUnits: { min: 0, max: 200, step: 0.5 },
  worldUnitsPerFrame: { min: -5, max: 5, step: 0.01 },
  radians: { min: -3.14, max: 3.14, step: 0.01 },
  radiansPerFrame: { min: -0.5, max: 0.5, step: 0.005 },
  degrees: { min: 0, max: 360, step: 1 },
  percent: { min: 0, max: 100, step: 1 },
  multiplierPerFrame: { min: 0, max: 1.1, step: 0.001 },
  colorUnits: { min: -255, max: 255, step: 1 },
  count: { min: 0, max: 100, step: 1 },
};

const PLAIN_SCALE: SliderScale = { min: 0, max: 100, step: 0.1 };

const getSliderScale = (field: FxField): SliderScale => {
  const scale = (field.unit && UNIT_SCALES[field.unit]) ?? PLAIN_SCALE;
  const signed = field.kind === 'coord' || field.kind === 'coordXY' ? { ...scale, min: Math.min(scale.min, -scale.max) } : scale;

  return field.kind === 'integer' ? { ...signed, step: Math.max(1, Math.round(signed.step)) } : signed;
};

export const chooseFieldControl = (field: FxField): FieldControl => {
  switch (field.kind) {
    case 'number':
    case 'integer':
      return { kind: 'number', isInteger: field.kind === 'integer', ...getSliderScale(field) };
    case 'range':
      return { kind: 'range', isInteger: field.unit === 'count', ...getSliderScale(field) };
    case 'coord':
      return { kind: 'coord', axes: ['X', 'Y', 'Z'], ...getSliderScale(field) };
    case 'coordXY':
      return { kind: 'coord', axes: ['X', 'Y'], ...getSliderScale(field) };
    case 'color':
      return { kind: 'colour' };
    case 'colorKey':
      return { kind: 'key', keyKind: 'Color' };
    case 'alphaKey':
      return { kind: 'key', keyKind: 'Alpha' };
    case 'flag':
      return { kind: 'flag' };
    case 'enum':
      return field.values?.length ? { kind: 'enum', values: field.values } : { kind: 'text' };
    case 'name':
      if (field.references === 'texture') {
        return { kind: 'texture' };
      }
      return field.references ? { kind: 'reference', references: field.references } : { kind: 'text' };
    case 'names':
      return { kind: 'names', ...(field.references ? { references: field.references } : {}) };
    default:
      return { kind: 'text' };
  }
};

export const readRangeValue = (value: string | undefined): [number, number] | undefined => {
  const numbers = (value ?? '').trim().split(/\s+/).filter(Boolean).map(Number);

  if (!numbers.length || numbers.some((each) => !Number.isFinite(each))) {
    return undefined;
  }
  return [numbers[0], numbers[1] ?? numbers[0]];
};

export const readCoordValue = (value: string | undefined, axes: readonly string[]): number[] =>
  axes.map((axis) => {
    const found = new RegExp(`(?:^|\\s)${axis}:\\s*(-?[\\d.]+)`, 'i').exec(value ?? '');

    return found ? Number(found[1]) || 0 : 0;
  });

export const readColourValue = (value: string | undefined): [number, number, number] =>
  readCoordValue(value, ['R', 'G', 'B']) as [number, number, number];

export const formatFieldNumber = (value: number): string => String(Number(value.toFixed(4)));
