import * as assert from 'assert';
import { findTextureFiles, getParticleTexturePaths } from '../../game/fxTextures/findTextureFiles';
import type { FxTextureShape } from '../../game/fxTextures/fxTextureShapes';
import { planFxTextureSave, suggestTextureStem } from '../../game/fxTextures/planFxTextureSave';
import { rankParticleTextures } from '../../game/fxTextures/rankParticleTextures';
import { countTextureUses, readParticleSystemTexture } from '../../game/fxTextures/readParticleSystemTexture';
import { readFxTextureSettings } from '../../game/fxTextures/readFxTextureSettings';
import { clampFlipbook, clampTextureSize, renderFxTexture } from '../../game/fxTextures/renderFxTexture';
import type { FxTextureSettings } from '../../game/fxTextures/renderFxTexture';

const SHAPES: Record<FxTextureShape['kind'], FxTextureShape> = {
  glow: { kind: 'glow', core: 0.2, falloff: 2 },
  ring: { kind: 'ring', radius: 0.6, width: 0.2, softness: 0.5 },
  star: { kind: 'star', rays: 6, rayLength: 0.9, rayWidth: 0.05, coreGlow: 0.8 },
  streak: { kind: 'streak', length: 0.9, width: 0.15, taper: 0.7 },
  puff: { kind: 'puff', noiseScale: 0.3, octaves: 4, seed: 7, edgeFalloff: 0.4 },
  flare: { kind: 'flare', core: 0.05, falloff: 3, ringRadius: 0.6, ringWidth: 0.08, rays: 4, rayLength: 0.9 },
  sparkles: { kind: 'sparkles', count: 24, seed: 7, minSize: 0.03, maxSize: 0.1 },
};

const BRIGHT_AT: Record<FxTextureShape['kind'], [number, number]> = {
  glow: [0.5, 0.5],
  ring: [0.8, 0.5],
  star: [0.5, 0.5],
  streak: [0.5, 0.5],
  puff: [0.5, 0.5],
  flare: [0.5, 0.5],
  sparkles: [-1, -1],
};

const render = (shape: FxTextureShape, extra: Partial<FxTextureSettings> = {}) => renderFxTexture({ size: 64, shape, alpha: 'brightness', ...extra });

const getPixel = ({ width, pixels }: { width: number; pixels: Uint8Array }, x: number, y: number) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];

const withSeed = (shape: FxTextureShape, seed: number): FxTextureShape => ({ ...shape, seed }) as FxTextureShape;

