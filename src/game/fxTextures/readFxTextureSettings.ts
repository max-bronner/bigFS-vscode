import { l10n } from '../../core/l10n';
import { SHAPE_PARAMETERS } from './fxTextureShapes';
import type { FxTextureShape } from './fxTextureShapes';
import type { FxFlipbook, FxTextureSettings } from './renderFxTexture';

const FLIPBOOK_FIELDS: readonly (keyof FxFlipbook)[] = ['frames', 'framesPerRow', 'scaleFrom', 'scaleTo', 'fadeFrom', 'fadeTo'];

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const readNumbers = (value: unknown, fields: readonly string[]): Record<string, number> | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const numbers: Record<string, number> = {};

  for (const field of fields) {
    if (!isNumber(record[field])) {
      return undefined;
    }
    numbers[field] = record[field];
  }
  return numbers;
};

export const readFxTextureSettings = (value: unknown): FxTextureSettings | string => {
  const posted = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const shape = (typeof posted.shape === 'object' && posted.shape !== null ? posted.shape : {}) as Record<string, unknown>;
  const kind = Object.keys(SHAPE_PARAMETERS).find((each) => each === shape.kind) as FxTextureShape['kind'] | undefined;
  const parameters = kind && readNumbers(shape, SHAPE_PARAMETERS[kind]);
  const colour = posted.colour;
  const hasColour = colour === undefined || (Array.isArray(colour) && colour.length === 3 && colour.every(isNumber));
  const flipbook = posted.flipbook === undefined ? undefined : readNumbers(posted.flipbook, FLIPBOOK_FIELDS);

  if (!kind || !parameters || !isNumber(posted.size) || !hasColour || (posted.alpha !== 'brightness' && posted.alpha !== 'separate') || (posted.flipbook !== undefined && !flipbook)) {
    return l10n.t('The texture settings are incomplete or of the wrong type.');
  }
  return {
    size: posted.size,
    shape: { kind, ...parameters } as FxTextureShape,
    alpha: posted.alpha,
    ...(Array.isArray(colour) && { colour: [colour[0], colour[1], colour[2]] as const }),
    ...(flipbook && { flipbook: flipbook as unknown as FxFlipbook }),
  };
};
