import { readRetailUsageFile } from '../../node/readRetailUsageFile';
import * as assert from 'assert';
import { parseMap, type MapFile } from '../../formats/map/mapFile';
import { DEFAULT_BASE_SETUP } from '../../game/mapgen/baseSetup';
import { createLayoutSketch } from '../../game/mapgen/sketch/layoutSketch';
import { requireWithVscode } from './requireWithVscode';

let replaceAnswer: string | undefined = 'Replace';
const asked: string[] = [];

const fakeVscode = {
  window: {
    showWarningMessage: async (message: string) => (asked.push(message), replaceAnswer),
    showErrorMessage: async () => undefined,
    withProgress: async (_options: unknown, task: () => Promise<unknown>) => task(),
  },
  workspace: { getConfiguration: () => ({ get: () => undefined }), workspaceFolders: [] },
  ProgressLocation: { Notification: 15 },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { creation, newMap, snapshots, usage, shipped, userList } = requireWithVscode(fakeVscode, () => ({
  creation: require('../../features/map/mapCreation') as typeof import('../../features/map/mapCreation'),
  shipped: require('../../game/mapgen/catalogue/shippedCatalogue') as typeof import('../../game/mapgen/catalogue/shippedCatalogue'),
  userList: require('../../game/mapgen/catalogue/userCatalogue') as typeof import('../../game/mapgen/catalogue/userCatalogue'),
  newMap: require('../../features/map/newMap') as typeof import('../../features/map/newMap'),
  snapshots: require('../../platform/webview/snapshotEditor') as typeof import('../../platform/webview/snapshotEditor'),
  usage: require('../../game/mapgen/catalogue/retailUsageTable') as typeof import('../../game/mapgen/catalogue/retailUsageTable'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

usage.provideRetailUsageTable(() => readRetailUsageFile(process.cwd()));

const SOURCES = {
  listTerrainTypes: () => ['GrassMeadow'],
  terrain: { readTerrainBlock: async () => undefined, readFile: async () => undefined },
  facts: {
    readObject: async () => undefined,
    readPlayerTemplate: async () => undefined,
    listPlayerTemplates: () => [],
    listObjectNames: () => [],
    readGameData: async () => undefined,
    findMacro: () => undefined,
  },
};

interface LoadOrders {
  getSources(document: unknown): unknown;
  getGeneratorKey(document: unknown): string;
}

const open = async (setup = { ...DEFAULT_BASE_SETUP, width: 200, length: 200, players: 2 }, loadOrders: LoadOrders = { getSources: () => SOURCES, getGeneratorKey: () => 'one' }) => {
  const held = new Map<string, unknown>();
  const state = { get: (key: string) => held.get(key), update: async (key: string, value: unknown) => void held.set(key, value), keys: () => [...held.keys()] };
  const steps: { label: string; undo(): void; redo(): void }[] = [];
  const posted: { kind: string; [key: string]: unknown }[] = [];
  const document = snapshots.createSnapshotDocument(fakeUri, parseMap(await newMap.buildBlankMap(setup, SOURCES as never)), false);
  const host = creation.createMapCreation({
    state: state as never,
    events: { fire: (event) => void steps.push(event as never) },
    getSources: (document) => loadOrders.getSources(document) as never,
    getGeneratorKey: (document) => loadOrders.getGeneratorKey(document),
    whenReady: async () => undefined,
    post: (_document, message) => void posted.push(message as never),
  });

  host.open(document, setup, false);
  return { document, host, steps, posted, held };
};

const fakeUri = { scheme: 'untitled', path: 'Untitled-1.map', toString: () => 'untitled:Untitled-1.map' } as never;

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const sizeOf = (map: MapFile) => [map.heights?.width, map.heights?.height];

suite('Map Create panel host', () => {
  setup(() => {
    replaceAnswer = 'Replace';
  });

  test('a page is told the map is generated only after Generate, and not once undone', async function () {
    this.timeout(120_000);
    const { document, host, steps, posted } = await open();
    const toldGenerated = () => posted.filter((message) => message.kind === 'createState').at(-1)?.isGenerated;

    assert.strictEqual(host.toStateMessage(document).isGenerated, false);
    host.handle(document, { kind: 'createGeneration', isOn: true }, () => undefined);
    await host.generate(document, { ...host.getShippedGenerator().defaults, seed: 3 });
    assert.strictEqual(toldGenerated(), true);
    steps[0].undo();
    assert.strictEqual(toldGenerated(), false);
    steps[0].redo();
    assert.strictEqual(toldGenerated(), true);
  });

  test('a base setup change rebuilds the untitled map as one undo step, which puts the map and the setup back', async () => {
    const { document, host, steps, posted, held } = await open();
    const replies: unknown[] = [];

    assert.ok(host.handle(document, { kind: 'createSetup', setup: { ...DEFAULT_BASE_SETUP, width: 260, length: 240, players: 2 } }, (reply) => replies.push(reply)));
    await settle();

    assert.deepStrictEqual(sizeOf(document.snapshot), [260, 240]);
    assert.deepStrictEqual(steps.map((step) => step.label), ['Change base setup']);
    assert.strictEqual(host.get(document).setup.width, 260);
    assert.strictEqual((posted.at(-1)?.setup as { width: number }).width, 260);
    assert.strictEqual((held.get('bigfs.map.baseSetup') as { width: number }).width, 260, 'the setup is not remembered for the next New Map');

    steps[0].undo();
    assert.deepStrictEqual(sizeOf(document.snapshot), [200, 200]);
    assert.strictEqual(host.get(document).setup.width, 200);
    steps[0].redo();
    assert.deepStrictEqual(sizeOf(document.snapshot), [260, 240]);
  });

  test('a size past the cap is refused with its reason and leaves the map, and Generation on keeps the map as it is', async () => {
    const { document, host, steps } = await open();
    const replies: { kind: string; refusal?: string }[] = [];

    host.handle(document, { kind: 'createSetup', setup: { ...DEFAULT_BASE_SETUP, width: 1510 } }, (reply) => replies.push(reply as never));
    await settle();
    assert.strictEqual(steps.length, 0);
    assert.match(replies[0].refusal ?? '', /1500/);

    host.handle(document, { kind: 'createGeneration', isOn: true }, () => undefined);
    host.handle(document, { kind: 'createSetup', setup: { ...DEFAULT_BASE_SETUP, width: 300, length: 300 } }, () => undefined);
    await settle();
    assert.strictEqual(steps.length, 0);
    assert.deepStrictEqual(sizeOf(document.snapshot), [200, 200]);
    assert.strictEqual(host.get(document).setup.width, 300);
  });

  test('Generate writes the generated map as one undo step, and asks before replacing hand edits', async function () {
    this.timeout(60000);
    const { document, host, steps } = await open();
    const replies: { kind: string; isGenerated?: boolean; report?: string }[] = [];

    host.handle(document, { kind: 'createGenerate', settings: { seed: 7, players: 2 } as never }, (reply) => replies.push(reply as never));
    while (!replies.length) {
      await settle();
    }
    assert.ok(replies[0].isGenerated, replies[0].report);
    assert.deepStrictEqual(steps.map((step) => step.label), ['Generate map']);
    assert.ok(document.snapshot.objects.length > 2, 'the generated map holds only its starts');
    assert.strictEqual(host.get(document).settings?.seed, 7);

    document.snapshot = { ...document.snapshot };
    replaceAnswer = undefined;
    host.handle(document, { kind: 'createGenerate', settings: { seed: 8 } as never }, (reply) => replies.push(reply as never));
    while (replies.length < 2) {
      await settle();
    }
    assert.strictEqual(replies[1].isGenerated, false);
    assert.strictEqual(steps.length, 1);
    assert.match(asked.at(-1) ?? '', /scripts, players, teams and areas/);
  });

  test('an edited untitled map is replaced by a base setup change or unticking Generation only once the user agrees', async () => {
    const { document, host, steps } = await open();
    const edited = { ...document.snapshot };

    document.snapshot = edited;
    replaceAnswer = undefined;
    host.handle(document, { kind: 'createSetup', setup: { ...DEFAULT_BASE_SETUP, width: 260, length: 260, players: 2 } }, () => undefined);
    await settle();
    assert.strictEqual(document.snapshot, edited, 'the edited map was replaced without asking');
    assert.strictEqual(steps.length, 0);
    assert.strictEqual(host.get(document).setup.width, 260);

    replaceAnswer = 'Replace';
    host.handle(document, { kind: 'createGeneration', isOn: false }, () => undefined);
    host.handle(document, { kind: 'createSetup', setup: { ...DEFAULT_BASE_SETUP, width: 260, length: 260, players: 2 } }, () => undefined);
    await settle();
    assert.deepStrictEqual(sizeOf(document.snapshot), [260, 260]);
    assert.deepStrictEqual(steps.map((step) => step.label), ['Change base setup']);
  });

  test("the generator lists are read per load order and again after the user's list changes, and Generate lays objects from the catalogue as it is (key test)", async function () {
    this.timeout(120000);
    const full = shipped.getShippedCatalogue();
    const catalogues = new Map<string, unknown>([
      ['untitled:Untitled-1.map', full],
      ['untitled:Untitled-2.map', userList.mergeUserCatalogue(full, { additions: [], exclusions: full.objects.slice(0, 400).map((entry) => ({ kind: 'object' as const, name: entry.name })) })],
    ]);
    let listVersion = 0;
    const keyOf = (document: unknown) => (document as { uri: { toString(): string } }).uri.toString();
    const loadOrders: LoadOrders = {
      getSources: (document) => ({ ...SOURCES, readCatalogue: async () => catalogues.get(keyOf(document)) }),
      getGeneratorKey: (document) => `${keyOf(document)}|${listVersion}`,
    };
    const { document, host } = await open(undefined, loadOrders);
    const other = snapshots.createSnapshotDocument(
      { scheme: 'untitled', path: 'Untitled-2.map', toString: () => 'untitled:Untitled-2.map' } as never,
      document.snapshot,
      false,
    );

    host.open(other, host.get(document).setup, false);

    const first = await host.readGenerator(document);
    const second = await host.readGenerator(other);

    assert.notDeepStrictEqual(second.objects, first.objects, "the second folder's map was given the first folder's lists");

    const replies: { isGenerated?: boolean; report?: string }[] = [];
    const generate = async (seed: number) => {
      host.handle(document, { kind: 'createGenerate', settings: { seed, players: 2 } as never }, (reply) => replies.push(reply as never));
      for (const count = replies.length; replies.length === count; ) {
        await settle();
      }
      assert.ok(replies.at(-1)?.isGenerated, replies.at(-1)?.report);
      return document.snapshot.objects.map((object) => object.template.toLowerCase());
    };
    const laid = await generate(7);
    const counts = new Map<string, number>();

    laid.filter((template) => !template.startsWith('*')).forEach((template) => counts.set(template, (counts.get(template) ?? 0) + 1));
    const [most] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];

    assert.ok(most, 'the generated map lays no objects');
    catalogues.set('untitled:Untitled-1.map', userList.mergeUserCatalogue(full, { additions: [], exclusions: [{ kind: 'object', name: most }] }));
    listVersion++;
    replaceAnswer = 'Replace';
    assert.ok(!(await generate(7)).includes(most), `${most} is laid though the user's list keeps it out`);
  });

  test("key: the panel's choices and the drawn sketch stay through a resize and an undo, the generated settings sent only on opening and after Generate", async function () {
    this.timeout(120_000);
    const { document, host, steps, posted } = await open();
    const line = (x: number) => ({ ...createLayoutSketch(), shapes: [{ kind: 'line' as const, line: 'path' as const, points: [[x, 0.2], [x, 0.8]] as [number, number][], width: 0.05 }] });
    const draw = async (sketch: unknown) => {
      host.handle(document, { kind: 'createSketch', sketch } as never, () => undefined);
      await settle();
    };
    const lastState = () => posted.filter((message) => message.kind === 'createState').at(-1) as unknown as { settings?: unknown; sketch?: { shapes: { points: number[][] }[] } };

    host.handle(document, { kind: 'createGeneration', isOn: true }, () => undefined);
    await draw(line(0.25));
    await host.generate(document, { ...host.getShippedGenerator().defaults, seed: 3, sketch: line(0.25) });
    assert.ok(lastState().settings, 'the page was not sent the generated settings');
    await draw(line(0.75));

    const replies: { settings?: unknown; sketch?: { shapes: { points: number[][] }[] } }[] = [];

    host.handle(document, { kind: 'createSetup', setup: { ...DEFAULT_BASE_SETUP, width: 260, length: 260, players: 2 } }, (reply) => replies.push(reply as never));
    await settle();
    assert.strictEqual(replies[0].settings, undefined);
    assert.strictEqual(replies[0].sketch?.shapes[0].points[0][0], 0.75);
    assert.ok((host.toStateMessage(document, true) as { settings?: unknown }).settings);

    steps[0].undo();
    assert.strictEqual(lastState().sketch?.shapes[0].points[0][0], 0.75);
    assert.strictEqual(host.get(document).sketch?.shapes.length, 1);
  });

  test('messages that are not the panel\'s are left to the editor', async () => {
    const { document, host } = await open();

    assert.strictEqual(host.handle(document, { kind: 'ready' }, () => undefined), false);
  });
});
