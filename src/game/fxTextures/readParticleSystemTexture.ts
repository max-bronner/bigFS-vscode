import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';

export interface ParticleSystemTexture {
  name: string;
  isModel: boolean;
}

export const readParticleSystemTexture = (lines: readonly string[]): ParticleSystemTexture | undefined => {
  let name: string | undefined;
  let isModel = false;

  for (const line of lines) {
    const field = /^\s*(\w+)\s*=?\s*([^\s;]+)/.exec(line);
    const key = field?.[1].toLowerCase();

    if (key === 'particlename') {
      name = field![2];
    } else if (key === 'type' && field![2].toUpperCase() === 'DRAWABLE') {
      isModel = true;
    } else if (key === 'draw' && field![2].toLowerCase() === 'renderobjectdraw') {
      isModel = true;
    }
  }
  return name ? { name, isModel: isModel || /\.w3d$/i.test(name) } : undefined;
};

export const countTextureUses = (textures: Iterable<ParticleSystemTexture | undefined>): Map<string, number> => {
  const uses = new Map<string, number>();

  for (const texture of textures) {
    if (texture && !texture.isModel) {
      const stem = getTextureStem(texture.name);

      uses.set(stem, (uses.get(stem) ?? 0) + 1);
    }
  }
  return uses;
};
