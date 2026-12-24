import './provideRetailUsage';
import * as assert from 'assert';
import { getShippedCatalogue } from '../../game/mapgen/catalogue/shippedCatalogue';
import { createRandom } from '../../game/mapgen/noise';
import type { WorldPoint } from '../../game/mapgen/layoutAnchors';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { GROUND_SET_IDS, listGroundSetTypes, resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { layField, type PlannedField } from '../../game/mapgen/world/layField';
import { paintFields } from '../../game/mapgen/world/paintFields';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { planGroundTypes, type GroundPlan } from '../../game/mapgen/world/planGroundTypes';
import { populateWorld } from '../../game/mapgen/world/populateWorld';
import { getShaped } from './generatorFixtures';
import { FARM_KITS, FIELD_TEXTURES } from '../../game/mapgen/world/sceneKits';

const BUDGET = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };
const FURROWS = /^(CropsType\d|PelargirCrops\d+|DirtShire(01|05|07|08|09|10))$/i;

const lay = (seed: number, isOpen: (point: WorldPoint) => boolean = () => true) => {
  const pieces: { template: string; x: number; y: number }[] = [];
  const random = createRandom(seed, 3);
  const field = layField({
    random,
    farm: [0, 0],
    kit: FARM_KITS.shire.field,
    isOpen,
    createFrame: ([cx, cy]) => ({ random, base: 0, isFree: () => true, lay: (template, x, y) => !!template && pieces.push({ template, x: cx + x, y: cy + y }) > 0 }),
  });

  return { field, pieces };
};

suite('Map generator fields', () => {
  test('key: no biome paints open ground with furrows or crops, the Shire\'s ploughed dirts included', () => {
    for (const id of GROUND_SET_IDS) {
      const ploughed = resolveGroundSets([id]).flatMap(listGroundSetTypes).filter((name) => FURROWS.test(name));

      assert.deepStrictEqual(ploughed, [], id);
    }
    const shire = getShippedCatalogue().textures.filter(({ name }) => /^DirtShire(01|05|07|08|09|10)$/.test(name));

    assert.ok(shire.length === 6 && shire.every(({ type }) => type === 'farmland'));
    assert.ok(FIELD_TEXTURES.every((name) => FURROWS.test(name)));
  });

  test('key: only a village in a Shire its maker chose has fields, a few; no other biome has any, nor hobbits a Shire the map type brought', function () {
    this.timeout(240_000);
    let villages = 0;

    for (const [biome, chosenBiomes] of [['shire', ['shire']], ['shire', []], ['rohan', ['rohan']], ['temperate', ['temperate']], ['dale', ['dale']]] as const) {
      for (let seed = 1; seed <= 8; seed++) {
        const base = getShaped({ archetype: 'openSteppe', width: 400, height: 400, seed: 3 }, { biomes: [biome] });
        const terrain: ShapedTerrain = { ...base, settings: { ...base.settings, biomes: [biome], chosenBiomes, seed } };
        const { objects, fields } = populateWorld(terrain, planGroundTypes(terrain, resolveGroundSets([biome])), getShippedObjectSets([biome]), BUDGET);
        const hobbits = objects.filter(({ template }) => /Hobbit/.test(template)).length;

        if (chosenBiomes.length && biome === 'shire') {
          assert.ok(fields.length <= 7 && (!fields.length || hobbits >= 4), `${fields.length} fields by ${hobbits} houses`);
          villages += fields.length ? 1 : 0;
        } else {
          assert.strictEqual(fields.length + hobbits, 0, `${biome}: ${fields.length} fields, ${hobbits} hobbit houses`);
        }
      }
    }
    assert.ok(villages >= 2, `${villages} of 8 Shires with fields`);
  });

  test('key: a field lies beside its farm behind a fence with a gate, part of one or none, its crop and its ploughed ground within', () => {
    const fences = { whole: 0, part: 0, none: 0 };

    for (let seed = 1; seed <= 40; seed++) {
      const { field, pieces } = lay(seed);
      const { centre, half } = field!;
      const isWithin = (reach: number) => ({ x, y }: { x: number; y: number }) => Math.abs(x - centre[0]) <= half[0] + reach && Math.abs(y - centre[1]) <= half[1] + reach;
      const rails = pieces.filter(({ template }) => template === 'ShireFence01');
      const sections = (4 * (half[0] + 9 + half[1] + 9)) / 30;

      assert.ok(rails.length <= sections - 2, `no gate: ${rails.length} of ${sections} sections`);
      fences[rails.length >= sections * 0.7 ? 'whole' : rails.length ? 'part' : 'none']++;
      assert.ok(rails.every((rail) => !isWithin(5)(rail) && isWithin(10)(rail)), 'the rails stand round the ploughed ground');
      assert.ok(pieces.filter((piece) => !rails.includes(piece)).every(isWithin(0)), 'the crop within the fence');
      assert.ok(Math.max(Math.abs(centre[0]) - half[0], Math.abs(centre[1]) - half[1]) >= 135, 'clear of the houses');
    }
    assert.ok(fences.whole >= 8 && fences.part >= 6 && fences.none >= 4, JSON.stringify(fences));
  });

  test('a farm without the ground for a field gets none, not a piece of one', () => {
    const { field, pieces } = lay(1, ([x]) => Math.abs(x) < 100);

    assert.strictEqual(field, undefined);
    assert.strictEqual(pieces.length, 0);
  });

  test('ploughed ground is painted within its field alone, with the first type the load order holds', () => {
    const count = 60 * 60;
    const plan: GroundPlan = { width: 60, height: 60, names: ['Grass'], types: new Uint16Array(count), ranks: new Uint8Array(count), parts: new Uint8Array(count), biomes: new Uint8Array(count) };
    const terrain = { settings: { border: 0 } } as ShapedTerrain;
    const field: PlannedField = { centre: [300, 300], half: [90, 60], textures: ['DirtShire08', 'DirtShire10'] };
    const painted = paintFields(plan, terrain, [field], (name) => name === 'DirtShire10');
    const cells = [...painted.types.keys()].filter((at) => painted.types[at]);

    assert.deepStrictEqual(painted.names, ['Grass', 'DirtShire10']);
    assert.ok(cells.length > 0.8 * 18 * 12 && cells.length <= 18 * 12, `${cells.length} cells`);
    assert.ok(cells.every((at) => Math.abs((at % 60) * 10 + 5 - 300) < 90 && Math.abs(Math.floor(at / 60) * 10 + 5 - 300) < 60));
    assert.deepStrictEqual(paintFields(plan, terrain, [field], () => false).types, plan.types);
  });
});
