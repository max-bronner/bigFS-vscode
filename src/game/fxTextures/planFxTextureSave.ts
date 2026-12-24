import { l10n } from '../../core/l10n';
import { encodeDds } from '../../formats/texture/textureEncode';
import type { DdsFormat } from '../../formats/texture/textureEncode';
import { APT_PREFIX, COMPILED_TEXTURES_FOLDER } from './findTextureFiles';
import type { FxTextureShape } from './fxTextureShapes';
import { renderFxTexture } from './renderFxTexture';
import type { FxTextureSettings } from './renderFxTexture';

export interface FxTextureSave {
  gamePath: string;
  iniName: string;
  format: DdsFormat;
}

const STEM_PATTERN = /^[a-z0-9_]{2,64}$/;

export const checkTextureStem = (stem: string): string | undefined =>
  !STEM_PATTERN.test(stem.toLowerCase())
    ? l10n.t('A texture name takes 2 to 64 letters, digits or underscores: {0}', stem)
    : stem.toLowerCase().startsWith(APT_PREFIX)
      ? l10n.t('A texture name starting with apt_ is looked up in art/textures, where APT movies keep theirs: {0}', stem)
      : undefined;

export const planFxTextureSave = (stem: string, settings: Pick<FxTextureSettings, 'alpha'>, isAdditive: boolean): FxTextureSave | string => {
  const problem = checkTextureStem(stem);

  if (problem) {
    return problem;
  }

  const lower = stem.toLowerCase();

  return {
    gamePath: `${COMPILED_TEXTURES_FOLDER}/${lower.slice(0, 2)}/${lower}.dds`,
    iniName: `${lower}.tga`,
    format: isAdditive && settings.alpha === 'brightness' ? 'DXT1' : 'DXT5',
  };
};

export const encodeFxTexture = (settings: FxTextureSettings, format: DdsFormat): Uint8Array => {
  const image = renderFxTexture(settings);

  if (format === 'DXT1') {
    for (let at = 3; at < image.pixels.length; at += 4) {
      image.pixels[at] = 255;
    }
  }
  return encodeDds(image, format, true);
};

const MAX_STEM_NUMBER = 999;

const SHAPE_GROUPS: Record<FxTextureShape['kind'], string> = {
  glow: 'exl',
  ring: 'exl',
  star: 'exl',
  streak: 'exl',
  flare: 'exl',
  puff: 'exs',
  sparkles: 'exe',
};

export const suggestTextureStem = (shape: Pick<FxTextureShape, 'kind'>, isTaken: (stem: string) => boolean): string => {
  const base = `${SHAPE_GROUPS[shape.kind]}${shape.kind}`;

  for (let number = 1; number < MAX_STEM_NUMBER; number++) {
    const stem = `${base}${String(number).padStart(2, '0')}`;

    if (!isTaken(stem)) {
      return stem;
    }
  }
  return `${base}${MAX_STEM_NUMBER}`;
};
