import * as assert from 'assert';
import { getClickSelection, isPastClickSlop, restoreDrag } from '../../webview/map/mapDrag';
import type { MapDrag } from '../../webview/map/state';
import type { MapView, ObjectView } from '../../webview/map/protocol';

const object = (index: number, x: number, y: number): ObjectView => ({
  index,
  x,
  y,
  z: 0,
  angle: 0,
  flags: 0,
  template: 'GondorFarm',
  properties: [],
});

const buildView = (): MapView => ({
  compression: 'none',
  worldInfo: [],
  timeOfDay: undefined,
  lights: undefined,
  teams: [],
  scripts: [],
  cameras: [],
  triggerAreas: [
    {
      name: 'Camp',
      id: 0,
      points: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
    },
  ],
  waypointLinks: [],
  sides: [],
  objects: [object(0, 1, 2), object(1, 3, 4)],
  scriptReferences: [],
  water: [],
  rivers: [],
  waves: [],
  allLights: undefined,
  environment: undefined,
  chunks: [],
  problems: [],
});

suite('Map drags', () => {
  test('a cancelled vertex drag puts the point back', () => {
    const view = buildView();

    view.triggerAreas[0].points[1] = [55, 66];
    restoreDrag({ kind: 'vertex', area: 0, vertex: 1, origin: [10, 0], moved: true }, view);

    assert.deepStrictEqual(view.triggerAreas[0].points, [
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
  });

  test('a cancelled object drag puts every moved object back, its height too', () => {
    const view = buildView();

    view.objects[0].x = 40;
    view.objects[1].y = 50;
    view.objects[1].z = 30;
    restoreDrag(
      {
        kind: 'objects',
        indexes: [0, 1],
        from: [0, 0],
        pressedAt: [0, 0],
        origins: [[1, 2], [3, 4]],
        zOrigins: [0, 5],
        axis: 'height',
        shownAxis: 'height',
        rise: 25,
        clicked: 'object:0',
        combine: 'replace',
        moved: true,
      },
      view,
    );

    assert.deepStrictEqual(
      view.objects.map(({ x, y, z }) => [x, y, z]),
      [
        [1, 2, 0],
        [3, 4, 5],
      ],
    );
  });

  test('a press that jitters a pixel or two is still a click', () => {
    assert.strictEqual(isPastClickSlop([100, 100], [101, 99]), false);
    assert.strictEqual(isPastClickSlop([100, 100], [110, 100]), true);
  });

  test('a plain click on one of several selected objects picks it alone', () => {
    const press = (combine: 'replace' | 'add'): Extract<MapDrag, { kind: 'objects' }> => ({
      kind: 'objects',
      indexes: [0, 1],
      from: [0, 0],
      pressedAt: [0, 0],
      origins: [[1, 2], [3, 4]],
      zOrigins: [0, 0],
      axis: 'free',
      shownAxis: 'free',
      rise: 0,
      clicked: 'object:1',
      combine,
      moved: false,
    });

    assert.deepStrictEqual([...(getClickSelection(press('replace'), new Set(['object:0', 'object:1'])) ?? [])], ['object:1']);
    assert.strictEqual(getClickSelection(press('add'), new Set(['object:0', 'object:1'])), undefined);
    assert.strictEqual(getClickSelection(press('replace'), new Set(['object:1'])), undefined);
    assert.strictEqual(getClickSelection({ ...press('replace'), isArrow: true }, new Set(['object:0', 'object:1'])), undefined, 'a click on a move arrow keeps the whole selection');
  });
});
