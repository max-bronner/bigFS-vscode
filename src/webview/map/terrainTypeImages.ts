import { describeError } from '../../core/errors';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { decodeDds, decodeTga } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';
import { getTerrainNormalMapPath } from '../../game/terrain/terrainTexture';
import type { TerrainTextureMessage, TerrainTypeTextureMessage } from './protocol';

export type TerrainTypeImage = { color: RgbaImage; colorStem: string; normal: RgbaImage | undefined; normalStem: string } | { missing: string };

export interface TerrainTypeImagesHost {
  getClasses(): readonly MapTextureClass[];
  isDrawn(textureClass: number): boolean;
  draw(textureClass: number, image: TerrainTypeImage): void;
}

export interface TerrainTypeImages {
  receiveClassTexture(message: TerrainTextureMessage): number;
  preload(message: TerrainTypeTextureMessage): number;
  drawWaiting(): number;
  has(name: string): boolean;
}

const decodeImage = (bytes: Uint8Array, path: string | undefined): RgbaImage => {
  const [image] = (/\.dds$/i.test(path ?? '') ? decodeDds(bytes) : decodeTga(bytes)).levels;

  return { width: image.width, height: image.height, pixels: new Uint8Array(image.pixels) };
};

export const decodeTerrainTypeImage = (message: TerrainTextureMessage | TerrainTypeTextureMessage): TerrainTypeImage => {
  if (!message.bytes) {
    return { missing: message.missing ?? 'missing' };
  }

  let color: RgbaImage;

  try {
    color = decodeImage(new Uint8Array(message.bytes), message.path);
  } catch (error) {
    return { missing: `${message.path}: ${describeError(error)}` };
  }
  for (let at = 3; at < color.pixels.length; at += 4) {
    color.pixels[at] = 255;
  }

  let normal: RgbaImage | undefined;

  try {
    normal = message.normalBytes ? decodeImage(new Uint8Array(message.normalBytes), message.normalPath) : undefined;
  } catch {
    normal = undefined;
  }

  const path = message.path ?? message.name;

  return { color, colorStem: getTextureStem(path), normal, normalStem: getTextureStem(getTerrainNormalMapPath(path)) };
};

export const createTerrainTypeImages = (host: TerrainTypeImagesHost): TerrainTypeImages => {
  const images = new Map<string, TerrainTypeImage>();

  const take = (message: TerrainTextureMessage | TerrainTypeTextureMessage): TerrainTypeImage => {
    const key = message.name.toLowerCase();
    const held = images.get(key);
    const isReplacing = message.kind === 'terrainTexture' && message.isReplacing;

    if (held && !isReplacing && !('missing' in held)) {
      return held;
    }

    const image = decodeTerrainTypeImage(message);

    images.set(key, image);
    return image;
  };
  const drawWaiting = () => {
    let drawn = 0;

    host.getClasses().forEach((entry, textureClass) => {
      const image = images.get(entry.name.toLowerCase());

      if (image && !host.isDrawn(textureClass)) {
        host.draw(textureClass, image);
        drawn++;
      }
    });
    return drawn;
  };

  return {
    receiveClassTexture(message) {
      host.draw(message.textureClass, take(message));
      return 1 + drawWaiting();
    },
    preload(message) {
      take(message);
      return drawWaiting();
    },
    drawWaiting,
    has: (name) => images.has(name.toLowerCase()),
  };
};
