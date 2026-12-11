import * as assert from 'assert';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { encodeTga } from '../../formats/texture/textureEncode';
import { createTerrainTypeImages, type TerrainTypeImage } from '../../webview/map/terrainTypeImages';

const GRASS: MapTextureClass = { firstTile: 0, tileCount: 4, width: 2, name: 'Grass' };
const ROCK: MapTextureClass = { firstTile: 4, tileCount: 4, width: 2, name: 'Rock' };

const tga = (size: number, value: number) => encodeTga({ width: size, height: size, pixels: new Uint8Array(size * size * 4).fill(value) }, true);

const createImages = (classes: MapTextureClass[]) => {
  const drawn = new Map<number, TerrainTypeImage>();
  const images = createTerrainTypeImages({
    getClasses: () => classes,
    isDrawn: (textureClass) => drawn.has(textureClass),
    draw: (textureClass, image) => drawn.set(textureClass, image),
  });

  return { images, drawn };
};

suite('Terrain type images', () => {
  test('a class texture draws its class and the other classes of its type, decoded once, its alpha made opaque', () => {
    const { images, drawn } = createImages([GRASS, ROCK, { ...GRASS, firstTile: 8, name: 'GRASS' }]);

    assert.strictEqual(images.receiveClassTexture({ kind: 'terrainTexture', textureClass: 0, name: 'Grass', path: 'art/terrain/g.tga', bytes: tga(64, 128), missing: undefined }), 2);
    assert.deepStrictEqual([...drawn.keys()], [0, 2]);
    assert.strictEqual(drawn.get(0), drawn.get(2));

    const image = drawn.get(0)!;

    assert.ok(!('missing' in image) && image.color.pixels[3] === 255 && image.colorStem === 'g');
  });

  test('a type with no texture draws in flat colour, and an image that comes later replaces it there', () => {
    const { images, drawn } = createImages([ROCK]);

    images.preload({ kind: 'terrainTypeTexture', name: 'Rock', path: 'art/terrain/r.tga', bytes: undefined, missing: 'art/terrain/r.tga is not in the load order' });
    assert.deepStrictEqual(drawn.get(0), { missing: 'art/terrain/r.tga is not in the load order' });
    assert.ok(images.has('rock'));
    drawn.clear();
    images.preload({ kind: 'terrainTypeTexture', name: 'Rock', path: 'art/terrain/r.tga', bytes: tga(64, 10), missing: undefined });
    assert.ok(!('missing' in drawn.get(0)!));
  });

  test('a texture that does not decode draws in flat colour and says why', () => {
    const { images, drawn } = createImages([ROCK]);

    images.preload({ kind: 'terrainTypeTexture', name: 'Rock', path: 'art/terrain/r.dds', bytes: Uint8Array.from([1, 2, 3]), missing: undefined });
    assert.match(String((drawn.get(0) as { missing: string }).missing), /^art\/terrain\/r\.dds: /);
  });
});
