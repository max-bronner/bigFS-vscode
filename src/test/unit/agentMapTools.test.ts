import './provideRetailUsage';
import * as assert from 'assert';
import path from 'path';
import { buildNewMap } from '../../formats/map/mapBuilder';
import { DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import { parseMap } from '../../formats/map/mapFile';
import { BIOME_CHOICE_IDS } from '../../game/mapgen/biomeChoices';
import type { GeneratorPreset } from '../../game/mapgen/generatorPresets';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import { PANEL_GENERATOR, type PanelSettings } from '../../game/mapgen/panelGenerator';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { getWorldBudget } from '../../game/mapgen/world/populateWorld';
import type { AgentTool } from '../../services/agentTools/agentTool';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import type { MapToolServices } from '../../services/agentTools/createMapToolServices';
import { runAgentTool } from '../../services/agentTools/runAgentTool';
import { createFakeMapServices, type FakeMapOptions } from './agentMapToolFixtures';
import { FILES, createFixtureContext, makeToken, mod, resetContents, written } from './agentToolFixtures';
import type { ContextOptions } from './agentToolFixtures';
import { requireWithVscode } from './requireWithVscode';

const tool = (name: string): AgentTool => {
  const found = AGENT_TOOL_CATALOGUE.find((each) => each.name === name);

  assert.ok(found, name);
  return found;
};

const TEST_MAP = buildNewMap({
  width: 120,
  height: 120,
  border: 20,
  baseTexture: { name: 'TestGrass', width: 4 },
  baseHeight: 160,
  players: 2,
  weather: 0,
  mapName: 'Map:Test',
  factions: [],
  factionSides: new Map(),
  objects: [
    { template: 'TestTree', x: 100, y: 100, angle: 0, owner: 'team' },
    { template: 'TestTree', x: 200, y: 120, angle: 0, owner: 'team' },
    { template: 'TestTree', x: 300, y: 140, angle: 0, owner: 'team' },
    { template: 'TestRock', x: 400, y: 400, angle: 0, owner: 'team' },
  ],
});

const MAP_FILE = { source: mod, entryPath: 'maps/test map/test map.map', bytes: Buffer.from(TEST_MAP) };
const MAP_ADDRESS = `${mod.baseUri.path}/${MAP_FILE.entryPath}`;

const buildTestMap = async (settings: PanelSettings, name: string) =>
  PANEL_GENERATOR.build(settings, {
    mapName: `Map:${name}`,
    rules: DEFAULT_GENERATOR_RULES,
    classWidths: new Map(),
    hasType: () => true,
    factions: [],
    factionSides: new Map(),
    objects: getShippedObjectSets(BIOME_CHOICE_IDS),
    budget: getWorldBudget(DEFAULT_OBJECT_LIMITS),
    now: () => 0,
  });

let built: { settings: PanelSettings; bytes: Uint8Array }[] = [];

const recordingGenerator: MapToolServices['generate'] = async (_near, settings, name) => {
  const map = await buildTestMap(settings, name);

  built.push({ settings, bytes: map.bytes });
  return map;
};

const call = (name: string, input: unknown, maps: FakeMapOptions = {}, options: ContextOptions = {}) =>
  runAgentTool(tool(name), input, createFixtureContext({ maps: createFakeMapServices(written, { generate: recordingGenerator, ...maps }), ...options }), makeToken());

const SMALL = { width: 160, height: 160, border: 20, players: 2, archetype: 'openSteppe', biomes: ['temperate'] };

suite('Agent map tools', function () {
  this.timeout(120_000);

  suiteSetup(() => {
    FILES.push(MAP_FILE);
    resetContents();
  });

  suiteTeardown(() => {
    FILES.splice(FILES.indexOf(MAP_FILE), 1);
    resetContents();
  });

  setup(() => {
    resetContents();
    built = [];
  });

  test('inspectMap reads a map by game path: size, starts, objects by template and the map check with the INI facts (key test)', async () => {
    const answer = await call('bigfs_inspectMap', { path: 'Maps/Test Map/test map.map' });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /^maps\/test map\/test map\.map {2}\[MyMod \(loose\)\]/);
    assert.match(answer.text, /Size: 120 x 120 samples, border 20, playable 80 x 80/);
    assert.match(answer.text, /Starts \(2\): Player_1_Start \(\d+, \d+\), Player_2_Start/);
    assert.match(answer.text, /^ {2}TestTree x3$/m);
    assert.match(answer.text, /^ {2}TestRock x1$/m);
    assert.match(answer.text, /trees 3, shrubs 0, props 0/);
    assert.match(answer.text, /^Map check \(as the map editor runs it\): \d+ errors?, \d+ warnings?, \d+ notes?$/m);
  });

  test('inspectMap reads a map by its path on disk, and sections and limit narrow it', async () => {
    const answer = await call('bigfs_inspectMap', { path: MAP_ADDRESS, sections: ['objects', 'waypoints'], limit: 1 });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.doesNotMatch(answer.text, /Size:|Map check/);
    assert.match(answer.text, /Objects by template \(2 templates/);
    assert.match(answer.text, /^ {2}TestTree x3\n… 1 more not shown \(2 in all\)\./m);
    assert.match(answer.text, /^Waypoints \(\d+, /m);
  });

  test('inspectMap runs the debug view\'s checks on request', async () => {
    const answer = await call('bigfs_inspectMap', { path: MAP_ADDRESS, sections: ['debug'] });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /^ {2}Unreachable ground: \d+ findings?$/m);
    assert.match(answer.text, /^ {2}Crowded starts: \d+ findings?$/m);
    assert.doesNotMatch(answer.text, /Farm spots/);
  });

  test('inspectMap says when the index is still building and checks without the INI facts', async () => {
    const answer = await call('bigfs_inspectMap', { path: MAP_ADDRESS }, {}, { isIndexReady: () => false, whenIndexReady: () => Promise.reject(new Error('building')) });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /the INI facts were not read/);
    assert.match(answer.text, /trees \?, shrubs \?, props \?/);
  });

  test('inspectMap refuses a file that is not a map, a game path the load order lacks and bytes that do not read', async () => {
    const notMap = await call('bigfs_inspectMap', { path: 'data/ini/weapon.ini' });
    const missing = await call('bigfs_inspectMap', { path: 'maps/none/none.map' });

    written.set(`file:${mod.baseUri.path}/maps/bad/bad.map`, Buffer.from('not a map at all'));
    const unreadable = await call('bigfs_inspectMap', { path: `${mod.baseUri.path}/maps/bad/bad.map` });

    assert.deepStrictEqual([notMap.isError, missing.isError, unreadable.isError], [true, true, true]);
    assert.match(notMap.text, /is not a map/);
    assert.match(missing.text, /^Folder MyMod, load order[^\n]*\nNo map maps\/none\/none\.map in this load order/);
    assert.match(unreadable.text, /does not read as a map|could not be read/);
  });

  test('describeMapGenerator lists the settings with their ranges, the map types, biomes and presets, the user\'s too', async () => {
    const saved: GeneratorPreset[] = [{ name: 'My Steppe', settings: { archetype: 'openSteppe', symmetry: { mode: 'auto' }, options: { mountains: { mode: 'set', value: 'high' } }, biomes: ['dry'] } }];
    const answer = await call('bigfs_describeMapGenerator', {}, { saved });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /^ {2}width, height: samples across and down, border included, 80 to 1500/m);
    assert.match(answer.text, /^ {4}crossingKind: fords, mixed, bridges$/m);
    assert.match(answer.text, /^ {2}riverValley \(/m);
    assert.match(answer.text, /^ {2}temperate \(/m);
    assert.match(answer.text, /^ {2}"1v1 Fords": archetype riverValley, symmetry mirror, crossings 3, crossingKind fords, biomes temperate$/m);
    assert.match(answer.text, /^ {2}"My Steppe": archetype openSteppe, symmetry auto, mountains high, biomes dry$/m);
  });

  test('describeMapGenerator lists the catalogue with confidence and evidence, filtered', async () => {
    const all = await call('bigfs_describeMapGenerator', { topic: 'catalogue' });
    const textures = await call('bigfs_describeMapGenerator', { topic: 'catalogue', kind: 'texture' });
    const unused = await call('bigfs_describeMapGenerator', { topic: 'catalogue', usable: false, name: 'rock' });

    assert.strictEqual(all.isError, false, all.text);
    assert.match(all.text, /^Folder MyMod, load order/);
    assert.match(all.text, /^Terrain types: 2 \(1 laid: grass 1\)$/m);
    assert.match(all.text, /^Templates: 2 \(1 laid: tree 1\)$/m);
    assert.match(all.text, /adds 1 the load order lacks: TestMissing/);
    assert.match(all.text, /^ {2}TestGrass: grass, confidence 0\.90, laid, weight 1\.00\n {4}biomes: temperate 0\.9; situations: none\n {4}evidence: ini: Class = Type Grass$/m);
    assert.match(textures.text, /TestGrass/);
    assert.doesNotMatch(textures.text, /TestTree:/);
    assert.match(unused.text, /^Matching entries \(1\)/m);
    assert.match(unused.text, /^ {2}TestRock: rock, confidence 0\.40, not laid/m);
  });

  test('generateMap\'s plan reads a preset and the settings given over it, and generates nothing', async () => {
    const plan = await tool('bigfs_generateMap').planChanges!(
      { name: 'Planned', preset: '1v1 fords', seed: 7, options: { crossings: '2' } },
      createFixtureContext({ maps: createFakeMapServices(written, { generate: recordingGenerator }) }),
      makeToken(),
    );

    assert.strictEqual(plan.refusal, undefined);
    assert.deepStrictEqual(plan.files.map(({ path, change }) => ({ path, change })), [
      { path: '/games/mymod/maps/Planned/Planned.map', change: 'create' },
      { path: '/games/mymod/maps/Planned/map.str', change: 'create' },
      { path: '/games/mymod/maps/Planned/Planned_art.tga', change: 'create' },
    ]);
    assert.match(plan.notes![0], /seed 7, archetype riverValley, symmetry mirror, crossings 2, crossingKind fords, biomes temperate/);
    assert.strictEqual(built.length, 0);
  });

  test('generateMap\'s dry run generates the map and says where it would go, writing nothing', async () => {
    const before = [...written.keys()];
    const answer = await call('bigfs_generateMap', { name: 'Dry', ...SMALL, dryRun: true });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /^Dry run of "Generate the map Dry into MyMod": nothing was written\. Files it would touch \(3\):\n {2}create \/games\/mymod\/maps\/Dry\/Dry\.map/);
    assert.match(answer.text, /Generator report:/);
    assert.match(answer.text, /Size: 160 x 160 samples, border 20/);
    assert.match(answer.text, /Starts \(2\)/);
    assert.deepStrictEqual([...written.keys()], before);
    assert.strictEqual(built.length, 1);
  });

  test('generateMap is seeded: the same settings give the same map, another seed another (key test)', async () => {
    await call('bigfs_generateMap', { name: 'Seeded', ...SMALL, seed: 11, dryRun: true });
    await call('bigfs_generateMap', { name: 'Seeded', ...SMALL, seed: 11, dryRun: true });
    await call('bigfs_generateMap', { name: 'Seeded', ...SMALL, seed: 12, dryRun: true });

    assert.strictEqual(built.length, 3);
    assert.deepStrictEqual([built[0].settings.seed, built[2].settings.seed], [11, 12]);
    assert.ok(Buffer.from(built[0].bytes).equals(Buffer.from(built[1].bytes)), 'the same seed gave other bytes');
    assert.ok(!Buffer.from(built[0].bytes).equals(Buffer.from(built[2].bytes)), 'another seed gave the same bytes');
  });

  test('generateMap writes the map, its map.str and preview, and never replaces a file (key test)', async () => {
    const first = await call('bigfs_generateMap', { name: 'Gen', ...SMALL });
    const mapKey = 'file:/games/mymod/maps/Gen/Gen.map';
    const bytes = written.get(mapKey);

    assert.strictEqual(first.isError, false, first.text);
    assert.ok(bytes && parseMap(bytes).heights?.width === 160);
    assert.ok(written.has('file:/games/mymod/maps/Gen/map.str') && written.has('file:/games/mymod/maps/Gen/Gen_art.tga'));
    assert.match(first.text, /^Generated Gen into MyMod/);
    assert.match(first.text, /bigfs_inspectMap path=\/games\/mymod\/maps\/Gen\/Gen\.map/);

    const again = await call('bigfs_generateMap', { name: 'Gen', ...SMALL, seed: 99 });
    const dry = await call('bigfs_generateMap', { name: 'Gen', ...SMALL, dryRun: true });

    assert.strictEqual(again.isError, true);
    assert.match(again.text, /^Nothing written: \/games\/mymod\/maps\/Gen\/Gen\.map, \/games\/mymod\/maps\/Gen\/map\.str, \/games\/mymod\/maps\/Gen\/Gen_art\.tga are there already, and the tools never replace a file/);
    assert.match(dry.text, /^Dry run: nothing would be written\./);
    assert.strictEqual(written.get(mapKey), bytes);
    assert.strictEqual(built.length, 1);
  });

  test('generateMap adds the map to the map cache unless told not to, and says when the record was not written (key test)', async () => {
    const cacheChoices: boolean[] = [];
    const first = await call('bigfs_generateMap', { name: 'Listed', ...SMALL }, { cacheChoices, cacheWarning: 'The map was saved without a map cache entry: test' });
    const second = await call('bigfs_generateMap', { name: 'Unlisted', ...SMALL, addToMapCache: false }, { cacheChoices });

    assert.strictEqual(first.isError, false, first.text);
    assert.deepStrictEqual(cacheChoices, [true, false]);
    assert.match(first.text, /\nMap cache: The map was saved without a map cache entry: test\n/);
    assert.ok(!/Map cache:/.test(second.text), second.text);
  });

  test('generateMap refuses a map.str already there though the map is not', async () => {
    written.set('file:/games/mymod/maps/Lone/map.str', Buffer.from('kept'));

    const answer = await call('bigfs_generateMap', { name: 'Lone', ...SMALL });

    assert.strictEqual(answer.isError, true);
    assert.match(answer.text, /\/games\/mymod\/maps\/Lone\/map\.str is there already/);
    assert.strictEqual(written.has('file:/games/mymod/maps/Lone/Lone.map'), false);
  });

  test('generateMap refuses a name no map takes, an unknown preset, an option value and a size no map takes', async () => {
    const answers = await Promise.all([
      call('bigfs_generateMap', { name: 'bad/name', dryRun: true }),
      call('bigfs_generateMap', { name: 'Ok', preset: 'Nowhere', dryRun: true }),
      call('bigfs_generateMap', { name: 'Ok', archetype: 'riverValley', options: { layers: '9' }, dryRun: true }),
      call('bigfs_generateMap', { name: 'Ok', width: 100, height: 100, border: 40, dryRun: true }),
      call('bigfs_generateMap', { name: 'Ok', options: { colour: 'red' } }),
    ]);

    assert.match(answers[0].text, /^Dry run: nothing would be written\. "bad\/name" cannot name a map/);
    assert.match(answers[1].text, /No preset is called "Nowhere"\. The presets are: "1v1 Fords"/);
    assert.match(answers[2].text, /options\.layers takes auto, random or one of 1, 2, 3, 4 for riverValley, not "9"/);
    assert.match(answers[3].text, /A border of 40 leaves fewer than 40 playable cells a side/);
    assert.strictEqual(answers[4].isError, true);
    assert.match(answers[4].text, /"options.colour" is not an input of this tool/);
    assert.strictEqual(built.length, 0);
  });
});

