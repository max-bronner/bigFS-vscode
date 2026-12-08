import * as assert from 'assert';
import * as v8 from 'v8';
import * as vm from 'vm';
import type * as vscode from 'vscode';
import type { MapEdit } from '../../formats/map/mapEdit';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import type { MapFile } from '../../formats/map/mapFile';
import type { SnapshotDocument } from '../../platform/webview/snapshotEditor';
import { getMapCopyPath, planMapCopy } from '../../features/map/mapCopyPlan';
import { buildMap } from './mapSynth';
import { requireWithVscode } from './requireWithVscode';

const shownErrors: string[] = [];

const { recordMapEdit, READ_ONLY_MESSAGE } = requireWithVscode(
  { window: { showErrorMessage: (message: string) => shownErrors.push(message) } },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  () => require('../../features/map/recordMapEdit') as typeof import('../../features/map/recordMapEdit'),
);

const createDocument = (isReadOnly = false): SnapshotDocument<MapFile> => ({
  uri: { path: '/maps/a/a.map' } as vscode.Uri,
  snapshot: parseMap(buildMap()),
  isReadOnly,
  views: new Set(),
  dispose: () => undefined,
});

const createEvents = () => {
  const labels: string[] = [];
  const steps: { undo(): void; redo(): void }[] = [];

  return {
    labels,
    steps,
    fire: (event: { label?: string; undo(): void; redo(): void }) => {
      labels.push(event.label ?? '');
      steps.push(event);
    },
  };
};

const addTrees = (count: number, first: number): MapEdit => ({
  kind: 'batch',
  edits: Array.from({ length: count }, (_, at): MapEdit => ({
    kind: 'objectAdd',
    template: 'TreeA',
    x: (at % 50) * 8,
    y: Math.floor(at / 50) * 8,
    properties: [{ key: 'uniqueID', value: { type: 'string', value: `TreeA ${first + at}` } }],
  })),
});

suite('Map edit undo steps', () => {
  test("an edit's label names its undo step, and a batch is one step", () => {
    const document = createDocument();
    const events = createEvents();

    recordMapEdit(events, document, { kind: 'object', index: 0, x: 9, label: 'Move object' });
    recordMapEdit(events, document, {
      kind: 'batch',
      label: 'Move 2 objects',
      edits: [
        { kind: 'object', index: 0, x: 1 },
        { kind: 'object', index: 1, x: 2 },
      ],
    });

    assert.deepStrictEqual(events.labels, ['Move object', 'Move 2 objects']);
    assert.deepStrictEqual(
      document.snapshot.objects.map((object) => object.x),
      [1, 2],
    );
  });

  test('an edit without a label gets one for its kind, and one that changes nothing records no step', () => {
    const document = createDocument();
    const events = createEvents();

    recordMapEdit(events, document, { kind: 'areaSet', index: 0, name: 'Gate' });
    assert.strictEqual(recordMapEdit(events, document, { kind: 'object', index: 0, x: document.snapshot.objects[0].x, label: 'Move object' }), false);
    assert.deepStrictEqual(events.labels, ['Change area']);
  });

  test('a read-only map refuses every edit, and a refused edit says so', () => {
    const events = createEvents();

    assert.throws(() => recordMapEdit(events, createDocument(true), { kind: 'object', index: 0, x: 1, label: 'Move object' }), {
      message: READ_ONLY_MESSAGE,
    });
    assert.throws(
      () => recordMapEdit(events, createDocument(), { kind: 'objectDelete', index: 9, label: 'Delete object' }),
      /^Error: The edit was refused: There is no such object$/,
    );
    assert.deepStrictEqual(events.labels, []);
  });
});

