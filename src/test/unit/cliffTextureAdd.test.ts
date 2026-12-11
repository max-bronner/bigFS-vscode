import * as assert from 'assert';
import type { MapCliffRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { MAX_TEXTURE_CLASSES } from '../../formats/map/mapTextureClasses';
import { getCliffRecordClass } from '../../game/terrain/cellCliff';
import { createTileLayout } from '../../game/terrain/tileLayout';
import { planClassAdds, type ClassWidthAnswer } from '../../webview/map/brush/classWidths';
import { getAddedCliffTexturePatch } from '../../webview/map/brush/terrainSculpt';

const GRASS: MapTextureClass = { firstTile: 0, tileCount: 16, width: 4, name: 'GrassA' };
const ROCK: MapTextureClass = { firstTile: 16, tileCount: 16, width: 4, name: 'RockB' };

const answers = (entries: Record<string, ClassWidthAnswer>) => ({ get: (name: string) => entries[name.toLowerCase()] });

suite('Cliff texture from terrain.ini', () => {
  test('a type past the class budget or refused by the editor is refused with the reason, one that fits is placed after the last class', () => {
    const full = Array.from({ length: MAX_TEXTURE_CLASSES }, (_, at): MapTextureClass => ({ firstTile: at, tileCount: 1, width: 1, name: `T${at}` }));

    assert.deepStrictEqual(planClassAdds([GRASS, ROCK], ['SnowC'], answers({ snowc: { width: 2 } })), {
      added: [{ firstTile: 32, tileCount: 4, width: 2, name: 'SnowC' }],
    });
    assert.match(planClassAdds(full, ['SnowC'], answers({ snowc: { width: 2 } })).refusal!.reason, /texture classes/);
    assert.deepStrictEqual(planClassAdds([GRASS], ['MudD'], answers({ mudd: { refusal: 'No texture MudD.tga' } })).refusal, { name: 'MudD', reason: 'No texture MudD.tga' });
  });

  test('a type the map lacks becomes the cliff texture in one step: its class added before the patch that puts its record first', () => {
    const cliffs = new Uint32Array(9);
    const old: MapCliffRecord = { tile: ROCK.firstTile << 2, uvs: [0, 0, 1, 0, 1, 1, 0, 1], flip: 0, unknown: 0 };
    const snow: MapTextureClass = { firstTile: 32, tileCount: 4, width: 2, name: 'SnowC' };

    cliffs[4] = 1;

    const { classes, patch, edits } = getAddedCliffTexturePatch(3, 3, { cliffs, cliffRecords: [old], textureClasses: [GRASS, ROCK] }, snow);

    assert.deepStrictEqual(classes.map((entry) => entry.name), ['GrassA', 'RockB', 'SnowC']);
    assert.deepStrictEqual(edits, [{ kind: 'textureClassAdd', name: 'SnowC', width: 2, firstTile: 32 }]);
    assert.strictEqual(getCliffRecordClass(createTileLayout(classes), patch.cliffRecords![0]), 2);
    assert.deepStrictEqual(patch.cliffRecords![1], old);
    assert.deepStrictEqual(patch.rect, { x: 1, y: 1, width: 1, height: 1 });
    assert.deepStrictEqual(patch.cliffs, [2]);
  });
});