class FakeUri {
  private constructor(
    readonly scheme: string,
    readonly path: string,
  ) {}

  get fsPath(): string {
    return this.path;
  }

  static file(fsPath: string): FakeUri {
    return new FakeUri('file', fsPath.replace(/\\/g, '/'));
  }

  static joinPath(base: FakeUri, ...parts: string[]): FakeUri {
    return new FakeUri(base.scheme, path.posix.join(base.path, ...parts));
  }

  toString(): string {
    return `${this.scheme}:${this.path}`;
  }
}

suite('Agent map tools: the services New Map writes through', () => {
  const disk = new Map<string, Uint8Array>();
  const fakeVscode = {
    Uri: FakeUri,
    workspace: {
      getConfiguration: () => ({ get: () => undefined }),
      fs: {
        stat: async (uri: FakeUri) => {
          if (!disk.has(uri.path)) {
            throw Object.assign(new Error('not there'), { code: 'FileNotFound' });
          }
          return { size: disk.get(uri.path)!.length };
        },
        readFile: async (uri: FakeUri) => {
          const bytes = disk.get(uri.path);

          if (!bytes) {
            throw Object.assign(new Error('not there'), { code: 'FileNotFound' });
          }
          return bytes;
        },
        writeFile: async (uri: FakeUri, bytes: Uint8Array) => void disk.set(uri.path, bytes),
        createDirectory: async () => undefined,
      },
    },
    window: { showErrorMessage: async () => undefined },
  };
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { createMapToolServices } = requireWithVscode(
    fakeVscode,
    () => require('../../services/agentTools/createMapToolServices') as typeof import('../../services/agentTools/createMapToolServices'),
  );
  /* eslint-enable @typescript-eslint/no-require-imports */
  const services = createMapToolServices({
    archives: { isReadOnlyUri: (uri: FakeUri) => uri.path.startsWith('/game/') } as never,
    gameView: {} as never,
    mapReaders: {} as never,
  });
  const map = parseMap(TEST_MAP);

  setup(() => disk.clear());

  test('plans New Map\'s paths below a mod folder, and below a folder named maps', async () => {
    const plain = await services.planNewMap({ kind: 'folder', fsPath: '/mod' }, 'Test');
    const maps = await services.planNewMap({ kind: 'folder', fsPath: '/mod/Maps' }, 'Test');

    assert.deepStrictEqual(plain.files.map((file) => file.path), ['/mod/maps/Test/Test.map', '/mod/maps/Test/map.str', '/mod/maps/Test/Test_art.tga']);
    assert.deepStrictEqual(maps.files.map((file) => file.path), ['/mod/Maps/Test/Test.map', '/mod/Maps/Test/map.str', '/mod/Maps/Test/Test_art.tga']);
  });

  test('refuses a folder of a game install and finds a file there already', async () => {
    disk.set('/mod/maps/Test/map.str', Buffer.from('kept'));

    const install = await services.planNewMap({ kind: 'folder', fsPath: '/game/data' }, 'Test');
    const held = await services.planNewMap({ kind: 'folder', fsPath: '/mod' }, 'Test');

    assert.match(install.refusal ?? '', /part of a game install/);
    assert.deepStrictEqual(held.files.map((file) => file.exists), [false, true, false]);
  });

  test('writes a new map and never over a map there (key test)', async () => {
    const files = { name: 'Test', bytes: TEST_MAP, map, hasPreview: false };

    assert.deepStrictEqual(await services.writeNewMap({ kind: 'folder', fsPath: '/mod' }, files, { addToMapCache: false }), { address: '/mod/maps/Test/Test.map', cacheWarning: undefined });
    disk.set('/mod/maps/Test/Test.map', Buffer.from('kept'));
    assert.strictEqual(await services.writeNewMap({ kind: 'folder', fsPath: '/mod' }, files, { addToMapCache: false }), undefined);
    assert.strictEqual(Buffer.from(disk.get('/mod/maps/Test/Test.map')!).toString(), 'kept');
  });
});
