import * as assert from 'assert';
import { checkMap, DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import { applyMapEdit, applyMapEditSplices, type MapEdit } from '../../formats/map/mapEdit';
import { createMapEditStep } from '../../formats/map/mapEditStep';
import { parseMap, writeMap, type MapFile } from '../../formats/map/mapFile';
import { countRoads, getRoadPointProperties, readCorner, withCorner, withEndCap } from '../../formats/map/mapRoads';
import { listRoadTypes } from '../../features/map/roadStyles';
import { buildRoads, pairRoadSegments } from '../../game/terrain/roadMesh';
import type { ObjectView } from '../../webview/map/protocol';
import {
  buildJointMove,
  buildRoadAdd,
  buildRoadCorner,
  buildRoadDelete,
  buildRoadEndCap,
  buildRoadTypeChange,
  findRoadEnd,
  listEndsAt,
  listRoadOf,
  listRoadSegments,
  type RoadLimits,
  type RoadSegmentPlacement,
} from '../../webview/map/roadEdits';
import { buildMap } from './mapSynth';

const LIMITS: RoadLimits = { maxSegments: 4000, maxTypes: 65 };

const toViews = (map: MapFile): ObjectView[] =>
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

const placement = (from: [number, number], to: [number, number], changes: Partial<RoadSegmentPlacement> = {}): RoadSegmentPlacement => ({
  template: 'Lane',
  from,
  to,
  corner: 'broad',
  endCaps: [false, false],
  ...changes,
});

const apply = (map: MapFile, batch: { edits: MapEdit[]; label: string } | { refusal: string } | undefined): MapFile => {
  assert.ok(batch && !('refusal' in batch), batch && 'refusal' in batch ? batch.refusal : 'a batch');
  return applyMapEdit(map, { kind: 'batch', edits: batch.edits, label: batch.label });
};

const layChain = (map: MapFile, points: [number, number][], changes: Partial<RoadSegmentPlacement> = {}): MapFile =>
  points.slice(1).reduce((current, point, at) => apply(current, buildRoadAdd(toViews(current), placement(points[at], point, changes), LIMITS)), map);

const expectedChunk = (map: MapFile, x: number, y: number, flags: number, template: string, uniqueNumber: number): number[] => {
  const index = (name: string) => [...map.names.entries()].find(([, each]) => each === name)![0];
  const out: number[] = [];
  const u16 = (value: number) => out.push(value & 255, value >>> 8);
  const u32 = (value: number) => out.push(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, value >>> 24);
  const f32 = (value: number) => out.push(...new Uint8Array(new Float32Array([value]).buffer));
  const text = (value: string) => {
    u16(value.length);
    out.push(...[...value].map((char) => char.charCodeAt(0)));
  };

  [x, y, 0, 0].forEach(f32);
  u32(flags);
  text(template);
  u16(12);
  for (const [key, type, value] of [
    ['objectInitialHealth', 1, 100],
    ['objectEnabled', 0, true],
    ['objectIndestructible', 0, false],
    ['objectUnsellable', 0, false],
    ['objectPowered', 0, true],
    ['objectRecruitableAI', 0, true],
    ['objectTargetable', 0, false],
    ['objectBasePriority', 1, 40],
    ['objectBasePhase', 1, 1],
    ['originalOwner', 3, '/team'],
    ['uniqueID', 3, `${template} ${uniqueNumber}`],
    ['objectLayer', 3, ''],
  ] as const) {
    u32((index(key) << 8) | type);
    if (type === 0) {
      out.push(value ? 1 : 0);
    } else if (type === 1) {
      u32(value as number);
    } else {
      text(value as string);
    }
  }

  const payload = out.splice(0);

  u32(index('Object'));
  u16(3);
  u32(payload.length);
  return [...out, ...payload];
};

suite('Map road editing', () => {
  test('a new segment writes its start then its end as a shipped road pair, byte for byte, the end numbered first', () => {
    const before = parseMap(buildMap());
    const after = applyMapEdit(before, { kind: 'roadAdd', template: 'Lane', from: [100, 200], to: [300, 200], corner: 'angled', endCaps: [true, false] });
    const [start, end] = after.objects.slice(2);

    assert.deepStrictEqual(after.problems, []);
    assert.deepStrictEqual([start.flags, end.flags], [0x2 | 0x8 | 0x80, 0x4 | 0x8]);
    assert.deepStrictEqual(pairRoadSegments(after.objects), [[2, 3]]);
    assert.deepStrictEqual(
      [...after.body.slice(start.chunk.header, end.chunk.end)],
      [...expectedChunk(after, 100, 200, 0x8a, 'Lane', 2), ...expectedChunk(after, 300, 200, 0x0c, 'Lane', 1)],
    );
    assert.deepStrictEqual(
      start.properties.entries.map((entry) => entry.key),
      getRoadPointProperties('Lane', 0).map((entry) => entry.key),
    );
  });

  test('corner and end cap bits: angled wins over tight as the game reads them, every other bit kept', () => {
    assert.strictEqual(withCorner(0x2 | 0x40 | 0x80, 'angled'), 0x2 | 0x8 | 0x80);
    assert.strictEqual(withCorner(0x4 | 0x8, 'broad'), 0x4);
    assert.strictEqual(withCorner(0x4, 'tight'), 0x44);
    assert.strictEqual(readCorner(0x2 | 0x8 | 0x40), 'angled');
    assert.strictEqual(withEndCap(0x4 | 0x40, true), 0xc4);
    assert.strictEqual(withEndCap(0xc4, false), 0x44);
  });

  test('a chain laid click by click joins by exact coordinates, which the road build mitres', () => {
    const map = layChain(parseMap(buildMap()), [[100.123456789, 100], [300.987654321, 120], [320, 400]], { corner: 'angled' });
    const segments = listRoadSegments(toViews(map));

    assert.strictEqual(segments.length, 2);
    assert.deepStrictEqual(segments[0].to, segments[1].from);
    assert.deepStrictEqual(listEndsAt(toViews(map), segments[0].to), [segments[0].end, segments[1].start]);

    const flat = { width: 50, height: 50, border: 0, samples: new Array<number>(2500).fill(0), verticalScale: 1 };
    const { stats } = buildRoads(flat, map.objects, () => ({ width: 20, widthInTexture: 0.9 }));

    assert.strictEqual(stats.mitred, 1);
  });

  test('a click near a road end snaps to its exact point, and a segment laid from there joins it', () => {
    const map = layChain(parseMap(buildMap()), [[100, 100], [200, 100]]);
    const segments = listRoadSegments(toViews(map));
    const toClient = (x: number, y: number): [number, number] => [x / 2, y / 2];
    const end = findRoadEnd(segments, toClient, [103, 52]);

    assert.deepStrictEqual(end, [200, 100]);
    assert.strictEqual(findRoadEnd(segments, toClient, [120, 52]), undefined);

    const joined = apply(map, buildRoadAdd(toViews(map), placement([250, 300], end!), LIMITS));

    assert.deepStrictEqual(listRoadOf(listRoadSegments(toViews(joined)), 0), [0, 1]);
  });

  test('dragging a joint moves every end there and no other point, as one step', () => {
    const map = layChain(parseMap(buildMap()), [[100, 100], [200, 100], [200, 300]]);
    const batch = buildJointMove(toViews(map), [200, 100], [250, 150]);

    assert.strictEqual(batch?.label, 'Move road joint');
    assert.strictEqual(batch.edits.length, 2);

    const moved = listRoadSegments(toViews(apply(map, batch)));

    assert.deepStrictEqual([moved[0].from, moved[0].to, moved[1].from, moved[1].to], [[100, 100], [250, 150], [250, 150], [200, 300]]);
    assert.strictEqual(buildJointMove(toViews(map), [5, 5], [6, 6]), undefined);
  });

  test('deleting a segment takes both its points; deleting a road takes every segment joined to it of its type', () => {
    let map = layChain(parseMap(buildMap()), [[100, 100], [200, 100], [300, 100]]);

    map = layChain(map, [[300, 100], [300, 300]], { template: 'Gravel' });

    const views = toViews(map);
    const segments = listRoadSegments(views);
    const one = apply(map, buildRoadDelete(views, segments, [1]));

    assert.strictEqual(one.objects.length, map.objects.length - 2);
    assert.deepStrictEqual(listRoadSegments(toViews(one)).map((segment) => [segment.template, segment.from, segment.to]), [
      ['Lane', [100, 100], [200, 100]],
      ['Gravel', [300, 100], [300, 300]],
    ]);

    const road = listRoadOf(segments, 0);

    assert.deepStrictEqual(road, [0, 1]);
    assert.strictEqual(buildRoadDelete(views, segments, road, true)?.label, 'Delete road');

    const left = listRoadSegments(toViews(apply(map, buildRoadDelete(views, segments, road, true))));

    assert.deepStrictEqual(left.map((segment) => segment.template), ['Gravel']);
    assert.deepStrictEqual(toViews(apply(map, buildRoadDelete(views, segments, road, true))).slice(0, 2).map((object) => object.template), ['GondorFarm', '*Waypoints/Waypoint']);
  });

  test("a segment's type, corner and end cap change on its points only, each a flags or name splice", () => {
    const map = layChain(parseMap(buildMap()), [[100, 100], [200, 100], [300, 150]]);
    const views = toViews(map);
    const segments = listRoadSegments(views);
    const typed = apply(map, buildRoadTypeChange(views, segments, [1], 'Gravel', LIMITS));

    assert.deepStrictEqual(typed.objects.slice(2).map((object) => object.template), ['Lane', 'Lane', 'Gravel', 'Gravel']);

    const cornered = apply(map, buildRoadCorner(views, segments, [0], 'tight'));

    assert.deepStrictEqual(cornered.objects.slice(2).map((object) => object.flags), [0x42, 0x44, 0x2, 0x4]);
    assert.strictEqual(cornered.body.length, map.body.length);
    assert.deepStrictEqual(
      [...cornered.body].flatMap((byte, at) => (byte === map.body[at] ? [] : [at])),
      [cornered.objects[2].chunk.start + 16, cornered.objects[3].chunk.start + 16],
    );

    const capped = apply(map, buildRoadEndCap(views, segments[1], 1, true));

    assert.strictEqual(capped.objects[5].flags, 0x84);
    assert.strictEqual(buildRoadEndCap(toViews(capped), listRoadSegments(toViews(capped))[1], 1, true), undefined);
  });

  test('a segment past MaxRoadSegments or a type past MaxRoadTypes is refused with a message', () => {
    const map = layChain(parseMap(buildMap()), [[100, 100], [200, 100], [300, 100]]);
    const views = toViews(map);
    const full = buildRoadAdd(views, placement([300, 100], [400, 100]), { maxSegments: 2, maxTypes: 65 });

    assert.ok('refusal' in full && /2 road segments.*MaxRoadSegments/.test(full.refusal));
    assert.ok(!('refusal' in buildRoadAdd(views, placement([300, 100], [400, 100]), { maxSegments: 3, maxTypes: 65 })));

    const types = buildRoadAdd(views, placement([300, 100], [400, 100], { template: 'Gravel' }), { maxSegments: 10, maxTypes: 1 });

    assert.ok('refusal' in types && /MaxRoadTypes/.test(types.refusal));
    assert.ok(!('refusal' in buildRoadAdd(views, placement([300, 100], [400, 100], { template: 'lane' }), { maxSegments: 10, maxTypes: 1 })));

    const retype = buildRoadTypeChange(views, listRoadSegments(views), [0, 1], 'Gravel', { maxSegments: 10, maxTypes: 1 });

    assert.ok(retype && !('refusal' in retype), 'retyping every segment keeps one type');
    assert.ok('refusal' in buildRoadAdd(views, placement([300, 100], [300, 100]), LIMITS));
  });

  test('each road action is one undo step that gives back the bytes before it', () => {
    const before = parseMap(buildMap());
    const { map: after, splices } = applyMapEditSplices(before, { kind: 'roadAdd', template: 'Lane', from: [1, 2], to: [3, 4] });
    const step = createMapEditStep(before, after, splices);

    assert.deepStrictEqual([...step.undo(after).body], [...before.body]);
    assert.deepStrictEqual([...step.redo(before).body], [...after.body]);
    assert.deepStrictEqual([...writeMap(before)], [...buildMap()]);
  });

  test('the map check counts edited road segments and road types against GameData', () => {
    const map = layChain(parseMap(buildMap()), [[100, 100], [200, 100], [300, 100]]);
    const input = {
      objects: map.objects.map((object) => ({ x: object.x, y: object.y, flags: object.flags, template: object.template, properties: object.properties.entries })),
      heights: undefined,
      water: [],
      triggerAreas: [],
      waypointLinks: [],
      sides: [],
      scriptListCount: 0,
      textureTileCount: 0,
      missingTextures: [],
    };

    assert.deepStrictEqual([countRoads(map.objects).segments, countRoads(map.objects).types.size], [2, 1]);

    const report = checkMap(input as never, { maxRoadSegments: 1, maxRoadTypes: 0, castleSites: [], buffered: [], farms: [] } as never, DEFAULT_OBJECT_LIMITS);

    assert.ok(report.findings.some((finding) => /Road segments: 2, over the hard limit of 1/.test(finding.message)));
    assert.ok(report.findings.some((finding) => /Road types: 1, over the 0 the game loads/.test(finding.message)));
  });

  test("the road types offered are the load order's Road names, each once without case", () => {
    assert.deepStrictEqual(listRoadTypes(['Lane', 'Gravel', 'lane', 'Hidden'], (name) => name !== 'Hidden'), ['Lane', 'Gravel']);
  });
});
