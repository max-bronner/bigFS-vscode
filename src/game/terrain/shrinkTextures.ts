import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';

const LEAST_SIDE = 128;
const MOST_HALVINGS = 3;

const ROOM_SHARE = 1 / 8;

const halves = new WeakMap<SceneTexture, SceneTexture>();

export const halveTexture = (image: SceneTexture): SceneTexture => {
  if (Math.max(image.width, image.height) <= LEAST_SIDE) {
    return image;
  }
  const known = halves.get(image);

  if (known) {
    return known;
  }
  const width = Math.max(1, image.width >> 1);
  const height = Math.max(1, image.height >> 1);
  const pixels = new Uint8Array(width * height * 4);
  const acrossStep = image.width > 1 ? 4 : 0;
  const downStep = image.height > 1 ? image.width * 4 : 0;

  for (let row = 0, to = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const from = (row * 2 * image.width + column * 2) * 4;

      for (let channel = 0; channel < 4; channel++, to++) {
        const at = from + channel;

        pixels[to] = (image.pixels[at] + image.pixels[at + acrossStep] + image.pixels[at + downStep] + image.pixels[at + acrossStep + downStep] + 2) >> 2;
      }
    }
  }
  const half = { ...image, width, height, pixels };

  halves.set(image, half);
  return half;
};

export const countNewBytes = (textures: readonly SceneTexture[], held: ReadonlySet<SceneTexture>): number =>
  [...new Set(textures)].reduce((sum, image) => sum + (held.has(image) ? 0 : image.pixels.byteLength), 0);

export const fitTextures = (textures: readonly SceneTexture[], room: number, held: ReadonlySet<SceneTexture>): SceneTexture[] | undefined => {
  let fitted = [...textures];

  for (let halvings = 0; halvings < MOST_HALVINGS && countNewBytes(fitted, held) > room * ROOM_SHARE; halvings++) {
    fitted = fitted.map((image) => (held.has(image) ? image : halveTexture(image)));
  }
  return countNewBytes(fitted, held) <= room ? fitted : undefined;
};
