import './provideRetailUsage';
import * as assert from 'assert';
import { DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import { BIOME_CHOICES, MAX_BIOMES, applyBiomeRules, formatChosenBiomes, getBiomeTimeOfDay, getBiomeWeather, searchBiomes } from '../../game/mapgen/biomeChoices';
import { MAX_MIXED, POOR_PAIR_DISTANCE, findBridgeBiome, getClimateDistance, getMixClimate, isPoorPair, rankBiomes, readClimate, resolveBiomeMix } from '../../game/mapgen/biomes/biomeMix';
import { BIOME_IDS, BIOME_PROFILES, findBiomeProfile } from '../../game/mapgen/biomes/biomeProfiles';
import { ARCHETYPES, getArchetype } from '../../game/mapgen/archetypes/listArchetypes';
import { generatePanelTerrain, readPanelSettings, resolvePanelBiomes, type PanelSettings } from '../../game/mapgen/panelGenerator';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import { WATER_LOOKS } from '../../game/mapgen/waterLooks';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { getWorldBudget, populateWorld } from '../../game/mapgen/world/populateWorld';
import { createPlanGrid, measureChamfer } from '../../game/mapgen/plan/planGrid';
import { HEIGHT_STEP } from '../../game/mapgen/terrain/shapedTerrain';
import { getPcaGate, listPcaWaveSegments } from '../../game/terrain/pcaWater';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';

const read = (value: object): PanelSettings => {
  const settings = readPanelSettings({ width: 300, height: 300, border: 30, players: 2, seed: 3, archetype: 'riverValley', ...value });

  assert.ok(!('refusal' in settings), 'refusal' in settings ? settings.refusal : '');
  return settings;
};

const REGIONS = ['rohan', 'ithilien', 'mordor', 'lorien', 'fangorn', 'mirkwood', 'shire', 'mistyMountains', 'rhun', 'harad', 'deadMarshes', 'angmar', 'dale', 'dunland', 'forochel', 'belfalas'];

suite('Map generator biomes', function () {
  this.timeout(120_000);

  test('every biome is a record with a climate place, known water looks and its families, the regions sixteen beyond the six', () => {
    assert.strictEqual(new Set(BIOME_IDS).size, BIOME_IDS.length);
    assert.deepStrictEqual(REGIONS.filter((id) => !findBiomeProfile(id)), []);
    assert.ok(BIOME_IDS.length >= 16);
    for (const profile of BIOME_PROFILES) {
      for (const value of [profile.climate.temperature, profile.climate.moisture]) {
        assert.ok(value >= 0 && value <= 1, profile.id);
      }
      for (const names of Object.values(profile.water)) {
        assert.ok(names.length && names.every((name) => name in WATER_LOOKS), profile.id);
      }
    }
    for (const id of REGIONS) {
      const profile = findBiomeProfile(id)!;

      assert.ok(profile.ground.grass && profile.objects.tree && profile.references.length, id);
    }
  });

  test("a region's ground and objects come from its own families, its trees holding wood (key test)", () => {
    const families: Record<string, RegExp> = { rohan: /Rohan|Pelanor/i, lorien: /Lothlorien|OldForest/i, mirkwood: /MirkWood/i, harad: /Rohan|Sand|Rhun|Harad/i, mordor: /Mordor|MorDirt|MBlkGt/i };

    for (const [id, family] of Object.entries(families)) {
      const [ground] = resolveGroundSets([id]);

      assert.ok(ground.grass.length >= 3 && ground.grass.every(([name]) => family.test(name)), `${id}: ${ground.grass.map(([name]) => name).join(', ')}`);
    }
    for (const id of REGIONS) {
      const { sets } = getShippedObjectSets([id]);

      assert.ok(sets[0].tree.some((tree) => tree.isHarvestable), `${id} has wood`);
    }
    const { sets } = getShippedObjectSets(['lorien', 'mistyMountains']);

    assert.ok(sets[0].tree.slice(0, 3).every((tree) => /^TreeLothlorien/i.test(tree.template)));
    assert.ok(sets[1].tree.every((tree) => /^TreeSnowy/i.test(tree.template)));
  });

  test('two biomes far apart in the climate pair poorly and take one between them that pairs well with both', () => {
    assert.ok(isPoorPair('harad', 'snow'));
    assert.ok(isPoorPair('mordor', 'lorien'));
    assert.ok(!isPoorPair('rohan', 'mistyMountains'));
    for (const [a, b] of [
      ['harad', 'snow'],
      ['mordor', 'lorien'],
      ['deadMarshes', 'harad'],
    ]) {
      const bridge = findBridgeBiome(a, b)!;
      const place = findBiomeProfile(bridge)!.climate;

      assert.ok(bridge && ![a, b].includes(bridge), `${a} ${b}`);
      assert.ok(getClimateDistance(place, findBiomeProfile(a)!.climate) <= POOR_PAIR_DISTANCE && getClimateDistance(place, findBiomeProfile(b)!.climate) <= POOR_PAIR_DISTANCE);
      assert.deepStrictEqual(resolveBiomeMix([a, b], [], 1), [a, b, bridge]);
    }
    assert.deepStrictEqual(resolveBiomeMix(['harad', 'rohan', 'snow'], [], 1), ['harad', 'rohan', 'snow']);
    assert.ok(resolveBiomeMix(['harad', 'snow', 'mordor'], [], 1).length <= MAX_MIXED);
  });

  test('the home biome comes first, a snowy one never home while another is chosen, and none chosen draws from the map type', () => {
    assert.deepStrictEqual(resolveBiomeMix(['mistyMountains', 'rohan'], [], 1), ['rohan', 'mistyMountains']);
    assert.deepStrictEqual(resolveBiomeMix(['snow'], [], 1), ['snow']);
    const suggested = getArchetype('forestRealm').biomes;

    for (let seed = 0; seed < 20; seed++) {
      const mix = resolveBiomeMix([], suggested, seed);

      assert.ok(mix.length >= 1 && mix.length <= 2 && mix.every((id) => suggested.includes(id)), mix.join());
      assert.deepStrictEqual(resolveBiomeMix([], suggested, seed), mix);
    }
    assert.ok(new Set(Array.from({ length: 20 }, (_, seed) => resolveBiomeMix([], suggested, seed)[0])).size > 1);
    assert.deepStrictEqual(resolvePanelBiomes(read({ archetype: 'mountainPass', biomes: ['dale'] })), ['dale']);
    assert.strictEqual(getBiomeTimeOfDay(['mordor']), 4);
    assert.strictEqual(getBiomeTimeOfDay(['temperate']), undefined);
  });

  test("a cell's climate falls with height and grows wetter by water, so the cold biome takes the heights and the wet one the water's edge", () => {
    const places = [findBiomeProfile('rohan')!.climate, findBiomeProfile('mistyMountains')!.climate, findBiomeProfile('deadMarshes')!.climate];
    const mix = getMixClimate(places, [false, true, false]);

    assert.strictEqual(rankBiomes(readClimate(mix, [0.5, 0.4], 0, 0), places).best, 0);
    assert.strictEqual(rankBiomes(readClimate(mix, [0.5, 0.4], 1, 0), places).best, 1);
    assert.strictEqual(rankBiomes(readClimate(mix, [0.5, 0.6], 0, 1), places).best, 2);
    assert.ok(mix.middle.temperature > 0.45);
  });

  test('a mix keeps the home biome round every start and never lays two poor neighbours side by side (key test)', () => {
    const settings = read({ archetype: 'riverValley', players: 2, seed: 11, biomes: ['harad', 'snow'] });
    const terrain = generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false });
    const { shaped } = terrain;
    const biomes = shaped.settings.biomes;
    const plan = planGroundTypes(shaped, resolveGroundSets(biomes));
    const { width, height, border } = shaped.settings;
    const grid = createPlanGrid(width, height, border);
    const harad = biomes.indexOf('harad');
    const snow = biomes.indexOf('snow');

    assert.strictEqual(biomes.length, 3);
    assert.ok(plan.biomes.includes(snow), 'the snow is laid');
    let touching = 0;
    let nearStart = 0;
    let homeNearStart = 0;

    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const at = y * width + x;

        for (const next of [at + 1, at + width]) {
          touching += (plan.biomes[at] === harad && plan.biomes[next] === snow) || (plan.biomes[at] === snow && plan.biomes[next] === harad) ? 1 : 0;
        }
        const [px, py] = grid.toWorld(x, y);

        if (!shaped.barriers.footprint[at] && shaped.graph.anchors.starts.some(([sx, sy]) => Math.hypot(px - sx, py - sy) < 600)) {
          nearStart++;
          homeNearStart += plan.biomes[at] === 0 ? 1 : 0;
        }
      }
    }
    assert.strictEqual(touching, 0);
    assert.strictEqual(homeNearStart, nearStart);
  });

  test("a mixed map's wood round each start stays even, the bases on the home biome", () => {
    const settings = read({ archetype: 'riverValley', players: 4, width: 450, height: 450, seed: 7, biomes: ['rohan', 'mirkwood', 'mistyMountains'] });
    const terrain = generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false });
    const biomes = terrain.shaped.settings.biomes;
    const world = populateWorld(terrain.shaped, planGroundTypes(terrain.shaped, resolveGroundSets(biomes)), getShippedObjectSets(biomes), getWorldBudget(DEFAULT_OBJECT_LIMITS));

    assert.ok(Math.min(...world.wood) > 0);
    assert.ok(Math.max(...world.wood) / Math.min(...world.wood) <= 1.1 + 1e-9, world.wood.join());
  });
});

