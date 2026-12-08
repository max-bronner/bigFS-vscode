import * as assert from 'assert';
import { DEFAULT_BUILD_RULES } from '../../game/terrain/buildableGround';
import { createTerrainOverlay } from '../../webview/map/terrainOverlay';
import type { HeightsView, TerrainView } from '../../webview/map/protocol';

const buildOverlay = () => {
  const heights: HeightsView = { width: 20, height: 20, border: 2, boundaries: [[15, 15]], samples: new Uint16Array(400).fill(2560) };
  const flags = new Uint8Array(400);
  const terrain = { verticalScale: 10 / 256, water: [], passability: { version: 18, planes: 6, flags } } as unknown as TerrainView;
  const overlay = createTerrainOverlay({ getHeights: () => heights, getTerrain: () => terrain, getRules: () => DEFAULT_BUILD_RULES });

  return { overlay, flags, heights };
};

const texel = (pixels: Uint8Array, x: number, y: number) => [...pixels.subarray((y * 19 + x) * 4, (y * 19 + x) * 4 + 4)];

suite('Map terrain overlay', () => {
  test('shows nothing until asked, then cliffs in red, unbuildable ground in orange and the border tinted', () => {
    const { overlay, flags } = buildOverlay();

    flags[13 * 20 + 13] = 1;
    overlay.update();
    assert.strictEqual(overlay.pixels, undefined);

    overlay.setLook({ isBuildableShown: true, isBorderShown: true });

    const pixels = overlay.pixels!;

    assert.deepStrictEqual(texel(pixels, 13, 13).slice(0, 3), [0xf1, 0x4c, 0x4c]);
    assert.deepStrictEqual(texel(pixels, 11, 13).slice(0, 3), [0xe8, 0x91, 0x2d]);
    assert.ok(texel(pixels, 0, 0)[3] >= 120);
    assert.strictEqual(texel(pixels, 7, 7)[3], 0);
  });

  test('a passability mode shows its own plane, and a change redraws only near it', () => {
    const { overlay, flags } = buildOverlay();

    overlay.setLook({ mode: 'narrowPassage' });
    assert.strictEqual(texel(overlay.pixels!, 5, 5)[3], 0);

    const before = overlay.version;

    flags[5 * 20 + 5] = 0b100;
    overlay.update({ x: 5, y: 5, width: 1, height: 1 });
    assert.ok(overlay.version > before);
    assert.ok(texel(overlay.pixels!, 5, 5)[3] > 0);

    flags[6 * 20 + 6] = 0b10001;
    overlay.setLook({ mode: 'passable' });
    assert.deepStrictEqual(texel(overlay.pixels!, 6, 6).slice(0, 3), [137, 209, 133]);
  });
});
