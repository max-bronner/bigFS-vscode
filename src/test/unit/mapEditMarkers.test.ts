import * as assert from 'assert';
import {
  ARROW_SPACING,
  DRAPE_LIFT,
  STRIP_VERTEX_FLOATS,
  buildStripMesh,
  drapePolyline,
  listArrowPlaces,
  subdividePolyline,
} from '../../game/terrain/drapedLines';
import { pickEdges } from '../../game/terrain/edgePick';
import { getGroundHeight, getSurfaceHeight, type TerrainSource } from '../../game/terrain/terrainChunk';
import { toRgb } from '../../webview/map/editPaint';
import { createOverlayPixels, fillPolygon, getOverlayGrid, getOverlayTransform } from '../../game/terrain/groundOverlay';
import { applyMapEdit } from '../../formats/map/mapEdit';
import type { MapEdit } from '../../formats/map/mapEdit';
import { parseMap, type MapFile } from '../../formats/map/mapFile';
import {
  TOO_FEW_POINTS,
  buildAreaAdd,
  buildAreaChange,
  findHandle,
  formatOutsideNotice,
  getAreaCentre,
  getHandledArea,
  insertAreaPoint,
  listMidpoints,
  moveArea,
  moveAreaPoint,
  removeAreaPoint,
  type AreaPoint,
  type MapExtent,
} from '../../webview/map/areaEdits';
import { LAYER_SETTINGS, describeForcedLayers, getShownLayers, isLayerForced, seedMarkersLayer } from '../../webview/map/layerSettings';
import { toAreaId } from '../../webview/map/mapSelection';
import type { MapView, ObjectView, TriggerAreaView } from '../../webview/map/protocol';
import type { MapLayers } from '../../webview/map/state';
import { pickArea, pickWaypoint, type ToolViewport } from '../../webview/map/toolViewport';
import {
  buildAddWaypoint,
  buildLinkToggle,
  getStartColour,
  getStartName,
  getStartPlayer,
  listDrawnLinks,
  pickWaypointName,
} from '../../webview/map/waypointEdits';
import type { LabelledEdits } from '../../webview/map/selectionEdits';
import { buildScriptedMap } from './mapScriptSynth';

const buildMap = (): MapFile => parseMap(buildScriptedMap({ waypoints: ['Gate', 'Ford', 'Hill'], areas: ['Camp'], slots: [] }));

const toObjects = (map: MapFile): ObjectView[] =>
  map.objects.map((object) => ({
    index: object.index,
    x: object.x,
    y: object.y,
    z: object.z,
    angle: object.angle,
    flags: object.flags,
    template: object.template,
    properties: object.properties.entries.map(({ key, value }) => ({ key, value })),
  }));

const toAreas = (map: MapFile): TriggerAreaView[] => map.triggerAreas.map(({ name, id, points }) => ({ name, id, points }));

const toView = (map: MapFile): MapView => ({ objects: toObjects(map), triggerAreas: toAreas(map), teams: [], sides: [] }) as unknown as MapView;

const WAYPOINT_NAME_TAKEN = 'This name is taken by another waypoint.';
const AREA_NAME_TAKEN = 'This name is taken by another area.';

const asBatch = (batch: LabelledEdits | { refusal: string }): MapEdit => {
  assert.ok(!('refusal' in batch), 'refused');
  return { kind: 'batch', label: batch.label, edits: batch.edits };
};

const nameOf = (map: MapFile, index: number) => map.objects[index].properties.entries.find((entry) => entry.key === 'waypointName')?.value.value;

const ALL_SHOWN: MapLayers = { objects: true, markers: true, waypoints: true, links: true, starts: true, areas: true, boundary: true, playground: true, waterBorders: true };

const flatViewport = (view: '2d' | '3d' = '2d'): ToolViewport => ({
  view,
  element: {} as HTMLElement,
  extent: [0, 0, 1000, 1000],
  toClient: (x, y) => [x, y],
  toWorld: (x, y) => [x, y],
  getMarker: () => undefined,
  redraw: () => undefined,
  invalidate: () => undefined,
});

const EXTENT: MapExtent = [0, 0, 1000, 1000];

