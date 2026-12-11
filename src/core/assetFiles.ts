export const MODEL_FILES = /\.w3d$/i;

export const TEXTURE_FILES = /\.(tga|dds)$/i;

export const ASSET_FILES = /\.(w3d|tga|dds)$/i;

export const canCompareAssets = (originalName: string, changedName: string): boolean =>
  [MODEL_FILES, TEXTURE_FILES].some((kind) => kind.test(originalName) && kind.test(changedName));
