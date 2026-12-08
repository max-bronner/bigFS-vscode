import * as assert from 'assert';
import { MapEdit, applyMapEdit } from '../../formats/map/mapEdit';
import { MapFile, parseMap, writeMap } from '../../formats/map/mapFile';
import { compressEar, decompressEar } from '../../formats/refpack/refpack';
import { buildMap } from './mapSynth';

const chunkBytes = (map: MapFile, name: string) => {
  const chunk = map.chunks.find((candidate) => candidate.name === name);

  assert.ok(chunk, `${name} is there`);

  return map.body.slice(chunk.header, chunk.end);
};

const UNTOUCHED = ['HeightMapData', 'WorldInfo', 'GlobalLighting', 'Teams', 'PlayerScriptsList'];

const place = (template: string, x: number): MapEdit => ({ kind: 'objectAdd', template, x, y: 1 });

const withFourObjects = () => applyMapEdit(parseMap(buildMap()), { kind: 'batch', edits: [place('A', 30), place('B', 40)] });

const countParses = (run: () => void): number => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const exported = require('../../formats/map/mapFile') as { parseMapBody: (...args: unknown[]) => unknown };
  const original = exported.parseMapBody;
  let count = 0;

  exported.parseMapBody = (...args) => {
    count++;
    return original(...args);
  };
  try {
    run();
  } finally {
    exported.parseMapBody = original;
  }
  return count;
};

const storeEar = (body: Uint8Array): Uint8Array => {
  const out: number[] = [0x45, 0x41, 0x52, 0x00];

  out.push(body.length & 255, (body.length >>> 8) & 255, (body.length >>> 16) & 255, body.length >>> 24);
  out.push(0x10, 0xfb, body.length >>> 16, (body.length >>> 8) & 255, body.length & 255);

  let at = 0;

  while (body.length - at >= 4) {
    const run = Math.min(112, (body.length - at) & ~3);

    out.push(0xe0 + run / 4 - 1, ...body.subarray(at, at + run));
    at += run;
  }
  out.push(0xfc + (body.length - at), ...body.subarray(at));

  return Uint8Array.from(out);
};