suite('Map edit undo steps holding what changed', () => {
  test('undo and redo through every kind of step give back each map byte for byte', () => {
    const document = createDocument();
    const events = createEvents();
    const edits: MapEdit[] = [
      addTrees(30, 1000),
      { kind: 'terrainPatch', rect: { x: 0, y: 0, width: 2, height: 2 }, heights: [9, 9, 9, 9] },
      { kind: 'objectDelete', index: 1 },
      { kind: 'property', owner: 'world', key: 'weather', value: { type: 'int', value: 1 } },
      { kind: 'areaAdd', name: 'Ford', points: [[0, 0], [40, 0], [40, 40]] },
      { kind: 'terrainPatch', rect: { x: 1, y: 0, width: 1, height: 1 }, heights: [30] },
      { kind: 'sideAdd', properties: [{ key: 'playerName', value: { type: 'string', value: 'player2' } }] },
      { kind: 'object', index: 0, x: 77, template: 'GondorFarm' },
    ];
    const saves = [writeMap(document.snapshot)];

    for (const edit of edits) {
      recordMapEdit(events, document, edit);
      saves.push(writeMap(document.snapshot));
    }
    for (let at = edits.length - 1; at >= 0; at--) {
      events.steps[at].undo();
      assert.deepStrictEqual(writeMap(document.snapshot), saves[at], `undo of ${edits[at].kind}`);
    }
    assert.ok(document.snapshot.source);
    for (let at = 0; at < edits.length; at++) {
      events.steps[at].redo();
      assert.deepStrictEqual(writeMap(document.snapshot), saves[at + 1], `redo of ${edits[at].kind}`);
    }
    assert.deepStrictEqual(shownErrors, []);
  });

  test('a step asked to undo a map it did not make leaves the map and says so', () => {
    const document = createDocument();
    const events = createEvents();

    recordMapEdit(events, document, addTrees(3, 1));
    const reverted = parseMap(buildMap());

    document.snapshot = reverted;
    events.steps[0].undo();
    assert.strictEqual(document.snapshot, reverted);
    assert.match(shownErrors.pop() ?? '', /not the one this undo step was made against/);
  });

  test('50 steps of 200 objects each hold what they added, not the map', function () {
    this.timeout(120000);
    v8.setFlagsFromString('--expose-gc');
    const collect = vm.runInNewContext('gc') as () => void;
    const measure = () => {
      collect();
      const usage = process.memoryUsage();

      return usage.heapUsed + usage.arrayBuffers;
    };
    const document = createDocument();
    const events = createEvents();

    recordMapEdit(events, document, addTrees(8000, 100000));
    events.steps.length = 0;

    const base = measure();

    for (let step = 0; step < 50; step++) {
      recordMapEdit(events, document, addTrees(200, step * 1000));
    }

    const growth = measure() - base;

    assert.strictEqual(document.snapshot.objects.length, 18000 + 2);
    assert.ok(growth < 40 * 1024 * 1024, `grew ${(growth / 1048576).toFixed(1)} MB`);
  });
});

suite('Map copy to workspace', () => {
  test('the copy keeps the map path from its maps folder on', () => {
    assert.strictEqual(
      getMapCopyPath('/BFME2/maps.big/maps/map fords of isen ii/map fords of isen ii.map'),
      'maps/map fords of isen ii/map fords of isen ii.map',
    );
    assert.strictEqual(getMapCopyPath('C:\\somewhere\\camp.map'), 'maps/camp/camp.map');
    assert.strictEqual(getMapCopyPath('/x/maps/../../../evil/maps/a/a.map'), 'maps/a/a.map');
    assert.strictEqual(getMapCopyPath('/x/maps/../a.map'), 'maps/a.map');
  });

  test('a folder of a game install is refused', () => {
    const plan = planMapCopy('/maps/a/a.map', { name: 'The Rise of the Witch-king', isReadOnly: true });

    assert.strictEqual(plan.kind, 'refused');
    assert.match(plan.kind === 'refused' ? plan.reason : '', /part of a game install/);
    assert.deepStrictEqual(planMapCopy('/maps/a/a.map', { name: 'mymod', isReadOnly: false }), {
      kind: 'copy',
      relativePath: 'maps/a/a.map',
    });
  });
});