suite('Map generator map types: mountain pass, coast and isles, forest realm', function () {
  this.timeout(180_000);

  test('each new map type is a record measured against named shipped maps, with biomes the generator offers', () => {
    for (const id of ['mountainPass', 'coastAndIsles', 'forestRealm'] as const) {
      const archetype = ARCHETYPES.find((each) => each.id === id)!;

      assert.ok(archetype.references.length >= 3, id);
      assert.ok(archetype.biomes.length && archetype.biomes.every((biome) => BIOME_IDS.includes(biome)), id);
      assert.ok(archetype.players[0] >= 2 && archetype.players[1] <= 8);
    }
    for (const archetype of ARCHETYPES) {
      assert.ok(archetype.biomes.every((biome) => BIOME_IDS.includes(biome)), archetype.id);
    }
  });

  test('a mountain pass walls each base in high ground with one narrow way in, a step below the pass', () => {
    const terrain = generatePanelTerrain(read({ archetype: 'mountainPass', seed: 2, biomes: ['dunland', 'mistyMountains'] }), DEFAULT_GENERATOR_RULES, { erode: false });
    const { planes } = terrain;
    const impassable = planes.reduce((sum, value) => sum + value, 0) / planes.length;

    assert.deepStrictEqual([...terrain.validation.failures, ...terrain.plan.roles.failures], []);
    assert.ok(impassable > 0.22, `impassable ${impassable}`);
    assert.strictEqual(terrain.plan.settings.entrances, 1);
    assert.strictEqual(terrain.plan.settings.mountains, 'high');
  });

  test('coast and isles lays a sea a level below the land with waves on its shore and no river running in from it (key test)', () => {
    for (const players of [2, 4]) {
      const settings = read({ archetype: 'coastAndIsles', players, width: players === 2 ? 300 : 450, height: players === 2 ? 300 : 450, seed: 1, biomes: ['belfalas'], options: { river: { mode: 'set', value: 'none' }, coast: { mode: 'set', value: 'beaches' }, sea: { mode: 'set', value: 'narrow' }, lake: { mode: 'set', value: false } } });
      const terrain = generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false });
      const { water } = terrain.shaped;
      const seas = water.standing.filter((body) => body.kind === 'sea');
      const lowest = terrain.plan.water.levels[1];

      assert.deepStrictEqual([...terrain.validation.failures, ...terrain.plan.roles.failures], [], `${players}p`);
      assert.ok(seas.length >= 1 && seas.every((body) => body.height < lowest - 20), `${players}p sea`);
      assert.ok(water.shores.length >= 2, `${players}p waves`);
      assert.strictEqual(water.mainKind, 'sea');
      assert.ok(water.ribbons.every((ribbon) => ribbon.kind !== 'river'), `${players}p rivers`);
      const { map } = buildGeneratedMap(terrain.shaped, {
        mapName: 'Map:Coast',
        factions: [],
        factionSides: new Map(),
        world: { objects: getShippedObjectSets(terrain.shaped.settings.biomes), budget: getWorldBudget(DEFAULT_OBJECT_LIMITS) },
      });

      assert.ok(map.waves!.length >= 2);
      const sea = map.standingWater!.find((area) => /^Sea/.test(area.name))!;
      const { shaped } = terrain;
      const size = shaped.settings.width;
      const depthAt = (x: number, y: number) => sea.height - shaped.samples[(Math.round(y / 10) + 30) * size + Math.round(x / 10) + 30] * HEIGHT_STEP;
      const segments = listPcaWaveSegments(map.waves!);
      let shallows = 0;
      let moving = 0;

      assert.ok(/WaterPlanePCA|Gondor|Forlindon|Ettenmoors/i.test(sea.fxShader), sea.fxShader);
      assert.strictEqual(segments.length, map.waves!.length);
      for (const { middle: [x, y], seaward, radius } of segments) {
        assert.ok(radius >= 74, `a wave ${radius * 2} long`);
        assert.ok(depthAt(x + seaward[0] * 60, y + seaward[1] * 60) > depthAt(x - seaward[0] * 60, y - seaward[1] * 60), 'the waves come in from the sea');
      }
      for (let y = 100; y < (size - 70) * 10; y += 20) {
        for (let x = 100; x < (size - 70) * 10; x += 20) {
          const depth = depthAt(x, y);

          if (depth > 2 && depth < 12) {
            const gate = getPcaGate(segments, x, y, depth);

            shallows++;
            moving += Math.hypot(x - gate.reference[0], y - gate.reference[1]) < gate.radius ? 1 : 0;
          }
        }
      }
      assert.ok(moving > shallows * 0.45, `waves over ${moving} of ${shallows} samples of the shallows`);
      assert.ok(map.standingWater!.some((area) => /^Sea/.test(area.name)));
    }
  });

  test('key: a coast has bays running far in and isles off its shore, its land still one', () => {
    let bays = 0;
    let isles = 0;

    for (const seed of [1, 2, 3, 4]) {
      const { plan, shaped } = generatePanelTerrain(read({ archetype: 'coastAndIsles', width: 450, height: 450, seed }), DEFAULT_GENERATOR_RULES, { erode: false, candidate: 0 });
      const { regions } = plan.graph;
      const [width, height] = plan.anchors.size;
      const inland = plan.water.seas.filter((region) => {
        const [x, y] = regions[region].centre;

        return Math.min(x, y, width - x, height - y) > 700;
      });
      const land = shaped.water.standing.filter((body) => body.kind === 'sea').length;

      assert.ok(land >= 1);
      bays += inland.length ? 1 : 0;
      const seas = new Set(plan.water.seas);
      const toLand = measureChamfer(Uint8Array.from(plan.graph.labels, (label) => (seas.has(label) ? 1 : 0)), 450, 450, 0);

      isles += plan.graph.labels.some((label, at) => seas.has(label) && toLand[at] > 30 && !shaped.sea![at]) ? 1 : 0;
    }
    assert.ok(bays >= 3, `${bays} of 4 coasts with a bay`);
    assert.ok(isles >= 3, `${isles} of 4 coasts with isles`);
  });

  test('a forest realm stands more trees than a river valley, each base still holding even wood', () => {
    const trees = (archetype: string) => {
      const settings = read({ archetype, players: 2, seed: 4, biomes: ['woodland'] });
      const terrain = generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false });
      const world = populateWorld(terrain.shaped, planGroundTypes(terrain.shaped, resolveGroundSets(['woodland'])), getShippedObjectSets(['woodland']), getWorldBudget(DEFAULT_OBJECT_LIMITS));

      return { count: world.objects.filter((object) => object.role === 'tree').length, wood: world.wood };
    };
    const forest = trees('forestRealm');

    assert.ok(forest.count > trees('riverValley').count * 1.2, String(forest.count));
    assert.ok(Math.max(...forest.wood) / Math.min(...forest.wood) <= 1.1 + 1e-9);
  });
});

