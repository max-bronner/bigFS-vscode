import * as assert from 'assert';
import { areRunsWellFormed, parseRu, writeRu } from '../../formats/apt/aptGeometry';
import type { RuRun } from '../../formats/apt/aptGeometry';
import { drawLines, drawPolygon, eraseAt, makeSolid } from '../../webview/apt/drawOntoShape';

const SQUARE: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
const RED: [number, number, number, number] = [255, 0, 0, 128];

const save = (runs: RuRun[]): RuRun[] => {
  assert.ok(areRunsWellFormed(runs));
  return parseRu(writeRu(runs));
};

suite('APT shape drawing', () => {
  test('a rectangle on an empty shape is one fill of two triangles', () => {
    const { runs, run } = drawPolygon([], SQUARE, { kind: 'colour', colour: RED })!;

    assert.strictEqual(run, 0);
    assert.deepStrictEqual(save(runs), runs);
    assert.deepStrictEqual(runs[0].style, { kind: 'solid', color: RED });
    assert.strictEqual(runs[0].triangles.length, 12);
  });

  test('drawing into a picked fill adds to it, another colour goes on top', () => {
    const first = drawPolygon([], SQUARE, { kind: 'colour', colour: RED })!;
    const more = drawPolygon(first.runs, [[20, 0], [30, 0], [20, 10]], { kind: 'run', run: 0 })!;
    const top = drawPolygon(more.runs, SQUARE, { kind: 'colour', colour: [1, 2, 3, 4] })!;

    assert.strictEqual(more.runs.length, 1);
    assert.strictEqual(more.runs[0].triangles.length, 18);
    assert.strictEqual(top.run, 1);
    assert.strictEqual(first.runs[0].triangles.length, 12, 'the runs drawn on stay as they are');
  });

  test("a textured rectangle lays the image's used box over itself", () => {
    const { runs } = drawPolygon([], [[10, 20], [30, 20], [30, 60], [10, 60]], { kind: 'image', image: 4, box: [8, 0, 28, 20] })!;
    const [{ style }] = save(runs);

    assert.ok(style.kind === 'texture');
    assert.strictEqual(style.character, 4);

    const [a, b, c, d, e, f] = style.transform;

    assert.deepStrictEqual([a * 10 + c * 20 + e, b * 10 + d * 20 + f], [8, 0]);
    assert.deepStrictEqual([a * 30 + c * 60 + e, b * 30 + d * 60 + f], [28, 20]);
    assert.deepStrictEqual(makeSolid(runs[0]).style, { kind: 'solid', color: [255, 255, 255, 255] });
  });

  test('a path of points is a line between each two, with its width', () => {
    const { runs } = drawLines([], [[0, 0], [10, 0], [10, 5]], { kind: 'colour', colour: RED, width: 2.5 })!;

    assert.deepStrictEqual(save(runs), [{ style: { kind: 'line', width: 2.5, color: RED }, triangles: [], lines: [0, 0, 10, 0, 10, 0, 10, 5] }]);
    assert.strictEqual(drawLines([], [[0, 0]], { kind: 'colour', colour: RED, width: 1 }), undefined);
  });

  test('erasing takes the topmost thing at a point, and with its last one the run', () => {
    const fill = drawPolygon([], SQUARE, { kind: 'colour', colour: RED })!.runs;
    const { runs } = drawLines(fill, [[0, 5], [10, 5]], { kind: 'colour', colour: RED, width: 2 })!;
    const withoutLine = eraseAt(runs, [5, 5.5], 0)!;

    assert.deepStrictEqual(withoutLine, fill);
    assert.strictEqual(eraseAt(withoutLine, [9, 1], 0)![0].triangles.length, 6);
    assert.strictEqual(eraseAt(withoutLine, [40, 40], 1), undefined);
  });

  test('a shape emptied writes a file that reads as empty', () => {
    assert.deepStrictEqual(save([]), []);
  });

  test('a polygon without area draws nothing', () => {
    assert.strictEqual(drawPolygon([], [[0, 0], [5, 0], [10, 0]], { kind: 'colour', colour: RED }), undefined);
  });
});
