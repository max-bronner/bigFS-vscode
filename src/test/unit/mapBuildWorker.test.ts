import './provideRetailUsage';
import * as assert from 'assert';
import path from 'path';
import { getShippedCatalogue } from '../../game/mapgen/catalogue/shippedCatalogue';
import { DEFAULT_PANEL_SETTINGS, type PanelSettings } from '../../game/mapgen/panelGenerator';
import { requireWithVscode } from './requireWithVscode';
import { readRetailUsageFile } from '../../node/readRetailUsageFile';

/* eslint-disable @typescript-eslint/no-require-imports */
const generation = requireWithVscode({ workspace: { getConfiguration: () => ({ get: () => undefined }) } }, () => {
  (require('../../game/mapgen/catalogue/retailUsageTable') as typeof import('../../game/mapgen/catalogue/retailUsageTable')).provideRetailUsageTable(() => readRetailUsageFile(process.cwd()));
  return require('../../services/map/generateMap') as typeof import('../../services/map/generateMap');
});
/* eslint-enable @typescript-eslint/no-require-imports */

const WORKER = path.resolve(__dirname, '..', '..', 'node', 'mapBuildWorker.js');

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
  readCatalogue: async () => getShippedCatalogue(),
};

suite('Map build worker', () => {
  const settings = { ...DEFAULT_PANEL_SETTINGS, width: 200, height: 200, players: 2, seed: 11 } as PanelSettings;
  const generate = (signal?: AbortSignal) => generation.generateInLoadOrder(settings, 'Valley', SOURCES as never, undefined, signal);

  suiteTeardown(() => generation.provideMapBuildWorker(undefined));

  test('key: a seed makes the same map on the worker as on the calling thread, which stays free meanwhile', async function () {
    this.timeout(120_000);
    generation.provideMapBuildWorker(undefined);
    const here = await generate();

    generation.provideMapBuildWorker(WORKER);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 20);
    const there = await generate().finally(() => clearInterval(timer));

    assert.ok(ticks > 5, `the thread ticked ${ticks} times while the map was built`);
    assert.ok(Buffer.from(there.bytes).equals(Buffer.from(here.bytes)), 'the maps differ');
    assert.strictEqual(there.mapIni, here.mapIni);
    assert.strictEqual(there.report, here.report);
    assert.strictEqual(there.map.objects.length, here.map.objects.length);
  });

  test('a stopped build is refused', async function () {
    this.timeout(60_000);
    generation.provideMapBuildWorker(WORKER);
    const controller = new AbortController();
    const building = generate(controller.signal);

    setTimeout(() => controller.abort(), 200);
    await assert.rejects(building, /Not generated/);
  });
});
