import * as assert from 'assert';
import { OBJECT_GRAPH_STYLE } from '../../features/objectGraph/objectGraphStyle';
import { NAMESPACE_FAMILIES } from '../../webview/objectGraph/namespaceStyle';
import { KEY_MARKS, KEY_SHORTCUTS } from '../../webview/objectGraph/graphKey';

const toLinear = (value: number) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

const getHslLuminance = (hue: number, saturation: number, lightness: number) => {
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;

    return toLinear(l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1))));
  };

  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
};

const getContrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const getHexLuminance = (hex: string) =>
  0.2126 * toLinear(parseInt(hex.slice(1, 3), 16) / 255) +
  0.7152 * toLinear(parseInt(hex.slice(3, 5), 16) / 255) +
  0.0722 * toLinear(parseInt(hex.slice(5, 7), 16) / 255);

const readNamespaceColour = (selector: RegExp) => {
  const match = OBJECT_GRAPH_STYLE.match(selector);

  assert.ok(match, `${selector} sets the namespace colour`);
  return { saturation: Number(match[1]), lightness: Number(match[2]) };
};

suite('Object graph style', () => {
  const themes = [
    { name: 'Light+', background: '#f3f3f3', colour: readNamespaceColour(/body\.vscode-light \{ --ns-saturation: (\d+)%; --ns-lightness: (\d+)%/) },
    { name: 'Dark+', background: '#252526', colour: readNamespaceColour(/body \{[^}]*--ns-saturation: (\d+)%;\s*--ns-lightness: (\d+)%/) },
  ];

  for (const { name, background, colour } of themes) {
    test(`every family's label reads at 4.5:1 in ${name}`, () => {
      for (const family of NAMESPACE_FAMILIES) {
        const luminance = getHslLuminance(family.hue, colour.saturation * family.chroma, colour.lightness);

        assert.ok(
          getContrast(luminance, getHexLuminance(background)) >= 4.5,
          `${family.name} is ${getContrast(luminance, getHexLuminance(background)).toFixed(2)}:1`,
        );
      }
    });
  }

  test('the wires from the slots to the blocks stand out at 3:1 from the plane in Dark Modern and Light Modern', () => {
    const share = Number(/\.wire\.module \{ stroke: color-mix\(in srgb, var\(--vscode-foreground\) (\d+)%, transparent\)/.exec(OBJECT_GRAPH_STYLE)?.[1]) / 100;
    const blend = (foreground: string, background: string) =>
      `#${[1, 3, 5]
        .map((at) => Math.round(share * parseInt(foreground.slice(at, at + 2), 16) + (1 - share) * parseInt(background.slice(at, at + 2), 16)))
        .map((channel) => channel.toString(16).padStart(2, '0'))
        .join('')}`;

    for (const { foreground, background } of [
      { foreground: '#cccccc', background: '#1f1f1f' },
      { foreground: '#3b3b3b', background: '#ffffff' },
    ]) {
      const contrast = getContrast(getHexLuminance(blend(foreground, background)), getHexLuminance(background));

      assert.ok(contrast >= 3, `${contrast.toFixed(2)}:1 on ${background}`);
    }
  });

  test('the key lists every family, and says what its marks and keys are', () => {
    assert.ok(NAMESPACE_FAMILIES.every((family) => family.examples.length > 0));
    assert.ok(KEY_MARKS.length >= 3 && KEY_SHORTCUTS.some((shortcut) => shortcut.keys === 'Shift+A'));
  });

  test("the key explains every mark the page draws and lists only keys that do something", () => {
    const marks = KEY_MARKS.map(({ mark }) => mark).join(' | ');

    for (const drawn of ['Grey', 'Icon', '🔒', 'Dashed box', '#4', 'Inspector']) {
      assert.ok(marks.includes(drawn), `the key explains ${drawn}`);
    }
    assert.deepStrictEqual(
      [KEY_SHORTCUTS.some(({ keys }) => keys.includes('Space')), KEY_SHORTCUTS.some(({ keys }) => keys === 'Esc')],
      [false, true],
    );
  });
});
