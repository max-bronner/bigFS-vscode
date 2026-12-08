import * as assert from 'assert';
import { MAX_MARKS, describeMarked, paintSelection, splitMarked } from '../../webview/map/selectionPaint';
import type { SelectionMark } from '../../webview/map/selectionPaint';
import { isBehindGround } from '../../webview/map/selectionShapes';

const ridge = (x: number) => (x > 40 && x < 60 ? 50 : 0);

const createRecorder = () => {
  const strokes: { alpha: number; dash: number[] }[] = [];
  let dash: number[] = [];
  let fills = 0;
  const context = {
    globalAlpha: 1,
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    arc: () => undefined,
    setLineDash: (next: number[]) => (dash = next),
    stroke: () => strokes.push({ alpha: context.globalAlpha, dash }),
    fill: () => (fills += 1),
  };

  return { context: context as unknown as CanvasRenderingContext2D, strokes, getFills: () => fills };
};

const withPage = (run: () => void) => {
  const global = globalThis as { document?: unknown; getComputedStyle?: unknown };
  const saved = { document: global.document, getComputedStyle: global.getComputedStyle };

  global.document = { body: { classList: { contains: () => false } } };
  global.getComputedStyle = () => ({ getPropertyValue: () => '' });
  try {
    run();
  } finally {
    Object.assign(global, saved);
  }
};

const mark = (isBehind: boolean): SelectionMark => ({ ring: [[0, 0, 0], [1, 0, 0]], brackets: [], isBehind });

suite('Map selection marks', () => {
  test('a hill between the eye and an object hides it; open ground does not', () => {
    const ground = (x: number) => ridge(x);

    assert.strictEqual(isBehindGround([0, 0, 20], [100, 0, 0], ground), true);
    assert.strictEqual(isBehindGround([0, 0, 200], [100, 0, 0], ground), false);
    assert.strictEqual(isBehindGround([0, 0, 20], [30, 0, 0], ground), false);
  });

  test('a mark the ground hides shows faded and dashed, one in sight solid', () => {
    const { context, strokes } = createRecorder();

    withPage(() => paintSelection(context, { selected: [mark(false), mark(true)] }, ([x, y]) => [x, y]));

    assert.deepStrictEqual(strokes.slice(0, 2).map((stroke) => [stroke.alpha, stroke.dash.length]), [[1, 0], [1, 0]]);
    assert.ok(strokes.slice(2).every((stroke) => Math.abs(stroke.alpha - 0.3) < 1e-9 && stroke.dash.length > 0));
  });

  test(`past ${MAX_MARKS} marks the rest get dots, and the live region says how many are marked`, () => {
    const selected = Array.from({ length: MAX_MARKS + 3 }, (_, at) => at);
    const { marked, dotted } = splitMarked(selected);

    assert.strictEqual(marked.length, MAX_MARKS);
    assert.deepStrictEqual(dotted, [0, 1, 2]);
    assert.strictEqual(describeMarked(selected.length), `${MAX_MARKS} of ${MAX_MARKS + 3} marked`);
    assert.strictEqual(describeMarked(MAX_MARKS), undefined);

    const { context, getFills } = createRecorder();

    withPage(() => paintSelection(context, { selected: [], dots: [[0, 0, 0]] }, ([x, y]) => [x, y]));
    assert.ok(getFills() > 0);
  });
});
