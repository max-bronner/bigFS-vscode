import { deflateSync } from 'zlib';
import * as assert from 'assert';
import { decodeDds, decodeTexture, decodeTga, hasTgaAlpha, readDdsLayout } from '../../formats/texture/textureTools';
import { encodeDds, encodeTga } from '../../formats/texture/textureEncode';
import { isSameBytes } from '../../core/isSameBytes';
import { decodeImage } from '../../node/decodeImage';
import { decodePng, encodePng } from '../../node/png';
import { compressEar } from '../../formats/refpack/refpack';

const buildGradient = () => {
  const width = 8;
  const height = 4;
  const pixels = new Uint8Array(width * height * 4);

  for (let index = 0; index < width * height; index++) {
    pixels.set(
      [index * 7, 255 - index * 5, index * 3, index < 16 ? 255 : 0],
      index * 4,
    );
  }

  return { width, height, pixels };
};

suite('Texture encoding', () => {
  test('a header says what decoding says of a DDS or TGA: its format, its whole mip levels and its alpha', () => {
    const image = { width: 8, height: 4, pixels: new Uint8Array(8 * 4 * 4).fill(200) };

    for (const format of ['DXT1', 'DXT3', 'DXT5', 'RGBA'] as const) {
      for (const hasMips of [false, true]) {
        const bytes = encodeDds(image, format, hasMips);
        const decoded = decodeDds(bytes);

        assert.deepStrictEqual(readDdsLayout(bytes), { format: decoded.format, levelCount: decoded.levels.length }, `${format} ${hasMips}`);
        const cut = bytes.subarray(0, bytes.length - 1);

        const levels = (read: () => number) => {
          try {
            return read();
          } catch (error) {
            return (error as Error).message;
          }
        };

        assert.strictEqual(levels(() => readDdsLayout(cut).levelCount), levels(() => decodeDds(cut).levels.length), `${format} ${hasMips} cut`);
      }
    }
    for (const hasAlpha of [false, true]) {
      const bytes = encodeTga(image, hasAlpha);

      assert.strictEqual(hasTgaAlpha(bytes), decodeTga(bytes).hasAlpha);
    }
    assert.throws(() => readDdsLayout(new Uint8Array(10)), /Too short/);
  });

  test('two byte arrays are the same only when every byte is, wherever in their buffers they start', () => {
    const bytes = Uint8Array.from({ length: 103 }, (_value, at) => (at * 7) & 255);
    const shifted = new Uint8Array(104);

    shifted.set(bytes, 1);
    for (const [a, b] of [
      [bytes, bytes.slice()],
      [bytes, shifted.subarray(1)],
      [bytes.subarray(4), bytes.slice(4)],
    ]) {
      assert.ok(isSameBytes(a, b));
      for (const at of [0, 50, a.length - 1]) {
        const other = b.slice();

        other[at] ^= 1;
        assert.ok(!isSameBytes(a, other), `byte ${at}`);
      }
    }
    assert.ok(!isSameBytes(bytes, bytes.subarray(1)));
  });

  test('a TGA is stored bottom up, as retail TGAs are', () => {
    const source = buildGradient();
    const bytes = encodeTga(source, true);
    const lastRow = (source.height - 1) * source.width * 4;

    assert.strictEqual(bytes[17] & 0x20, 0);
    assert.deepStrictEqual(
      [...bytes.subarray(18, 22)],
      [source.pixels[lastRow + 2], source.pixels[lastRow + 1], source.pixels[lastRow], source.pixels[lastRow + 3]],
    );
  });

  test('PNG and TGA round-trip exactly', () => {
    const source = buildGradient();

    assert.deepStrictEqual(decodePng(encodePng(source)), source);
    assert.deepStrictEqual(
      decodeTga(encodeTga(source, true)).levels[0].pixels,
      source.pixels,
    );

    const opaque = decodeTga(encodeTga(source, false));

    assert.strictEqual(opaque.format, 'TGA 24-bit');
    assert.ok(
      opaque.levels[0].pixels.every(
        (value, index) => index % 4 !== 3 || value === 255,
      ),
    );
  });

  test('a file name picks the decoder: .dds in any case a DDS, .png a PNG, any other name a TGA', () => {
    const source = buildGradient();
    const dds = encodeDds(source, 'RGBA', true);
    const tga = encodeTga(source, true);
    const png = encodePng(source);

    assert.deepStrictEqual(decodeTexture('art/textures/Grass.DDS', dds), decodeDds(dds));
    assert.strictEqual(decodeTexture('art/textures/Grass.DDS', dds).levels.length, 4);
    assert.deepStrictEqual(decodeTexture('grass.tga', tga), decodeTga(tga));
    assert.deepStrictEqual(decodeTexture('grass', tga), decodeTga(tga));
    assert.throws(() => decodeTexture('grass.tga', dds));
    assert.deepStrictEqual(decodeImage('a/Grass.PNG', png), source);
    assert.deepStrictEqual(decodeImage('a/grass.dds', dds), decodeDds(dds).levels[0]);
    assert.deepStrictEqual(decodeImage('a/grass.tga', tga), decodeTga(tga).levels[0]);
  });

  test('DDS reads back in its format, with mips and close colours', () => {
    const source = buildGradient();

    for (const format of ['DXT1', 'DXT3', 'DXT5', 'RGBA'] as const) {
      const decoded = decodeDds(encodeDds(source, format, true));

      assert.strictEqual(
        decoded.format,
        format === 'RGBA' ? 'uncompressed 32-bit' : format,
      );
      assert.deepStrictEqual(
        decoded.levels.map((level) => [level.width, level.height]),
        [
          [8, 4],
          [4, 2],
          [2, 1],
          [1, 1],
        ],
      );

      const error = Math.max(
        ...Array.from(decoded.levels[0].pixels, (value, index) =>
          format === 'DXT1' && source.pixels[index - (index % 4) + 3] < 128
            ? 0
            : Math.abs(value - source.pixels[index]),
        ),
      );

      assert.ok(
        error <= (format === 'RGBA' ? 0 : 32),
        `${format}: largest error ${error}`,
      );
    }
  });

  test('a PNG filtered with Paeth decodes', () => {
    const source = buildGradient();
    const stride = source.width * 4;
    const raw = new Uint8Array((stride + 1) * source.height);

    for (let row = 0; row < source.height; row++) {
      raw[row * (stride + 1)] = 4;

      for (let index = 0; index < stride; index++) {
        const at = (r: number, i: number) =>
          r < 0 || i < 0 ? 0 : source.pixels[r * stride + i];
        const left = at(row, index - 4);
        const up = at(row - 1, index);
        const upLeft = at(row - 1, index - 4);
        const p = left + up - upLeft;
        const [pa, pb, pc] = [
          Math.abs(p - left),
          Math.abs(p - up),
          Math.abs(p - upLeft),
        ];
        const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;

        raw[row * (stride + 1) + 1 + index] =
          (at(row, index) - predictor) & 255;
      }
    }

    const plain = encodePng(source);
    const header = plain.subarray(0, 33);
    const idat = deflateSync(raw);
    const chunk = new Uint8Array(12 + idat.length);
    const view = new DataView(chunk.buffer);

    view.setUint32(0, idat.length);
    chunk.set([73, 68, 65, 84], 4);
    chunk.set(idat, 8);

    const png = Uint8Array.from([
      ...header,
      ...chunk,
      0,
      0,
      0,
      0,
      73,
      69,
      78,
      68,
      0,
      0,
      0,
      0,
    ]);

    assert.deepStrictEqual(decodePng(png), source);
    assert.throws(() => decodePng(Uint8Array.of(1, 2, 3)), /Not a PNG/);
  });

  test('DXT endpoints are rounded, so a solid colour comes back close', () => {
    const pixels = new Uint8Array(4 * 4 * 4);

    for (let index = 0; index < 16; index++) {
      pixels.set([200, 100, 50, 255], index * 4);
    }

    for (const format of ['DXT1', 'DXT3', 'DXT5'] as const) {
      const shown = decodeDds(
        encodeDds({ width: 4, height: 4, pixels }, format, false),
      ).levels[0].pixels;

      for (let index = 0; index < 16; index++) {
        [200, 100, 50].forEach((expected, channel) =>
          assert.ok(
            Math.abs(shown[index * 4 + channel] - expected) <= 4,
            `${format} channel ${channel} is ${shown[index * 4 + channel]}`,
          ),
        );
      }
    }
  });

  test('a DXT1 gradient keeps a high PSNR', () => {
    const [width, height] = [64, 64];
    const pixels = new Uint8Array(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        pixels.set([x * 4, y * 4, (x + y) * 2, 255], (y * width + x) * 4);
      }
    }

    const shown = decodeDds(encodeDds({ width, height, pixels }, 'DXT1', true))
      .levels[0].pixels;
    let error = 0;

    for (let index = 0; index < width * height; index++) {
      for (let channel = 0; channel < 3; channel++) {
        error +=
          (shown[index * 4 + channel] - pixels[index * 4 + channel]) ** 2;
      }
    }

    const psnr = 10 * Math.log10((255 * 255) / (error / (width * height * 3)));

    assert.ok(psnr > 35, `PSNR ${psnr}`);
  });

  test('an EAR-wrapped TGA and DDS decode', () => {
    const source = buildGradient();

    assert.deepStrictEqual(
      decodeTga(compressEar(encodeTga(source, true))).levels[0].pixels,
      source.pixels,
    );
    assert.strictEqual(
      decodeDds(compressEar(encodeDds(source, 'DXT5', false))).format,
      'DXT5',
    );
  });
});
