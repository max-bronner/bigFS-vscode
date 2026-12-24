import * as assert from 'assert';
import { DEFAULT_CLIFF_SETTINGS, isCliffSettingChanged } from '../../webview/map/cliffMenu';
import { DEFAULT_SELECT_OPTIONS, isGridMenuChanged } from '../../webview/map/selectOptions';
import { DEFAULT_TEXTURE_EDGE, formatEdgeLabel, isTextureEdgeChanged } from '../../webview/map/terrainToolOptions';

suite('Map option menus', () => {
  test('Cliffs is marked once placing is off or the slope is not the game\'s', () => {
    assert.ok(!isCliffSettingChanged({ ...DEFAULT_CLIFF_SETTINGS }));
    assert.ok(isCliffSettingChanged({ ...DEFAULT_CLIFF_SETTINGS, isMarkingCliffs: false }));
    assert.ok(isCliffSettingChanged({ ...DEFAULT_CLIFF_SETTINGS, cliffSlope: 30 }));
  });

  test('Edge is marked by a hard or noise edge or another merge, and its label names the edge', () => {
    assert.ok(!isTextureEdgeChanged(DEFAULT_TEXTURE_EDGE));
    assert.ok(isTextureEdgeChanged({ ...DEFAULT_TEXTURE_EDGE, textureEdge: 'noise' }));
    assert.ok(isTextureEdgeChanged({ ...DEFAULT_TEXTURE_EDGE, textureMerge: 'mixed' }));
    assert.deepStrictEqual([formatEdgeLabel('soft'), formatEdgeLabel('noise')], ['Edge: Soft', 'Edge: Noise']);
  });

  test('Grid is marked by another grid size in both views, and by Follow ground off only in 3D, where it is shown', () => {
    const followOff = { ...DEFAULT_SELECT_OPTIONS, followGround: false };

    assert.ok(!isGridMenuChanged({ ...DEFAULT_SELECT_OPTIONS, snap: true }, '3d'), 'Snap is the bar\'s own toggle');
    assert.ok(isGridMenuChanged({ ...DEFAULT_SELECT_OPTIONS, grid: 20 }, '2d'));
    assert.deepStrictEqual([isGridMenuChanged(followOff, '2d'), isGridMenuChanged(followOff, '3d')], [false, true]);
  });
});