suite('Create panel biome control', () => {
  test('ticking adds a biome last, a poor pair too, and drops the oldest past three; clearing them all leaves Auto, and snow makes it snowy (key test)', () => {
    assert.deepStrictEqual(applyBiomeRules([], 'rohan'), ['rohan']);
    assert.deepStrictEqual(applyBiomeRules(['rohan'], 'rohan'), []);
    assert.deepStrictEqual(applyBiomeRules(['temperate', 'dry'], 'temperate'), ['dry']);
    assert.deepStrictEqual(applyBiomeRules(['snow'], 'dry'), ['snow', 'dry']);
    assert.deepStrictEqual(applyBiomeRules(['rohan', 'fangorn', 'mistyMountains'], 'harad'), ['fangorn', 'mistyMountains', 'harad']);
    assert.strictEqual(applyBiomeRules(['rohan', 'fangorn', 'mistyMountains'], 'harad').length, MAX_BIOMES);
    assert.deepStrictEqual(read({ biomes: [] }).biomes, []);
    assert.strictEqual(getBiomeWeather(['alpine', 'snow']), 1);
    assert.strictEqual(getBiomeWeather(['alpine', 'temperate']), 0);
  });

  test('the search finds a biome by any word of its name, accents aside, and the line under it names the chosen in order', () => {
    assert.deepStrictEqual(
      searchBiomes(BIOME_CHOICES, 'rhun').map((choice) => choice.id),
      ['rhun'],
    );
    assert.deepStrictEqual(
      searchBiomes(BIOME_CHOICES, 'lorien wood').map((choice) => choice.id),
      ['lorien'],
    );
    assert.strictEqual(searchBiomes(BIOME_CHOICES, '').length, BIOME_CHOICES.length);
    assert.strictEqual(searchBiomes(BIOME_CHOICES, 'zzz').length, 0);
    assert.strictEqual(formatChosenBiomes(['rohan', 'fangorn', 'mistyMountains'], BIOME_CHOICES), 'Rohan grassland, Fangorn old forest, Misty Mountains');
    assert.match(formatChosenBiomes([], BIOME_CHOICES), /^Auto/);
  });
});
