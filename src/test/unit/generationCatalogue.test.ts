import './provideRetailUsage';
import * as assert from 'assert';
import { measureTextureColours } from '../../game/mapgen/catalogue/measureTextureColour';
import { encodeTga } from '../../formats/texture/textureEncode';
import { buildCatalogue, queryObjects, queryTextures, type Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import { CATALOGUE_BIOMES } from '../../game/mapgen/catalogue/catalogueModel';
import { classifyObject } from '../../game/mapgen/catalogue/classifyObject';
import { classifyTexture } from '../../game/mapgen/catalogue/classifyTexture';
import { readTemplateFacts, readTerrainFacts, type TemplateFacts } from '../../game/mapgen/catalogue/readTemplateFacts';
import { fromTemplateFactsRow, toTemplateFactsRow } from '../../game/mapgen/catalogue/shippedFacts';
import { getShippedCatalogue } from '../../game/mapgen/catalogue/shippedCatalogue';
import { fromTemplateRow, fromTextureRow, labelMapBiome, toTemplateRow, toTextureRow, type RetailUsage, type TemplateUsage, type TextureUsage } from '../../game/mapgen/catalogue/surveyCatalogueUsage';
import { MAX_NAME_LENGTH, MAX_USER_ENTRIES, USER_CATALOGUE_VERSION, mergeUserCatalogue, readUserCatalogue, toStoredUserCatalogue } from '../../game/mapgen/catalogue/userCatalogue';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { readRetailUsageFile } from '../../node/readRetailUsageFile';
import { requireWithVscode } from './requireWithVscode';

const USER_CATALOGUE_KEY = 'bigfs.map.generationCatalogue';

/* eslint-disable @typescript-eslint/no-require-imports */
const loadFeature = (vscode: unknown) =>
  requireWithVscode(vscode, () => {
    (require('../../game/mapgen/catalogue/retailUsageTable') as typeof import('../../game/mapgen/catalogue/retailUsageTable')).provideRetailUsageTable(() =>
      readRetailUsageFile(process.cwd()),
    );
    return {
      ...(require('../../game/mapgen/catalogue/readLoadOrderCatalogue') as typeof import('../../game/mapgen/catalogue/readLoadOrderCatalogue')),
      ...(require('../../features/map/generationCatalogue') as typeof import('../../features/map/generationCatalogue')),
    };
  });
const { createCatalogueCache, readLoadOrderCatalogue } = loadFeature({});
/* eslint-enable @typescript-eslint/no-require-imports */

const textureUsage = (biome: string, overrides: Partial<TextureUsage> = {}): TextureUsage => ({
  maps: 4,
  biomes: CATALOGUE_BIOMES.map((each) => (each === biome ? 1 : 0)),
  slope: [0.9, 0.1, 0, 0],
  wet: 0,
  shore: 0,
  underTree: 0,
  base: 0,
  high: 0,
  ford: 0,
  frequency: CATALOGUE_BIOMES.map((each) => (each === biome ? 0.1 : 0)),
  ...overrides,
});

const templateUsage = (biome: string, overrides: Partial<TemplateUsage> = {}): TemplateUsage => ({
  maps: 5,
  count: 40,
  biomes: CATALOGUE_BIOMES.map((each) => (each === biome ? 1 : 0)),
  frequency: CATALOGUE_BIOMES.map((each) => (each === biome ? 20 : 0)),
  inWater: 0,
  waterEdge: 0,
  ford: 0,
  cliffFoot: 0,
  forest: 0,
  forestEdge: 0,
  base: 0,
  open: 1,
  slope: 0.05,
  under: [['GrassTest01', 0.8]],
  spacing: 40,
  group: [3, 9],
  ...overrides,
});

const facts = (name: string, overrides: Partial<TemplateFacts> = {}): TemplateFacts => ({ name, kindOf: [], draws: [], behaviors: [], isHarvestable: false, ...overrides });

const EMPTY_USAGE: RetailUsage = { maps: CATALOGUE_BIOMES.map(() => 0), textures: {}, templates: {} };

suite('Generation catalogue', () => {
  test('a terrain type takes its type from its Class, refined by its name and where the maps lay it (key test)', () => {
    const grass = classifyTexture({ name: 'GrassTest01', terrain: { name: 'GrassTest01', classType: 'grass', regions: ['edoras'] }, usage: textureUsage('dry') });

    assert.strictEqual(grass.type, 'grass');
    assert.strictEqual(grass.biomes.dry, 1);
    assert.ok(grass.isUsable && grass.confidence >= 0.7);
    assert.deepStrictEqual(
      grass.evidence.map((each) => each.source),
      ['ini', 'ini', 'retail'],
    );
    assert.strictEqual(classifyTexture({ name: 'SandBank01', terrain: { name: 'SandBank01', classType: 'dirt', regions: [] } }).type, 'sand');
    assert.strictEqual(classifyTexture({ name: 'DirtTest02', terrain: { name: 'DirtTest02', classType: 'dirt', regions: [] }, usage: textureUsage('temperate', { wet: 0.8 }) }).type, 'riverbed');
    assert.strictEqual(classifyTexture({ name: 'DirtTest03', terrain: { name: 'DirtTest03', classType: 'dirt', regions: [] }, usage: textureUsage('temperate', { wet: 0.8, ford: 0.6 }) }).type, 'ford');
    assert.ok(classifyTexture({ name: 'CliffTest01', terrain: { name: 'CliffTest01', classType: 'cliff', regions: [] }, usage: textureUsage('dry') }).slope[0] >= 0.35);
  });

  test('a modded terrain type with no map use is classified by its Class and its colour, and a nameless misc one is left out', () => {
    const snowy = classifyTexture({ name: 'ModGround01', terrain: { name: 'ModGround01', classType: 'grass', regions: [] }, colour: [235, 238, 240] });
    const misc = classifyTexture({ name: 'ModThing01', terrain: { name: 'ModThing01', classType: 'misc', regions: [] } });

    assert.ok(snowy.isUsable);
    assert.strictEqual(snowy.biomes.snow, 1);
    assert.ok(snowy.evidence.some((each) => each.source === 'colour'));
    assert.strictEqual(misc.type, 'special');
    assert.strictEqual(misc.isUsable, false);
  });

  test('a template takes its type from its draw module, KindOf, behaviours and sorting', () => {
    const tree = classifyObject({ name: 'ModOak01', template: facts('ModOak01', { draws: ['W3DTreeDraw'], kindOf: ['TREE'], isHarvestable: true, model: 'MOak' }) });
    const shrub = classifyObject({ name: 'ModBush01', template: facts('ModBush01', { draws: ['W3DTreeDraw'], kindOf: ['SHRUB'] }) });
    const deer = classifyObject({ name: 'ModDeer', template: facts('ModDeer', { behaviors: ['AnimalAIUpdate'] }) });
    const fish = classifyObject({ name: 'ModFish', template: facts('ModFish', { behaviors: ['AnimalAIUpdate'] }) });
    const lair = classifyObject({ name: 'ModWolfLair', template: facts('ModWolfLair', { kindOf: ['STRUCTURE'], behaviors: ['SpawnBehavior'], side: 'Neutral' }) });
    const barracks = classifyObject({ name: 'ModBarracks', template: facts('ModBarracks', { kindOf: ['STRUCTURE'], side: 'Men' }) });
    const flag = classifyObject({ name: 'ModFlag', template: facts('ModFlag', { kindOf: ['CAPTUREFLAG'] }) });
    const inn = classifyObject({ name: 'ModInn', template: facts('ModInn', { kindOf: ['STRUCTURE', 'CAPTURABLE', 'LINKED_TO_FLAG'], side: 'Neutral', model: 'modinn' }) });
    const farmProxy = classifyObject({ name: 'ModFarmInterface', template: facts('ModFarmInterface', { kindOf: ['STRUCTURE', 'CAPTURABLE', 'ECONOMY_STRUCTURE'], side: 'Neutral' }) });
    const hidden = classifyObject({ name: 'ModHiddenInn', template: facts('ModHiddenInn', { kindOf: ['STRUCTURE', 'LINKED_TO_FLAG'], side: 'Neutral' }) });
    const humming = classifyObject({ name: 'ModHumRock', template: facts('ModHumRock', { draws: ['W3DScriptedModelDraw'], soundAmbient: 'Hum', editorSorting: 'MISC_NATURAL' }) });

    assert.deepStrictEqual([tree.type, tree.subtype, tree.buffer, tree.isHarvestable, tree.model, tree.isUsable], ['tree', 'broadleaf', 'tree', true, 'moak', true]);
    assert.deepStrictEqual([shrub.type, shrub.buffer], ['shrub', 'shrub']);
    assert.strictEqual(deer.type, 'critter');
    assert.strictEqual(fish.type, 'waterLife');
    assert.strictEqual(lair.type, 'lair');
    assert.deepStrictEqual([barracks.type, barracks.isUsable], ['structure', false]);
    assert.strictEqual(flag.type, 'flag');
    assert.strictEqual(inn.type, 'capture');
    assert.strictEqual(hidden.type, 'structure', 'a building that draws nothing leaves its flag alone on the map');
    assert.strictEqual(farmProxy.type, 'structure', 'no building of its own to capture');
    assert.strictEqual(humming.type, 'rock');
  });

  test('where the maps place a template refines it: a shrub in the water is a reed, a rock at cliff feet scree', () => {
    const reed = classifyObject({ name: 'ModShrub02', template: facts('ModShrub02', { draws: ['W3DTreeDraw'], kindOf: ['SHRUB'] }), usage: templateUsage('temperate', { inWater: 0.4, waterEdge: 0.4, open: 0 }) });
    const scree = classifyObject({ name: 'ModRock07', template: facts('ModRock07', { editorSorting: 'MISC_NATURAL' }), usage: templateUsage('alpine', { cliffFoot: 0.7, open: 0.3 }) });

    assert.deepStrictEqual([reed.type, reed.situations.includes('inWater'), reed.biomes.temperate], ['reed', true, 1]);
    assert.strictEqual(scree.type, 'cliffRock');
    assert.deepStrictEqual(scree.cluster, { group: [3, 9], spacing: 40 });
  });

  test('a template inherits what its parent sets along its lineage, its own fields first and the modules of both', async () => {
    const definitions: Record<string, string[]> = {
      generictree: ['Object GenericTree', '  Draw = W3DTreeDraw ModuleTag_01', '    ModelName = PTGeneric', '  End', '  KindOf = SHRUBBERY TREE_KINDS', '  IsHarvestable = Yes', 'End'],
      modpine: ['ObjectReskin ModPine GenericTree', '  Draw = W3DTreeDraw ModuleTag_01', '    ModelName = PTPine', '  End', '  EditorSorting = SHRUBBERY'],
    };
    const [pine] = await readTemplateFacts(['ModPine'], async (name) => definitions[name.toLowerCase()], (name) => (name === 'TREE_KINDS' ? 'TREE IMMOBILE' : undefined));

    assert.deepStrictEqual(pine.kindOf, ['SHRUBBERY', 'TREE', 'IMMOBILE']);
    assert.strictEqual(pine.isHarvestable, true);
    assert.strictEqual(pine.model, 'PTPine');
    assert.strictEqual(pine.editorSorting, 'SHRUBBERY');
    assert.deepStrictEqual(readTerrainFacts('GrassTest01', ['  Texture = TGrassTest01.tga', "  Class = Type Grass NEXT Region Edoras NEXT Region Helm's_Deep"]), {
      name: 'GrassTest01',
      texture: 'TGrassTest01.tga',
      classType: 'grass',
      regions: ['edoras', "helm's_deep"],
    });
  });

  test('the usage and facts rows the source stores read back as written', () => {
    const texture = textureUsage('snow', { wet: 0.25, ford: 0.1 });
    const template = templateUsage('woodland', { spacing: undefined });
    const tree = facts('ModTree', { draws: ['W3DTreeDraw', 'W3DScriptedModelDraw'], kindOf: ['TREE', 'SELECTABLE'], behaviors: ['FlammableUpdate'], isHarvestable: true });

    assert.deepStrictEqual(fromTextureRow(toTextureRow(texture)), texture);
    assert.deepStrictEqual(fromTemplateRow(toTemplateRow(template)), template);
    assert.strictEqual(fromTextureRow([1, 2]), undefined);
    assert.deepStrictEqual(fromTemplateFactsRow('ModTree', toTemplateFactsRow(tree)).draws, ['W3DTreeDraw', 'Other']);
    assert.deepStrictEqual(fromTemplateFactsRow('ModTree', toTemplateFactsRow(tree)).kindOf, ['TREE']);
  });

  test('a map is put in a biome by its ground: snow, dark ash, green or woodland ground, warm dry ground', () => {
    const ground = { snow: 0, waste: 0, wood: 0, colour: [99, 91, 55] as [number, number, number], treesPer1000: 2 };

    assert.strictEqual(labelMapBiome({ ...ground, snow: 0.6 }), 'snow');
    assert.strictEqual(labelMapBiome({ ...ground, snow: 0.05 }), 'alpine');
    assert.strictEqual(labelMapBiome({ ...ground, waste: 0.8 }), 'wasteland');
    assert.strictEqual(labelMapBiome({ ...ground, waste: 0.8, treesPer1000: 4 }), 'temperate');
    assert.strictEqual(labelMapBiome(ground), 'temperate');
    assert.strictEqual(labelMapBiome({ ...ground, wood: 0.8 }), 'woodland');
    assert.strictEqual(labelMapBiome({ ...ground, colour: [125, 104, 58] }), 'dry');
  });

  test('the catalogue is read once per load-order key; a new revision reads it again and a failed read is not kept', async () => {
    const cache = createCatalogueCache();
    let reads = 0;
    const read = async (): Promise<Catalogue> => ({ textures: [], objects: [{ ...classifyObject({ name: `T${++reads}` }) }] });
    const first = await cache.get('1|maps/a', read);

    assert.strictEqual(await cache.get('1|maps/a', read), first);
    assert.notStrictEqual(await cache.get('2|maps/a', read), first);
    assert.strictEqual(reads, 2);
    await assert.rejects(cache.get('3|maps/a', () => Promise.reject(new Error('unreadable'))));
    await cache.get('3|maps/a', read);
    assert.strictEqual(reads, 3);
  });

  test('a mottled texture is told from an even one of the same average by its two tones', () => {
    const paint = (shadeAt: (x: number, y: number) => number) =>
      encodeTga({ width: 64, height: 64, pixels: Uint8Array.from({ length: 64 * 64 * 4 }, (_, at) => (at % 4 === 3 ? 255 : shadeAt((at >> 2) % 64, at >> 8))) }, true);
    const mottled = measureTextureColours(paint((x) => (x < 32 ? 60 : 180)))!;
    const even = measureTextureColours(paint((x, y) => ((x + y) % 2 ? 60 : 180)))!;

    assert.deepStrictEqual([mottled.colour, even.colour], [[120, 120, 120], [120, 120, 120]]);
    assert.deepStrictEqual(mottled.tones, [[60, 60, 60], [180, 180, 180]]);
    assert.deepStrictEqual(even.tones, [[120, 120, 120], [120, 120, 120]]);
  });

  test('a load order is read into a catalogue: its terrain types with their textures\' colours and its templates along their lineage', async () => {
    const white = encodeTga({ width: 16, height: 16, pixels: new Uint8Array(16 * 16 * 4).fill(240) }, true);
    const catalogue = await readLoadOrderCatalogue({
      listTerrainTypes: () => ['ModSnow01'],
      readTerrainBlock: async () => ['  Texture = TModSnow01.tga', '  Class = Type Grass'],
      readFile: async (path) => (path === 'tmodsnow01.tga' ? white : undefined),
      listTemplates: () => ['ModPine', 'Missing'],
      readDefinition: async (name) => (name === 'ModPine' ? ['Object ModPine', '  Draw = W3DTreeDraw ModuleTag_01', '  End', '  KindOf = TREE', '  IsHarvestable = Yes'] : undefined),
      findMacro: () => undefined,
    });

    assert.deepStrictEqual(catalogue.textures[0].colour, [240, 240, 240]);
    assert.deepStrictEqual(catalogue.textures[0].tones, [[240, 240, 240], [240, 240, 240]]);
    assert.strictEqual(catalogue.textures[0].biomes.snow, 1);
    assert.deepStrictEqual(
      catalogue.objects.map((entry) => [entry.name, entry.type, entry.isHarvestable]),
      [['ModPine', 'tree', true]],
    );
  });

  test('the user\'s list merges over the catalogue: an addition laid with its type, biomes and weight, an exclusion not laid, a missing one named', () => {
    const catalogue = buildCatalogue({
      textures: [{ name: 'GrassTest01', classType: 'grass', regions: [] }],
      templates: [facts('ModOak01', { draws: ['W3DTreeDraw'], kindOf: ['TREE'] }), facts('ModCrate', { editorSorting: 'MISC_MAN_MADE' }), facts('ModRock', { editorSorting: 'MISC_NATURAL' })],
      usage: { ...EMPTY_USAGE, templates: { modoak01: templateUsage('temperate') } },
    });
    const { catalogue: user } = readUserCatalogue({
      version: 1,
      additions: [
        { kind: 'object', name: 'ModCrate', type: 'ruin', biomes: ['dry'], situations: ['nearPath'], weight: 2 },
        { kind: 'object', name: 'NotHere', type: 'rock', biomes: ['dry'], situations: [], weight: 1 },
      ],
      exclusions: [{ kind: 'object', name: 'modoak01' }],
    });
    const merged = mergeUserCatalogue(catalogue, user);

    assert.strictEqual(queryObjects(catalogue, { types: ['tree'], biome: 'temperate' }).length, 1);
    assert.deepStrictEqual(queryObjects(merged, { types: ['tree'] }), []);
    const [crate] = queryObjects(merged, { types: ['ruin'], biome: 'dry', situation: 'nearPath' });

    assert.strictEqual(crate.name, 'ModCrate');
    assert.deepStrictEqual(crate.biomes, { dry: 1 });
    assert.strictEqual(crate.evidence[0].source, 'user');
    assert.deepStrictEqual(merged.missing, ['NotHere']);
    const rock = queryObjects(merged, { types: ['rock'], isAll: true }).find((entry) => entry.name === 'ModRock')!;

    assert.strictEqual(rock.evidence[0].source, 'ini');
    assert.strictEqual(queryTextures(merged, { types: ['grass'], isAll: true }).length, 1);
  });

  test('a stored list reads as untrusted, the first bare-array form migrating and a newer one flagged so it is not cut short', () => {
    const legacy = readUserCatalogue([{ kind: 'texture', name: 'GrassTest01', type: 'meadow', biomes: ['temperate', 'nowhere'], weight: 99 }, { kind: 'object', name: 'x', type: 'dragon' }, 'junk']);

    assert.deepStrictEqual(legacy.catalogue.additions, [{ kind: 'texture', name: 'GrassTest01', type: 'meadow', biomes: ['temperate'], situations: [], weight: 10 }]);
    assert.strictEqual(legacy.skipped, 2);
    assert.strictEqual(legacy.isNewer, false);
    assert.strictEqual(toStoredUserCatalogue(legacy.catalogue).version, USER_CATALOGUE_VERSION);
    assert.strictEqual(readUserCatalogue({ version: USER_CATALOGUE_VERSION + 1, additions: [], exclusions: [], tags: [] }).isNewer, true);
    assert.deepStrictEqual(readUserCatalogue('junk').catalogue, { additions: [], exclusions: [] });
    const twice = readUserCatalogue({ version: 1, exclusions: [{ kind: 'object', name: 'A' }, { kind: 'object', name: 'a' }] });

    assert.strictEqual(twice.catalogue.exclusions.length, 1);
  });

  test('the shipped catalogue gives every biome a grass family, cliffs and harvestable trees; snow only to the snowy biomes', () => {
    const shipped = getShippedCatalogue();
    const sets = resolveGroundSets([...CATALOGUE_BIOMES]);
    const objects = getShippedObjectSets([...CATALOGUE_BIOMES]);

    assert.ok(shipped.textures.length > 500 && shipped.objects.length > 300);
    for (const set of sets) {
      assert.ok(set.grass.length >= 2, `${set.id} grass ${set.grass.length}`);
      assert.ok(set.cliff.length >= 3, `${set.id} cliffs`);
      assert.strictEqual(set.snow.length > 0, set.id === 'alpine', set.id);
    }
    for (const set of objects.sets) {
      assert.ok(set.tree.filter((each) => each.isHarvestable).length >= 4, `${set.id} trees`);
      assert.ok(set.rock.length >= 2 && set.undergrowth.length >= 3, set.id);
    }
    assert.ok(objects.shared.farm && objects.shared.flag && objects.shared.fish);
  });
});

const createMemento = (initial?: unknown) => {
  const held = new Map<string, unknown>(initial === undefined ? [] : [[USER_CATALOGUE_KEY, initial]]);

  return { get: <T>(key: string) => held.get(key) as T | undefined, update: async (key: string, value: unknown) => void held.set(key, value), keys: () => [...held.keys()] };
};

const file = { size: 0, text: '', picked: true };
const pickedUri = { path: '/lists/mine.json' };

/* eslint-disable @typescript-eslint/no-require-imports */
const userLists = loadFeature({
  window: { showOpenDialog: async () => (file.picked ? [pickedUri] : undefined) },
  workspace: { fs: { stat: async () => ({ size: file.size }), readFile: async () => new TextEncoder().encode(file.text) } },
});
/* eslint-enable @typescript-eslint/no-require-imports */

const importFile = (text: string, state: ReturnType<typeof createMemento>, notices: string[] = []) => {
  Object.assign(file, { size: Buffer.byteLength(text), text, picked: true });
  return userLists.importUserCatalogue(state as never, (message) => notices.push(message));
};

const texture = (name: string) => ({ kind: 'texture', name, type: 'meadow' });

suite('Generation list as untrusted input', () => {
  test('a stored list from a newer bigFS is not saved over (key test)', async () => {
    const state = createMemento({ version: USER_CATALOGUE_VERSION + 1, additions: [texture('Kept')], exclusions: [] });

    await assert.rejects(() => userLists.storeUserCatalogue(state as never, { additions: [texture('New')], exclusions: [] }), /newer bigFS/);
    assert.deepStrictEqual(
      (state.get(USER_CATALOGUE_KEY) as { additions: { name: string }[] }).additions.map((each) => each.name),
      ['Kept'],
    );
  });

  test('a list holds at most MAX_USER_ENTRIES of each, and says how many it cut', () => {
    const many = Array.from({ length: MAX_USER_ENTRIES + 7 }, (_, at) => texture(`T${at}`));
    const read = readUserCatalogue({ version: 1, additions: many, exclusions: many.map(({ kind, name }) => ({ kind, name })) });

    assert.strictEqual(read.catalogue.additions.length, MAX_USER_ENTRIES);
    assert.strictEqual(read.catalogue.exclusions.length, MAX_USER_ENTRIES);
    assert.strictEqual(read.capped, 14);
    assert.strictEqual(read.skipped, 0);
  });

  test('a name that is empty, too long, spaced or quoted is rejected, and a bad subtype dropped', () => {
    const read = (name: unknown, extra = {}) => readUserCatalogue([{ ...texture('x'), name, ...extra }]);

    assert.strictEqual(read('A'.repeat(MAX_NAME_LENGTH)).catalogue.additions.length, 1);
    for (const bad of ['A'.repeat(MAX_NAME_LENGTH + 1), '', '   ', 'two words', 'say"hi"', 7, undefined]) {
      assert.strictEqual(read(bad).catalogue.additions.length, 0, String(bad));
      assert.strictEqual(read(bad).skipped, 1, String(bad));
    }
    assert.strictEqual(read('Fine', { subtype: 'oak' }).catalogue.additions[0].subtype, 'oak');
    for (const bad of ['has space', 'a-b', 'x'.repeat(41), 5]) {
      assert.strictEqual(read('Fine', { subtype: bad }).catalogue.additions[0].subtype, undefined, String(bad));
    }
  });

  test('an import larger than MAX_IMPORT_BYTES is refused before it is read, and a file that is not JSON says so', async () => {
    const state = createMemento();

    Object.assign(file, { size: 512 * 1024 + 1, text: '{}', picked: true });
    await assert.rejects(() => userLists.importUserCatalogue(state as never), /read up to 512 KB/);
    await assert.rejects(() => importFile('{ not json', state), /mine\.json is not JSON/);
    assert.deepStrictEqual(state.keys(), []);
    file.picked = false;
    assert.strictEqual(await userLists.importUserCatalogue(state as never), undefined);
  });

  test('an import from a newer bigFS is refused, and an import reports what it skipped and cut', async () => {
    const state = createMemento();

    await assert.rejects(() => importFile(JSON.stringify({ version: USER_CATALOGUE_VERSION + 1, additions: [texture('A')], exclusions: [] }), state), /newer bigFS/);
    assert.deepStrictEqual(state.keys(), []);

    const notices: string[] = [];
    const many = Array.from({ length: MAX_USER_ENTRIES + 2 }, (_, at) => texture(`T${at}`));
    const list = await importFile(JSON.stringify({ version: 1, additions: [...many, { kind: 'dragon' }], exclusions: [] }), state, notices);

    assert.strictEqual(list?.additions.length, MAX_USER_ENTRIES);
    assert.strictEqual(notices.length, 1);
    assert.match(notices[0], /1 entry of mine\.json did not read/);
    assert.match(notices[0], new RegExp(`2 entries were left out for a list holds ${MAX_USER_ENTRIES}`));
  });
});
