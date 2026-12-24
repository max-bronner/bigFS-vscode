import './provideRetailUsage';
import * as assert from 'assert';
import { DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { readTextureClassList } from '../../formats/map/mapTextureClasses';
import { provideRetailUsageTable } from '../../game/mapgen/catalogue/retailUsageTable';
import { getShippedCatalogue } from '../../game/mapgen/catalogue/shippedCatalogue';
import { mergeUserCatalogue } from '../../game/mapgen/catalogue/userCatalogue';
import type { GeneratorPreview } from '../../game/mapgen/generatorBackend';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { getWorldBudget } from '../../game/mapgen/world/populateWorld';
import { ARCHETYPES } from '../../game/mapgen/archetypes/listArchetypes';
import { PANEL_GENERATOR, generatePanelTerrain, pickArchetype, readPanelSettings, resolvePanelSettings, type PanelSettings } from '../../game/mapgen/panelGenerator';
import { DEFAULT_PLAN_RULES, planAnchors } from '../../game/mapgen/plan/planMap';
import { OPTION_FIELDS, getOptionChoice, readChoiceValue, setOptionChoice, toChoiceValue } from '../../game/mapgen/optionFields';
import { BUILT_IN_PRESETS, applyPreset, deletePreset, readStoredPresets, savePreset } from '../../game/mapgen/generatorPresets';
import { readRetailUsageFile } from '../../node/readRetailUsageFile';
import type { PreviewReply, PreviewWorkerMessage } from '../../webview/map/generator/generatorProtocol';
import { servePreviews } from '../../webview/map/generator/previewRun';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';

const read = (value: object): PanelSettings => {
  const settings = readPanelSettings({ width: 240, height: 240, border: 30, players: 2, seed: 5, archetype: 'riverValley', ...value });

  assert.ok(!('refusal' in settings), 'refusal' in settings ? settings.refusal : '');
  return settings;
};

const OBJECTS = getShippedObjectSets(['temperate']);
const BUDGET = getWorldBudget(DEFAULT_OBJECT_LIMITS);

suite('Map generator in the Create panel', function () {
  this.timeout(60_000);

  test('reads the panel settings: the size refused, Random kept, the symmetry a choice, the biomes bounded and snow making it snowy', () => {
    assert.ok('refusal' in readPanelSettings({ width: 20, height: 20, border: 30 }));
    const settings = read({ archetype: 'random', symmetry: { mode: 'set', value: 'mirror' }, biomes: ['snow', 'nothing', 'snow', 'alpine'] });

    assert.strictEqual(settings.archetype, 'random');
    assert.deepStrictEqual(settings.symmetry, { mode: 'set', value: 'mirror' });
    assert.deepStrictEqual(settings.biomes, ['snow', 'alpine']);
    assert.strictEqual(settings.weather, 1);
    assert.deepStrictEqual(read({ symmetry: 'mirror' as never }).symmetry, { mode: 'auto' });
  });

  test('a map is not symmetric unless asked: Auto copies nothing and free starts stand unevenly, far enough apart (key test)', () => {
    const spreads = Array.from({ length: 12 }, (_, seed) => {
      const settings = resolvePanelSettings(read({ archetype: 'openSteppe', players: 4, layout: 'free', width: 450, height: 450, seed }));
      const anchors = planAnchors(settings, DEFAULT_PLAN_RULES);
      const nearest = anchors.starts.map(([x, y], at) => Math.min(...anchors.starts.filter((_, other) => other !== at).map(([ox, oy]) => Math.hypot(x - ox, y - oy))));

      assert.deepStrictEqual([settings.symmetry, settings.layout, anchors.imageKind], ['none', 'free', 'none']);
      assert.ok(Math.min(...nearest) >= 900, `seed ${seed}: starts ${Math.min(...nearest)} apart`);
      return Math.max(...nearest) / Math.min(...nearest);
    });

    assert.ok(spreads.filter((spread) => spread > 1.1).length >= 8, `nearest distances vary by ${spreads.map((spread) => spread.toFixed(2)).join(', ')}`);
    assert.strictEqual(resolvePanelSettings(read({ players: 4, layout: 'free', symmetry: { mode: 'set', value: 'rotational' } })).symmetry, 'rotational');
  });

  test('a map past 700 a side is read at its size and planned at it, up to the 1500 cap (key test)', () => {
    const settings = read({ width: 1500, height: 1500 });
    const plan = PANEL_GENERATOR.previewPlan!({ id: 1, settings, rules: DEFAULT_GENERATOR_RULES });

    assert.deepStrictEqual([settings.width, settings.height, plan.width, plan.height, plan.plan.labels.length], [1500, 1500, 1500, 1500, 1500 * 1500]);
    assert.strictEqual(plan.starts.length, 2);
    assert.match(String((readPanelSettings({ width: 1501, height: 1501, border: 30 }) as { refusal?: string }).refusal), /1500/);
  });

  test('a Random map type fits the player count and the same seed picks the same type', () => {
    for (let seed = 0; seed < 40; seed++) {
      const id = pickArchetype({ archetype: 'random', players: 8, seed });
      const [low, high] = ARCHETYPES.find((each) => each.id === id)!.players;

      assert.ok(8 >= low && 8 <= high, `${id} for 8 players`);
      assert.strictEqual(pickArchetype({ archetype: 'random', players: 8, seed }), id);
    }
    assert.strictEqual(pickArchetype({ archetype: 'lakeBasin', players: 2, seed: 1 }), 'lakeBasin');
  });

  test("the preview draws the plan, and its farm spots and counts are the generator's farm room (key test)", () => {
    const settings = read({});
    const preview = PANEL_GENERATOR.preview({ id: 3, settings, rules: DEFAULT_GENERATOR_RULES, world: { objects: OBJECTS, budget: BUDGET } });
    const terrain = generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false });

    assert.strictEqual(preview.id, 3);
    assert.ok(preview.plan);
    assert.strictEqual(preview.plan.labels.length, settings.width * settings.height);
    assert.strictEqual(preview.plan.roles.length, terrain.plan.graph.regions.length);
    assert.ok(preview.plan.routes.length > 0);
    assert.ok(preview.plan.rims.some((rim) => rim > 0), 'rims along the region edges');
    assert.strictEqual(preview.farmSpots.xs.length, terrain.farmRoom.spots.length);
    assert.deepStrictEqual([...preview.farmSpots.xs], terrain.farmRoom.spots.map((spot) => Math.fround(spot.point[0])));
    assert.deepStrictEqual(preview.farmCounts, terrain.farmRoom.capacity);
    assert.ok(preview.objects.xs.length > 0);
    assert.match(preview.report, /River valley · seed 5/);
  });

  test("the plan alone is the first candidate's plan, with its starts", () => {
    const settings = read({ archetype: 'openSteppe' });
    const plan = PANEL_GENERATOR.previewPlan!({ id: 1, settings, rules: DEFAULT_GENERATOR_RULES });
    const first = generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false, candidate: 0 });

    assert.ok(plan.plan.labels.every((label, at) => label === first.plan.graph.labels[at]));
    assert.deepStrictEqual(plan.starts, first.plan.anchors.starts);
  });

  test("the build paints from the catalogue it is given, so the user's exclusions are left out (key test)", () => {
    const settings = read({ seed: 1 });
    const shipped = getShippedCatalogue();
    const grass = resolveGroundSets(['temperate'], undefined, shipped)[0].grass[0][0];
    const merged = mergeUserCatalogue(shipped, { additions: [], exclusions: [{ kind: 'texture', name: grass }] });
    const build = (catalogue: typeof merged) =>
      PANEL_GENERATOR.build(settings, {
        mapName: 'Map:Test',
        rules: DEFAULT_GENERATOR_RULES,
        classWidths: new Map(),
        hasType: () => true,
        factions: [],
        factionSides: new Map(),
        objects: OBJECTS,
        budget: BUDGET,
        catalogue,
        now: () => 0,
      });
    const classesOf = (built: ReturnType<typeof build>) => readTextureClassList(getMapTerrain(built.map).blend!.tail).classes.map((each) => each.name.toLowerCase());

    assert.ok(PANEL_GENERATOR.listTerrainTypes(settings).includes(grass));
    assert.ok(!PANEL_GENERATOR.listTerrainTypes(settings, merged).includes(grass));
    assert.ok(!classesOf(build(merged)).includes(grass.toLowerCase()));
  });

  test('the preview worker takes the usage table first and answers with the plan, then the preview (key test)', () => {
    const replies: PreviewReply[] = [];
    const scope = { onmessage: null as ((event: MessageEvent<PreviewWorkerMessage>) => void) | null, postMessage: (message: PreviewReply) => replies.push(message) };
    const post = (data: PreviewWorkerMessage) => scope.onmessage!({ data } as MessageEvent<PreviewWorkerMessage>);

    provideRetailUsageTable(() => {
      throw new Error("The shipped maps' usage table has no source");
    });
    servePreviews(scope);
    post({ kind: 'lists', table: readRetailUsageFile(process.cwd()) });
    post({ id: 9, settings: read({ archetype: 'openSteppe', seed: 2 }), rules: DEFAULT_GENERATOR_RULES, world: { objects: OBJECTS, budget: BUDGET } });

    assert.strictEqual(replies.length, 2, JSON.stringify(replies.map((reply) => ('error' in reply ? reply.error : reply.id))));
    assert.ok('stage' in replies[0] && replies[0].stage === 'plan');
    assert.ok((replies[1] as GeneratorPreview).objects.xs.length > 0);
    provideRetailUsageTable(() => readRetailUsageFile(process.cwd()));
  });

  test('an option choice writes into a select value and reads back, and every option sets its own setting', () => {
    for (const choice of [{ mode: 'auto' }, { mode: 'random' }, { mode: 'set', value: 3 }, { mode: 'set', value: 'mirror' }, { mode: 'set', value: false }] as const) {
      assert.deepStrictEqual(readChoiceValue(toChoiceValue(choice)), choice);
    }
    assert.deepStrictEqual(readChoiceValue('set:{bad'), { mode: 'auto' });

    let settings = read({ archetype: 'coastAndIsles' });

    for (const field of OPTION_FIELDS) {
      const [first] = field.listValues(settings.archetype);

      settings = setOptionChoice(settings, field.key, { mode: 'set', value: first.value });
      assert.deepStrictEqual(getOptionChoice(settings, field.key), { mode: 'set', value: first.value }, field.key);
    }
    const again = read(settings);

    for (const field of OPTION_FIELDS) {
      assert.strictEqual(getOptionChoice(again, field.key).mode, 'set', field.key);
    }
  });

  test('presets set the map type, options and biomes, never the seed, size or players', () => {
    assert.ok(BUILT_IN_PRESETS.length >= 4);
    const settings = read({ seed: 77, width: 300, height: 300, players: 4 });
    const applied = applyPreset(settings, BUILT_IN_PRESETS.find((each) => each.name === '2v2 Highlands')!);

    assert.strictEqual(applied.archetype, 'highlandPlateaus');
    assert.deepStrictEqual(applied.options.layers, { mode: 'set', value: 3 });
    assert.deepStrictEqual([applied.seed, applied.width, applied.players], [77, 300, 4]);

    const saved = savePreset([], ' Mine ', applied);
    const stored = readStoredPresets(JSON.parse(JSON.stringify(saved)));

    assert.deepStrictEqual(stored, saved);
    assert.ok(!('seed' in stored[0].settings));
    assert.deepStrictEqual(deletePreset(stored, 'MINE'), []);
    assert.deepStrictEqual(readStoredPresets([{ name: '', settings: {} }, 4, null]), []);
  });
});
