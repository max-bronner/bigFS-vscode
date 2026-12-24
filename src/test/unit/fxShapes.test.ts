import * as assert from 'assert';
import type { Volume } from '../../formats/particles/particleDef';
import { listShapeLayers } from '../../webview/fxEditor/listShapeLayers';
import { dragHandle, listShapeHandles, listVelocityHandles, spreadPoints } from '../../webview/shared/volumeHandles';

const range = (low: number, high: number) => ({ low, high });
const cylinder: Volume = { type: 'cylinder', radius: 5, radiusRate: 0, length: 10, offset: [1, 2, 3], hollow: false };

const find = <T extends { id: string }>(handles: T[], id: string): T => handles.find((each) => each.id === id)!;

suite('FX editor emitter shapes', () => {
  const planned = [
    { name: 'Smoke', origin: [0, 0, 0] as [number, number, number] },
    { name: 'Sparks', origin: [10, 0, 0] as [number, number, number] },
  ];

  test('kept shapes stay when no system lives, the selected one last', () => {
    const layers = listShapeLayers(planned, [], true, 'smoke');

    assert.deepStrictEqual(
      layers.map((layer) => [layer.name, layer.isSelected]),
      [
        ['Sparks', false],
        ['Smoke', true],
      ],
    );
  });

  test('without keeping only the selected shape is drawn', () => {
    assert.deepStrictEqual(listShapeLayers(planned, planned, false, 'sparks').map((layer) => layer.name), ['Sparks']);
    assert.deepStrictEqual(listShapeLayers(planned, planned, false, undefined), []);
  });

  test('a system only the running effect has shows beside the planned ones, and a planned one is not doubled', () => {
    const live = [
      { name: 'smoke', origin: [50, 0, 0] as [number, number, number] },
      { name: 'Splash', origin: [4, 4, 0] as [number, number, number] },
    ];

    assert.deepStrictEqual(
      listShapeLayers(planned, live, true, undefined).map((layer) => layer.name),
      ['Smoke', 'Sparks', 'Splash'],
    );
  });
});

suite('FX editor emitter handles', () => {
  test('a cylinder has its radius, both ends of its length and its offset, about the offset', () => {
    const handles = listShapeHandles(cylinder);

    assert.deepStrictEqual(find(handles, 'radiusX').at, [6, 2, 3]);
    assert.deepStrictEqual(find(handles, 'top').at, [1, 2, 8]);
    assert.deepStrictEqual(find(handles, 'bottom').at, [1, 2, -2]);
    assert.deepStrictEqual(find(handles, 'offset').at, [1, 2, 3]);
    assert.deepStrictEqual(listShapeHandles({ type: 'point' }), []);
  });

  test('a length end moves the length twice as far, a size stops at 0', () => {
    const top = find(listShapeHandles(cylinder), 'top');

    assert.deepStrictEqual(dragHandle(top, 2), [14]);
    assert.deepStrictEqual(dragHandle(top, -20), [0]);
  });

  test('a half size moves its own axis of the coord, a line end the whole point', () => {
    const box = listShapeHandles({ type: 'box', halfSize: [1, 2, 3], hollow: false });
    const line = listShapeHandles({ type: 'line', start: [0, 0, 0], end: [4, 0, 0] });

    assert.deepStrictEqual(dragHandle(find(box, 'halfY'), 1.5), [1, 3.5, 3]);
    assert.deepStrictEqual(dragHandle(find(line, 'end'), [1, -2, 0.125]), [5, -2, 0.13]);
  });

  test('a speed arrow spans ten frames of travel, its low end never passing its high one', () => {
    const handles = listVelocityHandles({ volume: cylinder, velocity: { type: 'ortho', x: range(1, 2), y: range(0, 0), z: range(0, 0) } });
    const low = find(handles, 'x0');

    assert.deepStrictEqual(low.at, [11, 2, 3]);
    assert.deepStrictEqual(dragHandle(low, 5), [1.5, 2]);
    assert.deepStrictEqual(dragHandle(low, 50), [2, 2]);
    assert.deepStrictEqual(dragHandle(find(handles, 'x1'), -50), [1, 1]);
  });

  test('outward speeds push out of the volume, the second one only where it has a way to', () => {
    const velocity = { type: 'outward' as const, speed: range(1, 1), otherSpeed: range(1, 1) };
    const names = (volume: Volume) => listVelocityHandles({ volume, velocity }).map((each) => each.names[0]);

    assert.ok(names(cylinder).includes('OtherSpeed'));
    assert.ok(!names({ type: 'sphere', radius: 1, hollow: false }).includes('OtherSpeed'));
  });

  test('handles that would cover one another are moved apart', () => {
    const [first, second] = spreadPoints(
      [
        { at: [10, 10], way: [1, 0] },
        { at: [10, 10], way: [1, 0] },
      ],
      12,
    );

    assert.deepStrictEqual(first, [10, 10]);
    assert.deepStrictEqual(second, [22, 10]);
  });
});
