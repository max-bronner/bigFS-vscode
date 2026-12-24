import * as assert from 'assert';
import { isOutsideMap } from '../../game/mapgen/world/populateWorld';
import { readGround } from '../../formats/map/mapGround';

suite('Map generator map edge', () => {
  const [size, border] = [161, 30];
  const ground = readGround({ width: size, height: size, border, boundaries: [[100, 100]], samples: new Uint16Array(size * size), verticalScale: 0.039 });

  test('key: an object wholly past the playable edge is outside the map, one that reaches in and a waterfall are not', () => {
    const at = (template: string, x: number, y: number) => isOutsideMap({ ground }, { template, x, y });

    assert.ok(at('OptGrass03', -80, 500));
    assert.ok(at('Amb_WaterRiver1Loop', 500, 1100));
    assert.ok(at('OptGrass03', -25, 500));
    assert.ok(!at('OptGrass03', -10, 500));
    assert.ok(!at('PTree24', -30, 500));
    assert.ok(!at('OptGrass03', 500, 500));
    assert.ok(!at('WideWaterfall01', -120, 500));
  });
});
