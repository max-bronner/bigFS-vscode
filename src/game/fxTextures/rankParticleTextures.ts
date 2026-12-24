import { l10n } from '../../core/l10n';
import type { TextureFile } from './findTextureFiles';

export interface FxTextureGroup {
  prefix: string;
  getLabel(): string;
}

export const FX_TEXTURE_GROUPS: readonly FxTextureGroup[] = [
  { prefix: 'exs', getLabel: () => l10n.t('Smoke and snow') },
  { prefix: 'exl', getLabel: () => l10n.t('Light and flares') },
  { prefix: 'exc', getLabel: () => l10n.t('Clouds') },
  { prefix: 'exf', getLabel: () => l10n.t('Fire') },
  { prefix: 'exe', getLabel: () => l10n.t('Embers and explosions') },
  { prefix: 'exw', getLabel: () => l10n.t('Water') },
];

const FX_PREFIX = 'ex';

export interface ParticleTexture extends TextureFile {
  name: string;
  uses: number;
  group?: string;
}

const getNameTier = (stem: string): number => {
  const group = FX_TEXTURE_GROUPS.findIndex(({ prefix }) => stem.startsWith(prefix));

  return group >= 0 ? group : stem.startsWith(FX_PREFIX) ? FX_TEXTURE_GROUPS.length : FX_TEXTURE_GROUPS.length + 1;
};

export const rankParticleTextures = (files: readonly TextureFile[], uses: ReadonlyMap<string, number>): ParticleTexture[] =>
  files
    .map((file): ParticleTexture => {
      const group = FX_TEXTURE_GROUPS.find(({ prefix }) => file.stem.startsWith(prefix))?.prefix;

      return { ...file, name: `${file.stem}.tga`, uses: uses.get(file.stem) ?? 0, ...(group && { group }) };
    })
    .sort(
      (a, b) =>
        Number(b.uses > 0) - Number(a.uses > 0) ||
        b.uses - a.uses ||
        (a.uses ? 0 : getNameTier(a.stem) - getNameTier(b.stem)) ||
        (a.stem < b.stem ? -1 : a.stem > b.stem ? 1 : 0),
    );
