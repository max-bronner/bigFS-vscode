import { isSameBytes } from '../../core/isSameBytes';
export interface TextureFile {
  name: string;
  bytes: Uint8Array;
}

export interface TextureChange {
  file: string;
  source: string;
}

const IMAGE_FILE = /\.(dds|tga|png)$/i;

const getStem = (name: string) => name.toLowerCase().replace(IMAGE_FILE, '');

export const findChangedTextures = (
  originals: readonly TextureFile[],
  work: readonly TextureFile[],
): TextureChange[] => {
  const originalNames = new Set(originals.map((original) => original.name.toLowerCase()));

  return originals.flatMap((original): TextureChange[] => {
    const name = original.name.toLowerCase();
    const same = work.find((file) => file.name.toLowerCase() === name);

    if (same && !isSameBytes(same.bytes, original.bytes)) {
      return [{ file: name, source: same.name }];
    }
    const resaved = work.find(
      (file) =>
        IMAGE_FILE.test(file.name) &&
        !originalNames.has(file.name.toLowerCase()) &&
        getStem(file.name) === getStem(name),
    );

    return resaved ? [{ file: name, source: resaved.name }] : [];
  });
};
