import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';

export const COMPILED_TEXTURES_FOLDER = 'art/compiledtextures';

export const APT_TEXTURES_FOLDER = 'art/textures';

export const APT_PREFIX = 'apt_';

export const TEXTURE_EXTENSIONS = ['dds', 'tga', 'jpg', 'png'] as const;

export interface TextureFile {
  stem: string;
  path: string;
}

export const getParticleTexturePaths = (name: string): string[] => {
  const stem = getTextureStem(name);
  const folder = stem.startsWith(APT_PREFIX) ? APT_TEXTURES_FOLDER : `${COMPILED_TEXTURES_FOLDER}/${stem.slice(0, 2)}`;

  return TEXTURE_EXTENSIONS.map((extension) => `${folder}/${stem}.${extension}`);
};

export const findTextureFiles = (paths: Iterable<string>): TextureFile[] => {
  const found = new Map<string, { path: string; order: number }>();

  for (const path of paths) {
    const match = /^art\/(?:compiledtextures\/([^/]+)|textures)\/([^/]+)\.([^./]+)$/.exec(path.toLowerCase());
    const order = match ? TEXTURE_EXTENSIONS.indexOf(match[3] as (typeof TEXTURE_EXTENSIONS)[number]) : -1;
    const isApt = match?.[2].startsWith(APT_PREFIX);

    if (!match || order < 0 || (isApt ? match[1] !== undefined : match[1] === undefined || match[2].slice(0, 2) !== match[1])) {
      continue;
    }

    const held = found.get(match[2]);

    if (!held || order < held.order) {
      found.set(match[2], { path, order });
    }
  }
  return [...found].map(([stem, { path }]) => ({ stem, path }));
};
