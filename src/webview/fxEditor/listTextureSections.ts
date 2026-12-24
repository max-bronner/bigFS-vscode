import { l10n } from '../../core/l10n';
import { FX_TEXTURE_GROUPS } from '../../game/fxTextures/rankParticleTextures';
import type { ParticleTexture } from '../../game/fxTextures/rankParticleTextures';

export interface TextureSection {
  id: string;
  label: string;
  textures: ParticleTexture[];
}

const FX_PREFIX = 'ex';

export const listTextureSections = (textures: readonly ParticleTexture[], query: string): TextureSection[] => {
  const sections: TextureSection[] = [
    { id: 'used', label: l10n.t('In use'), textures: [] },
    ...FX_TEXTURE_GROUPS.map(({ prefix, getLabel }) => ({ id: prefix, label: getLabel(), textures: [] })),
    { id: FX_PREFIX, label: l10n.t('Other FX textures'), textures: [] },
    { id: 'other', label: l10n.t('Other textures'), textures: [] },
  ];
  const byId = new Map(sections.map((section) => [section.id, section]));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);

  for (const texture of textures) {
    const groupLabel = texture.group ? (byId.get(texture.group)?.label ?? '') : '';
    const searched = `${texture.stem} ${groupLabel}`.toLowerCase();

    if (!words.every((word) => searched.includes(word))) {
      continue;
    }

    const id = texture.uses > 0 ? 'used' : (texture.group ?? (texture.stem.startsWith(FX_PREFIX) ? FX_PREFIX : 'other'));

    byId.get(id)!.textures.push(texture);
  }
  return sections.filter((section) => section.textures.length);
};
