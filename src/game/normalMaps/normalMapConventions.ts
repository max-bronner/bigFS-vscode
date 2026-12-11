export type NormalMapKind = 'terrain' | 'model';

export interface NormalMapConvention {
  greenUp: boolean;
  blueIsNormal: boolean;
}

export const TERRAIN_SPECULAR_MASK = 0.98;

export const getNormalMapConvention = (kind: NormalMapKind): NormalMapConvention =>
  kind === 'terrain' ? { greenUp: true, blueIsNormal: false } : { greenUp: false, blueIsNormal: true };
