import * as assert from 'assert';
import {
  ARROW_PIXELS,
  buildGizmoArrows,
  getArrowLabel,
  getArrowMove,
  getAxisParameter,
  getWorldPerPixel,
  pickGizmoArrow,
  type GizmoProjection,
} from '../../webview/map/objectGizmo';
import type { ObjectView } from '../../webview/map/protocol';
import { buildMoveBatch, buildRaiseBatch } from '../../webview/map/selectionEdits';
import type { WorldPoint } from '../../webview/map/selectionShapes';

const object = (index: number, x: number, y: number, z = 0): ObjectView => ({ index, x, y, z, angle: 0.5, flags: 0, template: 'GondorFighter', properties: [] });

const topDown: GizmoProjection = ([x, y]) => [x * 2, -y * 2];

const EYE: WorldPoint = [0, -300, 400];
const perspective: GizmoProjection = ([x, y, z]) => {
  const [dx, dy, dz] = [x - EYE[0], y - EYE[1], z - EYE[2]];
  const depth = (dy - dz) * Math.SQRT1_2;
  const up = (dy + dz) * Math.SQRT1_2;

  return depth > 1 ? [960 + (800 * dx) / depth, 540 - (800 * up) / depth] : undefined;
};

const screenLength = (from: WorldPoint, to: WorldPoint, project: GizmoProjection) => {
  const a = project(from)!;
  const b = project(to)!;

  return Math.hypot(b[0] - a[0], b[1] - a[1]);
};