suite('FX textures', () => {
  for (const shape of Object.values(SHAPES)) {
    test(`${shape.kind}: the size asked, the same pixels again, nothing at the border and the alpha rule (key test)`, () => {
      const image = render(shape, { colour: [255, 128, 0] });

      assert.deepStrictEqual([image.width, image.height, image.pixels.length], [64, 64, 64 * 64 * 4]);
      assert.deepStrictEqual(render(shape, { colour: [255, 128, 0] }).pixels, image.pixels);
      if ('seed' in shape) {
        assert.notDeepStrictEqual(render(withSeed(shape, 8), { colour: [255, 128, 0] }).pixels, image.pixels, 'another seed draws another texture');
      }
      for (const [x, y] of [[0, 0], [63, 0], [0, 32], [63, 63]]) {
        assert.strictEqual(getPixel(image, x, y)[3], 0, `nothing at ${x},${y}`);
      }

      let brightest = 0;

      for (let at = 0; at < image.pixels.length; at += 4) {
        const [red, green, blue, alpha] = image.pixels.subarray(at, at + 4);

        brightest = Math.max(brightest, alpha);
        assert.ok(Math.abs(red - alpha) <= 1 && Math.abs(green - alpha * (128 / 255)) <= 1 && blue === 0, `pixel ${at / 4}`);
      }
      assert.ok(brightest > 128, 'something is drawn');

      const [x, y] = BRIGHT_AT[shape.kind];

      if (x >= 0) {
        assert.ok(getPixel(image, Math.floor(x * 63), Math.floor(y * 63))[3] > 64, 'bright where the shape is');
      }

      const separate = render(shape, { colour: [255, 128, 0], alpha: 'separate' });

      for (let at = 0; at < separate.pixels.length; at += 4) {
        assert.deepStrictEqual([...separate.pixels.subarray(at, at + 3)], [255, 128, 0], 'a separate alpha leaves the colour flat');
        assert.strictEqual(separate.pixels[at + 3], image.pixels[at + 3], 'and the shape in alpha');
      }
    });
  }

  test('greyscale is white scaled by the shape', () => {
    const image = render(SHAPES.glow);
    const [red, green, blue, alpha] = getPixel(image, 32, 32);

    assert.deepStrictEqual([red, green, blue], [alpha, alpha, alpha]);
    assert.strictEqual(alpha, 255);
  });

  test('a size is clamped to a power of two from 16 to 512 (key test)', () => {
    assert.deepStrictEqual(
      [1, 16, 20, 24, 100, 128, 300, 512, 4096, 1e9, 0, -5, Number.NaN].map(clampTextureSize),
      [16, 16, 16, 32, 128, 128, 256, 512, 512, 512, 128, 128, 128],
    );
    assert.strictEqual(renderFxTexture({ size: 100000, shape: SHAPES.glow, alpha: 'brightness' }).pixels.length, 512 * 512 * 4);
    assert.strictEqual(renderFxTexture({ size: 3, shape: SHAPES.glow, alpha: 'brightness' }).width, 16);
  });

  test('a flipbook lays its frames out in rows, the shape grown and faded across them (key test)', () => {
    const flipbook = { frames: 4, framesPerRow: 2, scaleFrom: 0.3, scaleTo: 1, fadeFrom: 1, fadeTo: 0.5 };
    const image = render(SHAPES.glow, { flipbook });
    const frame = (index: number) => [(index % 2) * 32, Math.floor(index / 2) * 32];
    const at = (index: number, dx: number) => getPixel(image, frame(index)[0] + 16 + dx, frame(index)[1] + 16)[3];

    assert.deepStrictEqual([image.width, image.height], [64, 64]);
    assert.strictEqual(at(0, 0), 255);
    assert.ok(Math.abs(at(3, 0) - 128) <= 1, 'the last frame fades to half');
    assert.ok(at(0, 10) < at(3, 10), 'the first frame draws the glow smaller');
    assert.deepStrictEqual(clampFlipbook({ ...flipbook, frames: 99, framesPerRow: 3 }, 64), { framesPerRow: 4, frames: 16 });
    assert.deepStrictEqual(clampFlipbook({ ...flipbook, frames: 64, framesPerRow: 8 }, 16), { framesPerRow: 2, frames: 4 });
  });

  test('a texture is saved under its first two letters as a .dds, DXT1 when additive and DXT5 otherwise (key test)', () => {
    const brightness = { alpha: 'brightness' } as const;

    assert.deepStrictEqual(planFxTextureSave('ExGlow01', brightness, true), { gamePath: 'art/compiledtextures/ex/exglow01.dds', iniName: 'exglow01.tga', format: 'DXT1' });
    assert.deepStrictEqual(planFxTextureSave('mysmoke', brightness, false), { gamePath: 'art/compiledtextures/my/mysmoke.dds', iniName: 'mysmoke.tga', format: 'DXT5' });
    assert.strictEqual((planFxTextureSave('exglow01', { alpha: 'separate' }, true) as { format: string }).format, 'DXT5');
    for (const bad of ['x', '', '../evil', 'two words', 'dot.dds']) {
      assert.match(String(planFxTextureSave(bad, brightness, true)), /letters, digits or underscores/, bad);
    }
    assert.match(String(planFxTextureSave('APT_Glow', brightness, true)), /art\/textures/);
    assert.strictEqual(suggestTextureStem(SHAPES.puff, (stem) => ['exspuff01', 'exspuff02'].includes(stem)), 'exspuff03');
    assert.strictEqual(suggestTextureStem(SHAPES.glow, () => false), 'exlglow01');
    assert.strictEqual(suggestTextureStem(SHAPES.sparkles, () => false), 'exesparkles01');
  });

  test('a name is found as the game looks it up: below its first two letters, the .dds first', () => {
    assert.deepStrictEqual(getParticleTexturePaths('EXSmoke.tga'), [
      'art/compiledtextures/ex/exsmoke.dds',
      'art/compiledtextures/ex/exsmoke.tga',
      'art/compiledtextures/ex/exsmoke.jpg',
      'art/compiledtextures/ex/exsmoke.png',
    ]);
    assert.strictEqual(getParticleTexturePaths('apt_Glow.tga')[0], 'art/textures/apt_glow.dds');
    assert.deepStrictEqual(
      findTextureFiles([
        'art/compiledtextures/ex/exsmoke.tga',
        'art/compiledtextures/ex/exsmoke.dds',
        'art/compiledtextures/zz/exlost.dds',
        'art/compiledtextures/ex/exmodel.w3d',
        'art/textures/exother.dds',
        'art/textures/apt_glow.tga',
        'art/compiledtextures/ap/apt_lost.dds',
      ]),
      [
        { stem: 'exsmoke', path: 'art/compiledtextures/ex/exsmoke.dds' },
        { stem: 'apt_glow', path: 'art/textures/apt_glow.tga' },
      ],
    );
  });

  test('posted settings are read field by field, anything else refused (key test)', () => {
    const posted = { size: 64, shape: { ...SHAPES.ring, extra: 'dropped' }, alpha: 'separate', colour: [1, 2, 3], flipbook: { frames: 4, framesPerRow: 2, scaleFrom: 0.5, scaleTo: 1, fadeFrom: 1, fadeTo: 0 }, pixels: [1, 2] };

    assert.deepStrictEqual(readFxTextureSettings(posted), {
      size: 64,
      shape: SHAPES.ring,
      alpha: 'separate',
      colour: [1, 2, 3],
      flipbook: posted.flipbook,
    });
    for (const bad of [
      undefined,
      { ...posted, size: '64' },
      { ...posted, shape: { kind: 'cube' } },
      { ...posted, shape: { ...SHAPES.ring, radius: Number.NaN } },
      { ...posted, alpha: 'none' },
      { ...posted, colour: [1, 2] },
      { ...posted, flipbook: { frames: 4 } },
    ]) {
      assert.strictEqual(typeof readFxTextureSettings(bad), 'string', JSON.stringify(bad));
    }
  });

  test('a particle system names its texture in either form; a model is no texture', () => {
    assert.deepStrictEqual(readParticleSystemTexture(['  System', '    ParticleName = EXSmoke.tga ; dark', '  End']), { name: 'EXSmoke.tga', isModel: false });
    assert.deepStrictEqual(readParticleSystemTexture(['  Type = DRAWABLE', '  ParticleName = exrock']), { name: 'exrock', isModel: true });
    assert.deepStrictEqual(readParticleSystemTexture(['  ParticleName = exrock.w3d']), { name: 'exrock.w3d', isModel: true });
    assert.deepStrictEqual(readParticleSystemTexture(['  Draw = RenderObjectDraw', '  End', '  ParticleName = exrock']), { name: 'exrock', isModel: true });
    assert.strictEqual(readParticleSystemTexture(['  Lifetime = 10']), undefined);
    assert.deepStrictEqual(
      [...countTextureUses([{ name: 'a.tga', isModel: false }, { name: 'A.dds', isModel: false }, { name: 'm.w3d', isModel: true }, undefined])],
      [['a', 2]],
    );
  });

  test('the ranking puts used names first, then the FX groups in order, then other ex names, then the rest (key test)', () => {
    const files = ['zebra', 'exwater', 'exother', 'exsmoke', 'exfire', 'exlight', 'aardvark', 'used2', 'used5'].map((stem) => ({ stem, path: `art/compiledtextures/${stem.slice(0, 2)}/${stem}.dds` }));
    const uses = new Map([
      ['used2', 2],
      ['used5', 5],
      ['exmissing', 40],
    ]);
    const ranked = rankParticleTextures(files, uses);

    assert.deepStrictEqual(
      ranked.map(({ stem }) => stem),
      ['used5', 'used2', 'exsmoke', 'exlight', 'exfire', 'exwater', 'exother', 'aardvark', 'zebra'],
    );
    assert.deepStrictEqual(ranked[0], { stem: 'used5', path: 'art/compiledtextures/us/used5.dds', name: 'used5.tga', uses: 5 });
    assert.strictEqual(ranked[2].group, 'exs');
  });
});
