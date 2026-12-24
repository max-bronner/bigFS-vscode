import * as assert from 'assert';
import { sendTerrainThumbnails } from '../../features/map/terrainTextures';
import { TEXTURE_THUMBNAIL_PIXELS, shrinkImage } from '../../services/textureThumbnails';
import type { TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import type { TextureThumbnailMessage } from '../../webview/map/protocol';

const buildTga = (width: number, height: number, getPixel: (x: number, y: number) => [number, number, number, number]): Uint8Array => {
  const bytes = new Uint8Array(18 + width * height * 4);

  bytes[2] = 2;
  bytes[12] = width & 0xff;
  bytes[13] = width >> 8;
  bytes[14] = height & 0xff;
  bytes[15] = height >> 8;
  bytes[16] = 32;
  bytes[17] = 0x28;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = getPixel(x, y);

      bytes.set([b, g, r, a], 18 + (y * width + x) * 4);
    }
  }
  return bytes;
};

suite('Map texture thumbnails', () => {
  test('a texture shrinks by averaging the pixels each thumbnail pixel covers, made opaque', () => {
    const pixels = new Uint8Array(4 * 2 * 4);

    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 4; x++) {
        pixels.set(x < 2 ? (x === 0 ? [0, 0, 0, 0] : [255, 255, 255, 0]) : [255, 0, 0, 10], (y * 4 + x) * 4);
      }
    }

    const shrunk = shrinkImage({ width: 4, height: 2, pixels }, 2, true);

    assert.deepStrictEqual([...shrunk.pixels], [128, 128, 128, 255, 255, 0, 0, 255, 128, 128, 128, 255, 255, 0, 0, 255]);
    assert.deepStrictEqual([...shrinkImage({ width: 1, height: 1, pixels: Uint8Array.from([1, 2, 3, 4]) }, 2, true).pixels], [1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255]);
  });

  test('a thumbnail for an FX texture averages alpha too', () => {
    const pixels = Uint8Array.from([255, 255, 255, 0, 255, 255, 255, 200]);

    assert.deepStrictEqual([...shrinkImage({ width: 2, height: 1, pixels }, 1, false).pixels], [255, 255, 255, 100]);
  });

  test('each terrain type is answered with a small thumbnail of its texture as a Uint8Array, or why there is none (key test)', async () => {
    const files = new Map<string, Uint8Array>([
      ['art/terrain/grass.tga', buildTga(128, 128, (x) => (x < 64 ? [0, 200, 0, 255] : [0, 100, 0, 255]))],
      ['art/terrain/broken.tga', Uint8Array.from([1, 2, 3])],
    ]);
    const blocks: Record<string, string[]> = { Grass: ['  Texture = grass.tga'], Broken: ['  Texture = broken.tga'], Lost: ['  Texture = lost.tga'] };
    const sources: TerrainTextureSources = {
      readTerrainBlock: async (name) => blocks[name],
      readFile: async (path) => {
        const bytes = files.get(path.toLowerCase());

        return bytes && Buffer.from(bytes);
      },
    };
    const posted: TextureThumbnailMessage[] = [];

    await sendTerrainThumbnails(['Grass', 'Broken', 'Lost', 'Unknown'], sources, (message) => posted.push(message));

    const [grass, broken, lost, unknown] = posted;

    assert.strictEqual(grass.name, 'Grass');
    assert.ok(grass.image, grass.missing);
    assert.deepStrictEqual([grass.image.width, grass.image.height], [TEXTURE_THUMBNAIL_PIXELS, TEXTURE_THUMBNAIL_PIXELS]);
    assert.ok(grass.image.pixels instanceof Uint8Array && !Buffer.isBuffer(grass.image.pixels));
    assert.strictEqual(grass.image.pixels.length, TEXTURE_THUMBNAIL_PIXELS * TEXTURE_THUMBNAIL_PIXELS * 4);
    assert.deepStrictEqual([...grass.image.pixels.subarray(0, 4)], [0, 200, 0, 255]);
    assert.deepStrictEqual([...grass.image.pixels.subarray((TEXTURE_THUMBNAIL_PIXELS - 1) * 4, TEXTURE_THUMBNAIL_PIXELS * 4)], [0, 100, 0, 255]);
    assert.ok(!broken.image && broken.missing);
    assert.match(String(lost.missing), /not in the load order/);
    assert.match(String(unknown.missing), /not in terrain\.ini/);
  });
});
