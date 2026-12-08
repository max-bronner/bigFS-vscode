export const TERRAIN_TEXTURE_FOLDER = 'art/terrain/';

export const readTerrainTexture = (lines: readonly string[]): string | undefined => {
  let file: string | undefined;

  for (const line of lines) {
    const match = /^\s*texture\s*=\s*(\S+)/i.exec(line.replace(/(;|\/\/).*$/, ''));

    file = match?.[1] ?? file;
  }
  return file;
};

export const getTerrainTexturePath = (file: string): string =>
  `${TERRAIN_TEXTURE_FOLDER}${file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1)}`;

export const TERRAIN_NORMAL_MAP_SUFFIX = '_nrm';

export const getTerrainNormalMapPath = (file: string): string => {
  const path = getTerrainTexturePath(file);
  const dot = path.lastIndexOf('.');

  return `${dot > TERRAIN_TEXTURE_FOLDER.length ? path.slice(0, dot) : path}${TERRAIN_NORMAL_MAP_SUFFIX}.tga`;
};

export const readTextureWidth = (bytes: Uint8Array): number | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isDds = bytes.length >= 4 && bytes[0] === 0x44 && bytes[1] === 0x44 && bytes[2] === 0x53 && bytes[3] === 0x20;

  if (isDds) {
    return bytes.length >= 20 ? view.getUint32(16, true) : undefined;
  }
  return bytes.length >= 18 ? view.getUint16(12, true) : undefined;
};