suite('Map edit batches', () => {
  test('every index of a batch names the map as it was before the batch', () => {
    const before = withFourObjects();
    const after = applyMapEdit(before, {
      kind: 'batch',
      label: 'Delete object and move 2 objects',
      edits: [
        { kind: 'objectDelete', index: 0 },
        { kind: 'object', index: 1, x: 111 },
        { kind: 'object', index: 3, x: 333 },
      ],
    });

    assert.deepStrictEqual(
      after.objects.map((object) => [object.template, object.x]),
      [
        ['*Waypoints/Waypoint', 111],
        ['A', 30],
        ['B', 333],
      ],
    );
  });

  test('deletes go highest index first, so each removes the object it names', () => {
    const after = applyMapEdit(withFourObjects(), {
      kind: 'batch',
      label: 'Delete 2 objects',
      edits: [
        { kind: 'objectDelete', index: 1 },
        { kind: 'objectDelete', index: 3 },
      ],
    });

    assert.deepStrictEqual(
      after.objects.map((object) => object.template),
      ['GondorFarm', 'A'],
    );
  });

  test('additions come last and areas follow the same rules as objects', () => {
    const after = applyMapEdit(parseMap(buildMap()), {
      kind: 'batch',
      label: 'Replace area',
      edits: [
        { kind: 'areaAdd', name: 'Camp', points: [[1, 1], [2, 1], [2, 2]] },
        { kind: 'areaDelete', index: 0 },
        { kind: 'objectAdd', template: 'C', x: 5, y: 5 },
        { kind: 'objectDelete', index: 0 },
      ],
    });

    assert.deepStrictEqual(after.triggerAreas.map((area) => [area.name, area.id]), [['Camp', 0]]);
    assert.deepStrictEqual(after.objects.map((object) => object.template), ['*Waypoints/Waypoint', 'C']);
    assert.deepStrictEqual(after.problems, []);
  });

  test('a link may join waypoints the same batch adds', () => {
    const waypoint = (id: number): MapEdit => ({
      kind: 'objectAdd',
      template: '*Waypoints/Waypoint',
      x: id,
      y: 1,
      properties: [{ key: 'waypointID', value: { type: 'int', value: id } }],
    });
    const after = applyMapEdit(parseMap(buildMap()), {
      kind: 'batch',
      edits: [{ kind: 'waypointLink', from: 7, to: 8, present: true }, waypoint(7), waypoint(8)],
    });

    assert.deepStrictEqual(after.waypointLinks, [{ from: 7, to: 8 }]);
    assert.deepStrictEqual(after.problems, []);
  });

  test('a batch reads the map once, whatever it holds', () => {
    const map = withFourObjects();
    const edits: MapEdit[] = [
      ...map.objects.map((object): MapEdit => ({ kind: 'object', index: object.index, x: object.x + 1, angle: 0.5 })),
      { kind: 'areaSet', index: 0, name: 'North ford' },
      { kind: 'objectAdd', template: 'D', x: 9, y: 9, properties: [{ key: 'brandNewKey', value: { type: 'int', value: 1 } }] },
      { kind: 'objectDelete', index: 2 },
    ];
    let after: MapFile = map;

    assert.strictEqual(
      countParses(() => {
        after = applyMapEdit(map, { kind: 'batch', label: 'Many', edits });
      }),
      1,
    );
    assert.deepStrictEqual(after.problems, []);
    assert.deepStrictEqual(
      after.objects.map((object) => [object.template, object.x]),
      [
        ['GondorFarm', map.objects[0].x + 1],
        ['*Waypoints/Waypoint', map.objects[1].x + 1],
        ['B', 41],
        ['D', 9],
      ],
    );
    assert.strictEqual(after.triggerAreas[0].name, 'North ford');
    assert.strictEqual(after.objects[3].properties.entries[0].key, 'brandNewKey');
    assert.deepStrictEqual(
      parseMap(writeMap(after)).objects.map((object) => object.template),
      ['GondorFarm', '*Waypoints/Waypoint', 'B', 'D'],
    );
  });

  test('a batch changes only the chunks its edits touch', () => {
    const before = parseMap(buildMap());
    const after = applyMapEdit(before, {
      kind: 'batch',
      label: 'Move 2 objects',
      edits: [
        { kind: 'object', index: 0, x: 1 },
        { kind: 'object', index: 1, y: 2 },
      ],
    });

    for (const name of [...UNTOUCHED, 'TriggerAreas', 'SidesList']) {
      assert.deepStrictEqual(chunkBytes(after, name), chunkBytes(before, name), `${name} kept`);
    }
    assert.notDeepStrictEqual(chunkBytes(after, 'ObjectsList'), chunkBytes(before, 'ObjectsList'));
    assert.strictEqual(after.body.length, before.body.length);
  });

  test('one refused edit refuses the whole batch', () => {
    const before = parseMap(buildMap());

    assert.throws(
      () =>
        applyMapEdit(before, {
          kind: 'batch',
          label: 'Move and delete',
          edits: [
            { kind: 'object', index: 0, x: 5 },
            { kind: 'objectDelete', index: 9 },
          ],
        }),
      /no such object/,
    );
    assert.strictEqual(before.objects[0].x, parseMap(buildMap()).objects[0].x);
  });

  test('an edit that changes nothing gives back the same map, and batches nest only so deep', () => {
    const map = parseMap(buildMap());

    assert.strictEqual(applyMapEdit(map, { kind: 'object', index: 0, x: map.objects[0].x }), map);
    assert.strictEqual(applyMapEdit(map, { kind: 'batch', label: 'Nothing', edits: [] }), map);

    let nested: MapEdit = { kind: 'object', index: 0, x: 1 };

    for (let depth = 0; depth < 20; depth++) {
      nested = { kind: 'batch', label: 'Deep', edits: [nested] };
    }
    assert.throws(() => applyMapEdit(map, nested), /not one the map editor sends/);
  });

  test('numbered objects take uniqueIDs after the map\'s highest, so a page behind the map cannot repeat one', () => {
    const tree = (x: number): MapEdit => ({
      kind: 'objectAdd',
      template: 'TreeA',
      x,
      y: 1,
      properties: [{ key: 'uniqueID', value: { type: 'string', value: 'TreeA 1' } }],
      isNumbered: true,
    });
    const uniqueIDs = (map: MapFile) =>
      map.objects.map((object) => object.properties.entries.find((entry) => entry.key === 'uniqueID')?.value.value).filter(Boolean);
    const once = applyMapEdit(parseMap(buildMap()), { kind: 'batch', edits: [tree(1), tree(2)] });
    const twice = applyMapEdit(once, { kind: 'batch', edits: [tree(1), tree(2)] });

    assert.deepStrictEqual(uniqueIDs(once), ['TreeA 1', 'TreeA 2']);
    assert.deepStrictEqual(uniqueIDs(twice), ['TreeA 1', 'TreeA 2', 'TreeA 3', 'TreeA 4']);
  });

  test('a delete by uniqueID takes the object meant though the page\'s index is stale, and refuses one gone', () => {
    const named = (x: number): MapEdit => ({ kind: 'objectAdd', template: 'TreeA', x, y: 1, isNumbered: true });
    const map = applyMapEdit(parseMap(buildMap()), { kind: 'batch', edits: [named(1), named(2), named(3)] });
    const shifted = applyMapEdit(map, { kind: 'objectDelete', index: 2 });
    const deleted = applyMapEdit(shifted, { kind: 'objectDelete', index: 4, uniqueID: 'TreeA 3' });

    assert.deepStrictEqual(
      deleted.objects.map((object) => object.x),
      [10, 20, 2],
    );
    assert.throws(() => applyMapEdit(shifted, { kind: 'objectDelete', index: 2, uniqueID: 'TreeA 1' }), /No object holds the uniqueID TreeA 1 any more/);
    assert.deepStrictEqual(applyMapEdit(shifted, { kind: 'objectDelete', index: 2 }).objects.map((object) => object.x), [10, 20, 3]);
  });
});

suite('Map saving', () => {
  test('an unedited map saves the bytes it was read from, compressed as they were', () => {
    const stored = storeEar(buildMap());
    const map = parseMap(stored);

    assert.notDeepStrictEqual(compressEar(map.body), stored);
    assert.deepStrictEqual(writeMap(map), stored);
    assert.deepStrictEqual(writeMap(applyMapEdit(map, { kind: 'object', index: 0, x: map.objects[0].x })), stored);
  });

  test('an edited map is compressed afresh with the edit in it', () => {
    const map = parseMap(storeEar(buildMap()));
    const edited = applyMapEdit(map, { kind: 'object', index: 0, x: 77, label: 'Move object' });
    const written = writeMap(edited);

    assert.notDeepStrictEqual(written, writeMap(map));
    assert.strictEqual(parseMap(written).objects[0].x, 77);
    assert.deepStrictEqual(decompressEar(written), edited.body);
  });
});