suite('Map object gizmo', () => {
  test('a pointer ray finds where along an axis it passes nearest, and none when it runs along the axis', () => {
    const origin: WorldPoint = [100, 200, 10];
    const ray = { origin: [100, 100, 210] as WorldPoint, direction: [30, 100, -200] as WorldPoint };

    assert.ok(Math.abs(getAxisParameter(ray, origin, 'x')! - 30) < 1e-9);
    assert.ok(Math.abs(getAxisParameter({ origin: [0, 200, 50], direction: [1, 0, 0] }, origin, 'height')! - 40) < 1e-9);
    assert.ok(Math.abs(getAxisParameter({ origin: [125, 260, 300], direction: [0, 0, -1] }, origin, 'y')! - 60) < 1e-9);
    assert.strictEqual(getAxisParameter({ origin: [100, 200, 500], direction: [0, 0, -3] }, origin, 'height'), undefined);
  });

  test('a drag along x or y moves along that axis alone, snapped so the anchor lands on the grid', () => {
    assert.deepStrictEqual(getArrowMove('x', 23, [4, 7]), { delta: [23, 0], rise: 0 });
    assert.deepStrictEqual(getArrowMove('y', -12.5, [4, 7]), { delta: [0, -12.5], rise: 0 });
    assert.deepStrictEqual(getArrowMove('x', 23, [4, 7], 10), { delta: [26, 0], rise: 0 });
    assert.deepStrictEqual(getArrowMove('y', 23, [4, 7], 10), { delta: [0, 23], rise: 0 });
  });

  test('a drag along the height raises by what it travelled, in whole grid steps when snapping', () => {
    assert.deepStrictEqual(getArrowMove('height', 17.25, [4, 7]), { delta: [0, 0], rise: 17.25 });
    assert.deepStrictEqual(getArrowMove('height', 17.25, [4, 7], 10), { delta: [0, 0], rise: 20 });
    assert.deepStrictEqual(getArrowMove('height', -4, [4, 7], 10), { delta: [0, 0], rise: -0 });
  });

  test('the arrows keep their size on screen at any distance', () => {
    for (const anchor of [
      [0, 0, 0],
      [200, 900, 0],
      [-150, 2400, 30],
    ] as WorldPoint[]) {
      const worldPerPixel = getWorldPerPixel(anchor, perspective, EYE)!;
      const arrows = buildGizmoArrows(anchor, worldPerPixel, perspective);
      const x = arrows.find((arrow) => arrow.axis === 'x')!;

      assert.ok(Math.abs(screenLength(anchor, x.to, perspective) - ARROW_PIXELS) < 2, `x arrow at ${anchor.join(', ')}`);
    }
    assert.deepStrictEqual(
      buildGizmoArrows([0, 0, 0], getWorldPerPixel([0, 0, 0], perspective, EYE)!, perspective).map((arrow) => arrow.axis),
      ['x', 'y', 'height'],
    );
    assert.deepStrictEqual(
      buildGizmoArrows([-150, 2400, 30], getWorldPerPixel([-150, 2400, 30], perspective, EYE)!, perspective).map((arrow) => arrow.axis),
      ['x', 'height'],
    );
    assert.strictEqual(getWorldPerPixel([0, 0, 0], topDown), 0.5);
  });

  test('an arrow pointing at the eye is left out, as the height is on the 2D map', () => {
    const arrows = buildGizmoArrows([10, 20, 0], 0.5, topDown);

    assert.deepStrictEqual(
      arrows.map((arrow) => arrow.axis),
      ['x', 'y'],
    );
    assert.deepStrictEqual(arrows[0].to, [10 + ARROW_PIXELS * 0.5, 20, 0]);
    assert.ok(arrows[0].from[0] > 10, 'the arrow starts clear of the middle, which a press still takes as the object');
  });

  test('seen looking north, the height arrow steps aside from the y arrow it would cover, and a press takes each', () => {
    const anchor: WorldPoint = [0, 0, 0];
    const worldPerPixel = getWorldPerPixel(anchor, perspective, EYE)!;
    const arrows = buildGizmoArrows(anchor, worldPerPixel, perspective);
    const y = arrows.find((arrow) => arrow.axis === 'y')!;
    const height = arrows.find((arrow) => arrow.axis === 'height')!;
    const middle = (arrow: typeof y): [number, number] => {
      const from = perspective(arrow.from)!;
      const to = perspective(arrow.to)!;

      return [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    };

    assert.ok(height.from[0] < 0 && height.from[1] === 0, 'the height arrow stands west of the anchor, away from the x arrow');
    assert.ok(Math.abs(middle(height)[0] - middle(y)[0]) > 16, 'the two lie apart on screen');
    assert.strictEqual(pickGizmoArrow(middle(y), arrows, perspective), 'y');
    assert.strictEqual(pickGizmoArrow(middle(height), arrows, perspective), 'height');

    const side = buildGizmoArrows(anchor, 0.5, ([x, y, z]) => [x * 2 + y * 0.8, -(z * 2 + y * 0.6)]);

    assert.deepStrictEqual(side.find((arrow) => arrow.axis === 'height')!.from.slice(0, 2), [0, 0]);
  });

  test('a press takes the arrow it lands on, the nearer of two, and none off them', () => {
    const arrows = buildGizmoArrows([0, 0, 0], 0.5, topDown);

    assert.strictEqual(pickGizmoArrow([60, 3], arrows, topDown), 'x');
    assert.strictEqual(pickGizmoArrow([-2, -70], arrows, topDown), 'y');
    assert.strictEqual(pickGizmoArrow([60, -60], arrows, topDown), undefined);
    assert.strictEqual(pickGizmoArrow([-60, 0], arrows, topDown), undefined, 'nothing on the far side of the middle');
  });

  test('an arrow drag of a selection is one edit setting only the coordinate it moved', () => {
    const objects = [object(0, 15, 1537.0588), object(1, 55.123, 42.004, 3), object(2, 0, 0)];
    const along = buildMoveBatch(objects, [0, 1], getArrowMove('x', 12, [15, 1537.0588]).delta, { followGround: true });

    assert.strictEqual(along.label, 'Move 2 objects');
    assert.deepStrictEqual(along.edits, [
      { kind: 'object', index: 0, x: 27 },
      { kind: 'object', index: 1, x: 67.12 },
    ]);

    const raised = buildRaiseBatch(objects, [0, 1], getArrowMove('height', 6, [15, 40]).rise);

    assert.strictEqual(raised.label, 'Raise 2 objects');
    assert.deepStrictEqual(raised.edits, [
      { kind: 'object', index: 0, z: 6 },
      { kind: 'object', index: 1, z: 9 },
    ]);
  });

  test('the height arrow is labelled Z, the axis the map stores its offset on', () => {
    assert.deepStrictEqual(
      (['x', 'y', 'height'] as const).map(getArrowLabel),
      ['X', 'Y', 'Z'],
    );
  });
});