suite('Map edit markers in 3D', () => {
  suite('draped lines', () => {
    test('an edge is cut into steps of at most ten units, keeping its corners, and a closed one ends on its first point', () => {
      const line = subdividePolyline([[0, 0], [25, 0]], false);

      assert.deepStrictEqual(line.map(([x, y]) => [Math.round(x * 1000) / 1000, y]), [[0, 0], [8.333, 0], [16.667, 0], [25, 0]]);

      const square = subdividePolyline([[0, 0], [10, 0], [10, 10], [0, 10]], true);

      assert.strictEqual(square.length, 5);
      assert.deepStrictEqual(square[4], [0, 0]);
    });

    test('a draped point sits on the ground under it, lifted half a unit', () => {
      const draped = drapePolyline([[0, 0], [20, 0]], (x) => x * 2, false);

      assert.deepStrictEqual(draped.map((point) => point[2]), [0 + DRAPE_LIFT, 20 + DRAPE_LIFT, 40 + DRAPE_LIFT]);
    });

    test('a hostile outline is capped in points rather than cut every ten units', () => {
      const line = subdividePolyline([[0, 0], [1e9, 0]], false);

      assert.ok(line.length <= 20001, `${line.length} points`);
    });

    test('a link carries an arrowhead every 80 units and one at its target', () => {
      const places = listArrowPlaces([0, 0], [200, 0]);

      assert.deepStrictEqual(
        places.map((place) => place.tip[0]),
        [ARROW_SPACING, ARROW_SPACING * 2, 200],
      );
      assert.ok(places.every((place) => place.direction[0] === 1));
      assert.deepStrictEqual(listArrowPlaces([0, 0], [0, 0]), []);
    });

    test('a strip mesh has two vertices a point and two triangles a step, a closed line mitred at its first point', () => {
      const mesh = buildStripMesh([
        { points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 0, 0]], colour: [1, 0, 0, 1], width: 2 },
      ]);

      assert.strictEqual(mesh.vertices.length, 4 * 2 * STRIP_VERTEX_FLOATS);
      assert.strictEqual(mesh.indices.length, 3 * 6);
      assert.deepStrictEqual(Array.from(mesh.vertices.slice(0, 3)), [10, 10, 0]);
    });
  });

  suite('ground overlay', () => {
    test('a polygon fills the cells whose centres lie inside it and no other', () => {
      const grid = getOverlayGrid(11, 11, 0, 10);
      const pixels = createOverlayPixels(grid);

      fillPolygon(pixels, grid, [[0, 0], [30, 0], [30, 20], [0, 20]], [200, 100, 50, 255]);

      const filled = (column: number, row: number) => pixels[(row * grid.columns + column) * 4 + 3];

      assert.strictEqual(filled(0, 0), 255);
      assert.strictEqual(filled(2, 1), 255);
      assert.strictEqual(filled(3, 0), 0);
      assert.strictEqual(filled(0, 2), 0);
      assert.deepStrictEqual(getOverlayTransform(grid), [0.01, 0.01, 0, 0]);
    });

    test('a selected fill is stronger in a band inside its edge, easing to its own alpha three cells in', () => {
      const grid = getOverlayGrid(21, 21, 0, 10);
      const pixels = createOverlayPixels(grid);

      fillPolygon(pixels, grid, [[0, 0], [200, 0], [200, 200], [0, 200]], [200, 100, 50, 100], { cells: 3, alpha: 200 });

      const alpha = (column: number) => pixels[(10 * grid.columns + column) * 4 + 3];

      assert.strictEqual(alpha(0), 200);
      assert.ok(alpha(1) < 200 && alpha(1) > alpha(2) && alpha(2) > 100, `${alpha(1)} ${alpha(2)}`);
      assert.strictEqual(alpha(4), 100);
      assert.strictEqual(alpha(10), 100);
      assert.strictEqual(alpha(19), 200);
    });
  });

  suite('lines on the drawn ground', () => {
    const source: TerrainSource = { width: 2, height: 2, border: 0, samples: [0, 0, 0, 10], verticalScale: 1 };

    test("a point's height is the drawn triangle's, not the bilinear blend, which a fold would hide a line under", () => {
      assert.strictEqual(getSurfaceHeight(source, 5, 5), 0);
      assert.strictEqual(getGroundHeight(source, 5, 5), 2.5);
      assert.strictEqual(getSurfaceHeight(source, 7.5, 7.5), 5);
      assert.strictEqual(getSurfaceHeight(source, 10, 10), 10);
      assert.strictEqual(getSurfaceHeight({ ...source, samples: [10, 0, 5, 10] }, 5, 5), 10);
    });

    test('a theme colour is read in any CSS form a theme gives, white when unreadable', () => {
      assert.deepStrictEqual(toRgb('#ff0000'), [1, 0, 0]);
      assert.deepStrictEqual(toRgb('#0f0'), [0, 1, 0]);
      assert.deepStrictEqual(toRgb('#0000ff80'), [0, 0, 1]);
      assert.deepStrictEqual(toRgb('rgba(255, 0, 255, 0.5)'), [1, 0, 1]);
      assert.deepStrictEqual(toRgb('var(--x)'), [1, 1, 1]);
    });
  });

  suite('picking areas by their edge', () => {
    const areas: TriggerAreaView[] = [{ name: 'Whole map', id: 0, points: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]] }];
    const source = { objects: [], triggerAreas: areas, layers: ALL_SHOWN };

    test('a click within 6 pixels of an edge picks the area', () => {
      assert.strictEqual(pickArea(flatViewport(), source, 500, 5), 0);
      assert.strictEqual(pickArea(flatViewport('3d'), source, 994.5, 500), 0);
    });

    test('a click inside, or 7 pixels off the edge, picks nothing, so a whole-map area does not swallow clicks', () => {
      assert.strictEqual(pickArea(flatViewport(), source, 500, 500), undefined);
      assert.strictEqual(pickArea(flatViewport(), source, 500, 7), undefined);
      assert.deepStrictEqual(pickEdges([0, 0], [{ id: 1, points: [undefined, [5, 5]] }], 6), []);
    });

    test('hidden areas are not picked', () => {
      assert.strictEqual(pickArea(flatViewport(), { ...source, layers: { ...ALL_SHOWN, areas: false } }, 500, 0), undefined);
    });
  });

  suite('the Waypoints tool', () => {
    test('a click adds a waypoint with the next id and a free name as one undo step', () => {
      const map = buildMap();
      const objects = toObjects(map);
      const name = pickWaypointName(objects, '', 4);
      const batch = buildAddWaypoint({ objects } as MapView, { x: 120.004, y: 80, name });
      const edited = applyMapEdit(map, asBatch(batch));

      assert.strictEqual((batch as LabelledEdits).label, 'Add waypoint');
      assert.strictEqual(edited.objects.length, 4);
      assert.strictEqual(nameOf(edited, 3), 'Waypoint 4');
      assert.strictEqual(edited.objects[3].x, 120);
      assert.strictEqual(edited.waypointLinks.length, 0);
    });

    test('a chain click adds the waypoint and a link from the one selected last in one batch', () => {
      const map = buildMap();
      const batch = buildAddWaypoint(toView(map), { x: 10, y: 10, name: 'Next', linkFrom: 2 });
      const edited = applyMapEdit(map, asBatch(batch));

      assert.strictEqual((batch as LabelledEdits).label, 'Add waypoint linked from Hill');
      assert.deepStrictEqual(edited.waypointLinks, [{ from: 3, to: 4 }]);
      assert.strictEqual(edited.problems.length, 0);
    });

    test('a drag from one waypoint onto another links them, and onto a linked one removes the link', () => {
      const map = buildMap();
      const link = buildLinkToggle(toObjects(map), map.waypointLinks, 0, 1)!;

      assert.strictEqual(link.label, 'Link Gate → Ford');

      const linked = applyMapEdit(map, asBatch(link));

      assert.deepStrictEqual(linked.waypointLinks, [{ from: 1, to: 2 }]);

      const unlink = buildLinkToggle(toObjects(linked), linked.waypointLinks, 0, 1)!;

      assert.strictEqual(unlink.label, 'Remove link Gate → Ford');
      assert.deepStrictEqual(applyMapEdit(linked, asBatch(unlink)).waypointLinks, []);
      assert.strictEqual(buildLinkToggle(toObjects(map), map.waypointLinks, 1, 1), undefined);
    });

    test('a link and its way back draw as one link both ways', () => {
      const objects = toObjects(buildMap());
      const drawn = listDrawnLinks(objects, [
        { from: 1, to: 2 },
        { from: 2, to: 1 },
        { from: 2, to: 3 },
      ]);

      assert.deepStrictEqual(
        drawn.map((link) => [link.from.index, link.to.index, link.isBothWays]),
        [
          [0, 1, true],
          [1, 2, false],
        ],
      );
    });

    test('a start position is named Player_<n>_Start, and a name another waypoint holds is refused', () => {
      const map = buildMap();
      const objects = toObjects(map);
      const start = buildAddWaypoint({ objects } as MapView, { x: 5, y: 5, name: getStartName(2) });

      assert.strictEqual((start as LabelledEdits).label, 'Add start position Player_2_Start');

      const edited = applyMapEdit(map, asBatch(start));

      assert.strictEqual(nameOf(edited, 3), 'Player_2_Start');
      assert.strictEqual(getStartPlayer('player_2_start'), 2);
      assert.deepStrictEqual(buildAddWaypoint(toView(edited), { x: 0, y: 0, name: 'PLAYER_2_START' }), { refusal: WAYPOINT_NAME_TAKEN });
      assert.deepStrictEqual(buildAddWaypoint({ objects } as MapView, { x: 0, y: 0, name: 'Gate' }), { refusal: WAYPOINT_NAME_TAKEN });
    });

    test('a second waypoint built from the same view, as a quick second click builds it, is refused by the map', () => {
      const map = buildMap();
      const view = toView(map);
      const first = buildAddWaypoint(view, { x: 10, y: 10, name: pickWaypointName(view.objects, '', 4) });
      const second = buildAddWaypoint(view, { x: 20, y: 20, name: pickWaypointName(view.objects, '', 4) });
      const edited = applyMapEdit(map, asBatch(first));

      assert.throws(() => applyMapEdit(edited, asBatch(second)), /waypoint has the id 4/);

      const sameId = asBatch(second) as Extract<MapEdit, { kind: 'batch' }>;
      const renamed = JSON.parse(JSON.stringify(sameId).replace('Waypoint 4', 'Elsewhere')) as MapEdit;
      const reId = JSON.parse(JSON.stringify(sameId).replace('"value":4', '"value":99').replace('Waypoint 4', 'WAYPOINT 4')) as MapEdit;

      assert.throws(() => applyMapEdit(edited, renamed), /waypoint has the id 4/);
      assert.throws(() => applyMapEdit(edited, reId), new RegExp(WAYPOINT_NAME_TAKEN));
    });

    test("a start position takes its player's colour, or one of ours when the map gives none", () => {
      const sides = [[{ key: 'playerName', value: { value: 'Player_3' } }, { key: 'playerColor', value: { value: 0xff00ff00 } }]];

      assert.deepStrictEqual(getStartColour(sides, 3), [0, 1, 0]);
      assert.strictEqual(getStartColour(sides, 1).length, 3);
    });

    test('a waypoint is picked by its pole, and a start position by its disc', () => {
      const objects = toObjects(applyMapEdit(buildMap(), asBatch(buildAddWaypoint(toView(buildMap()), { x: 300, y: 300, name: 'Player_1_Start' }))));

      objects.slice(0, 3).forEach((object, at) => Object.assign(object, { x: 100 * at, y: 100 }));
      const viewport: ToolViewport = {
        ...flatViewport(),
        getMarker: (index) => ({ at: [objects[index].x, objects[index].y], top: [objects[index].x, objects[index].y - 30] }),
      };
      const source = { objects, triggerAreas: [], layers: ALL_SHOWN };

      assert.strictEqual(pickWaypoint(viewport, source, objects[1].x + 3, objects[1].y - 20), 1);
      assert.strictEqual(pickWaypoint(viewport, source, 320, 300), 3);
      assert.strictEqual(pickWaypoint(viewport, { ...source, layers: { ...ALL_SHOWN, starts: false } }, 320, 300), undefined);
    });
  });

  suite('the Areas tool', () => {
    const square: AreaPoint[] = [[100, 100], [200, 100], [200, 200], [100, 200]];

    test('a dragged point moves alone and is sent as the area\'s points, one undo step', () => {
      const map = buildMap();
      const batch = buildAreaChange(toAreas(map), 0, moveAreaPoint(map.triggerAreas[0].points, 1, [120.254, 5]), 'movePoint', EXTENT);
      const edited = applyMapEdit(map, asBatch(batch));

      assert.strictEqual((batch as LabelledEdits).label, 'Move point of Camp');
      assert.deepStrictEqual(edited.triggerAreas[0].points, [[0, 0], [120.25, 5], [50, 80]]);
    });

    test('a click on an edge\'s middle inserts a point there', () => {
      const midpoints = listMidpoints(square);
      const points = insertAreaPoint(square, 1, midpoints[1]);

      assert.deepStrictEqual(midpoints[3], [100, 150]);
      assert.deepStrictEqual(points, [[100, 100], [200, 100], [200, 150], [200, 200], [100, 200]]);
      assert.strictEqual(buildAreaChange([{ name: 'A', id: 0, points: square }], 0, points, 'addPoint', EXTENT).hasOwnProperty('refusal'), false);
    });

    test('Delete removes a point, and is refused below three points', () => {
      const map = buildMap();

      assert.deepStrictEqual(removeAreaPoint(square, 0), [[200, 100], [200, 200], [100, 200]]);
      assert.strictEqual(removeAreaPoint(map.triggerAreas[0].points, 0), undefined);
      assert.deepStrictEqual(buildAreaChange(toAreas(map), 0, removeAreaPoint(map.triggerAreas[0].points, 0), 'removePoint', EXTENT), {
        refusal: TOO_FEW_POINTS,
      });
      assert.strictEqual(TOO_FEW_POINTS, 'An area needs at least 3 points.');
    });

    test('the Move area handle moves every point by the drag, refused off the map', () => {
      const map = buildMap();
      const moved = moveArea(map.triggerAreas[0].points, [10, 20]);
      const batch = buildAreaChange(toAreas(map), 0, moved, 'move', EXTENT);

      assert.strictEqual((batch as LabelledEdits).label, 'Move area Camp');
      assert.deepStrictEqual(applyMapEdit(map, asBatch(batch)).triggerAreas[0].points, [[10, 20], [110, 20], [60, 100]]);
      assert.deepStrictEqual(buildAreaChange(toAreas(map), 0, moveArea(map.triggerAreas[0].points, [-50, 0]), 'move', EXTENT), {
        refusal: formatOutsideNotice(EXTENT),
      });
      assert.strictEqual(formatOutsideNotice([0, 0, 4150, 3530]), "Outside the map: points must lie within the map's 0–4150 × 0–3530.");
    });

    test('the handles are found by their pixels: a point first, then an edge\'s middle, then the centre', () => {
      const toClient = (x: number, y: number): [number, number] => [x, y];

      assert.deepStrictEqual(getAreaCentre(square), [150, 150]);
      assert.deepStrictEqual(findHandle(square, toClient, [104, 103]), { kind: 'vertex', at: 0 });
      assert.deepStrictEqual(findHandle(square, toClient, [150, 104]), { kind: 'midpoint', at: 0 });
      assert.deepStrictEqual(findHandle(square, toClient, [155, 152]), { kind: 'centre' });
      assert.strictEqual(findHandle(square, toClient, [130, 130]), undefined);
      assert.strictEqual(getHandledArea(new Set([toAreaId(0)]), 1, true), 0);
      assert.strictEqual(getHandledArea(new Set([toAreaId(0), toAreaId(1)]), 2, true), undefined);
    });

    test('a drawn area is added under a free name, refused when taken or short of points', () => {
      const map = buildMap();
      const batch = buildAreaAdd(toView(map), 'Area 2', square, EXTENT);

      assert.strictEqual((batch as LabelledEdits).label, 'Add area Area 2');
      assert.strictEqual(applyMapEdit(map, asBatch(batch)).triggerAreas[1].name, 'Area 2');
      assert.deepStrictEqual(buildAreaAdd(toView(map), 'camp', square, EXTENT), { refusal: AREA_NAME_TAKEN });
      assert.deepStrictEqual(buildAreaAdd(toView(map), 'B', square.slice(0, 2), EXTENT), { refusal: TOO_FEW_POINTS });
    });
  });

  suite('layers', () => {
    const chosen = Object.fromEntries(Object.keys(LAYER_SETTINGS).map((name) => [name, false])) as unknown as MapLayers;

    test('Object markers start as the Objects switch was kept, which drew them before they had a layer', () => {
      assert.deepStrictEqual(seedMarkersLayer({ layers: { objects: false, areas: true }, labels: {} }), {
        layers: { objects: false, areas: true, markers: false },
        labels: {},
      });
      assert.deepStrictEqual(seedMarkersLayer({ layers: { objects: false, markers: true } }), { layers: { objects: false, markers: true } });
      assert.strictEqual(seedMarkersLayer(undefined), undefined);
      assert.deepStrictEqual(seedMarkersLayer({ layers: 'broken' }), { layers: 'broken' });
    });

    test("a tool shows its layers while it is the tool, whatever the menu says, and only those", () => {
      const shown = getShownLayers(chosen, 'areas');

      assert.strictEqual(shown.areas, true);
      assert.strictEqual(shown.waypoints, false);
      assert.deepStrictEqual(
        Object.entries(getShownLayers(chosen, 'waypoints')).filter(([, isOn]) => isOn).map(([name]) => name),
        ['waypoints', 'links', 'starts'],
      );
      assert.strictEqual(getShownLayers(chosen, 'select').areas, false);
      assert.strictEqual(isLayerForced('areas', 'areas'), true);
      assert.strictEqual(isLayerForced('areas', 'select'), false);
    });

    test('the notice says which layers the tool shows, only when one was off', () => {
      assert.strictEqual(describeForcedLayers(chosen, 'areas', 'Areas'), 'Trigger areas shown while the Areas tool is active');
      assert.strictEqual(describeForcedLayers(ALL_SHOWN, 'areas', 'Areas'), undefined);
    });
  });
});
