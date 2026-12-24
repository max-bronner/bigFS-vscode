export type FxValueKind =
  | 'number'
  | 'integer'
  | 'range'
  | 'coord'
  | 'coordXY'
  | 'color'
  | 'colorKey'
  | 'alphaKey'
  | 'flag'
  | 'enum'
  | 'name'
  | 'names'
  | 'text';

export type FxUnit =
  | 'frames'
  | 'milliseconds'
  | 'seconds'
  | 'worldUnits'
  | 'worldUnitsPerFrame'
  | 'radians'
  | 'radiansPerFrame'
  | 'degrees'
  | 'percent'
  | 'multiplierPerFrame'
  | 'colorUnits'
  | 'count';

export type FxReference =
  | 'particleSystem'
  | 'fxList'
  | 'texture'
  | 'model'
  | 'audioEvent'
  | 'evaEvent'
  | 'object'
  | 'bone'
  | 'modelCondition'
  | 'objectFilter';

export interface FxField {
  name: string;
  kind: FxValueKind;
  defaultValue?: string;
  unit?: FxUnit;
  values?: readonly string[];
  references?: FxReference;
  highField?: string;
}
