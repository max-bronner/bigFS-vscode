import * as assert from 'assert';
import { clampColour, convertHsvToRgb, convertRgbToHsv, formatHexColour, readHexColour, roundToScale } from '../../core/rgbaColour';

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

suite('RGBA colours', () => {
  test('hue, saturation and value convert to the primaries and back', () => {
    for (const [hue, rgb] of [
      [0, [1, 0, 0]],
      [60, [1, 1, 0]],
      [120, [0, 1, 0]],
      [180, [0, 1, 1]],
      [240, [0, 0, 1]],
      [300, [1, 0, 1]],
    ] as const) {
      const { red, green, blue } = convertHsvToRgb({ hue, saturation: 1, value: 1 });

      assert.deepStrictEqual([red, green, blue], rgb);
      near(convertRgbToHsv({ red, green, blue, alpha: 1 }).hue, hue);
    }
  });

  test('a mixed colour survives the round trip', () => {
    const colour = { red: 0.8, green: 0.4, blue: 0.2, alpha: 1 };
    const hsv = convertRgbToHsv(colour);
    const back = convertHsvToRgb(hsv);

    near(hsv.hue, 20);
    near(hsv.saturation, 0.75);
    near(hsv.value, 0.8);
    near(back.red, 0.8);
    near(back.green, 0.4);
    near(back.blue, 0.2);
  });

  test('a grey or a black keeps the hue and saturation it had, so the square does not jump', () => {
    const previous = { hue: 200, saturation: 0.6, value: 0.5 };

    assert.deepStrictEqual(convertRgbToHsv({ red: 0.5, green: 0.5, blue: 0.5, alpha: 1 }, previous), { hue: 200, saturation: 0, value: 0.5 });
    assert.deepStrictEqual(convertRgbToHsv({ red: 0, green: 0, blue: 0, alpha: 1 }, previous), { hue: 200, saturation: 0.6, value: 0 });
  });

  test('hex codes read in every length, with or without # and in any casing', () => {
    assert.deepStrictEqual(readHexColour('#FF8000'), { red: 1, green: 128 / 255, blue: 0, alpha: 1 });
    assert.deepStrictEqual(readHexColour('ff800080'), { red: 1, green: 128 / 255, blue: 0, alpha: 128 / 255 });
    assert.deepStrictEqual(readHexColour(' #f80 '), { red: 1, green: 136 / 255, blue: 0, alpha: 1 });
    assert.deepStrictEqual(readHexColour('#f808'), { red: 1, green: 136 / 255, blue: 0, alpha: 136 / 255 });
  });

  test('bad hex text reads as nothing', () => {
    for (const text of ['', '#', '#ff', '#fffff', '#fffffff', '#ffffffff0', '#gg0000', 'red', '#12 456', '0x123456']) {
      assert.strictEqual(readHexColour(text), undefined, text);
    }
  });

  test('a colour formats as an upper-case hex code, alpha only when asked, out-of-range channels clamped', () => {
    const colour = { red: 1, green: 128 / 255, blue: 0, alpha: 0.5 };

    assert.strictEqual(formatHexColour(colour, false), '#FF8000');
    assert.strictEqual(formatHexColour(colour, true), '#FF800080');
    assert.strictEqual(formatHexColour({ red: 1.6, green: -0.2, blue: 0.5, alpha: 1 }, false), '#FF0080');
  });

  test('clamping keeps the swatch in range and leaves the value given alone', () => {
    const light = { red: 1.4, green: 0.5, blue: -1, alpha: Number.NaN };

    assert.deepStrictEqual(clampColour(light), { red: 1, green: 0.5, blue: 0, alpha: 0 });
    assert.strictEqual(light.red, 1.4);
  });

  test('a dragged channel rounds to whole bytes on 255 and thousandths on 1', () => {
    assert.strictEqual(roundToScale(160.3 / 255, 255), 160 / 255);
    assert.strictEqual(roundToScale(0.627451, 1), 0.627);
  });
});
