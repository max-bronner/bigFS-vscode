import './provideRetailUsage';
import * as assert from 'assert';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import { generatePanelTerrain, readPanelSettings } from '../../game/mapgen/panelGenerator';
import type { LayoutSketch, SketchShape } from '../../game/mapgen/sketch/layoutSketch';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedFacts, resolveObjectSets, type ObjectRole, type ResolvedObjectSets, type TemplateFacts, type WorldObject } from '../../game/mapgen/world/objectSets';
import { KEPT_FARM, KEPT_PAD, readPlacementGround, type PlacementGround } from '../../game/mapgen/world/placementGround';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { populateWorld } from '../../game/mapgen/world/populateWorld';
import { getShaped } from './generatorFixtures';

const BUDGET = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };

const facts: TemplateFacts = (template) => getShippedFacts(template) ?? (/^RuinedTower/.test(template) ? { buffer: undefined, model: template, isHarvestable: false } : undefined);

interface Dressed {
  terrain: ShapedTerrain;
  ground: PlacementGround;
  sets: ResolvedObjectSets;
  of(role: ObjectRole): WorldObject[];
}

const dress = (terrain: ShapedTerrain, given: TemplateFacts = facts): Dressed => {
  const plan = planGroundTypes(terrain, resolveGroundSets(terrain.settings.biomes));
  const sets = resolveObjectSets(terrain.settings.biomes, given);
  const { objects } = populateWorld(terrain, plan, sets, BUDGET);

  return { terrain, ground: readPlacementGround(terrain, plan), sets, of: (role) => objects.filter((object) => object.role === role) };
};

const distanceOf = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

suite('Map generator buildings and scenes', function () {
  this.timeout(180_000);

  let maps: Dressed[];
  let coast: Dressed;

  suiteSetup(() => {
    coast = dress(getShaped({ archetype: 'coastAndIsles', players: 2, width: 400, height: 400, seed: 5 }));
    maps = [
      coast,
      dress(getShaped({ archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, seed: 1, options: { river: { mode: 'set', value: 'none' }, lake: { mode: 'set', value: false } } })),
      dress(getShaped({ archetype: 'riverValley', players: 2, width: 400, height: 400, seed: 3 })),
    ];
  });

  test('key: no flag stands without a building: each is an outpost\'s, a signal fire\'s, an inn\'s or a harbour\'s, and a map holds more than one kind', () => {
    for (const { sets, of } of maps) {
      const { outpost, signalFire, inn, harbour } = sets.shared;
      const buildings = [outpost, signalFire, inn, harbour].map((name) => name!.template);
      const captures = of('capture');

      assert.ok(captures.length >= 2 && captures.length <= 16 && of('creep').length <= 12, `${captures.length} captures, ${of('creep').length} lairs`);
      assert.ok([...captures, ...of('flag')].every(({ owner }) => owner === 'PlyrNeutral/teamPlyrNeutral') && of('creep').every(({ owner }) => owner === 'PlyrCreeps/teamPlyrCreeps'));
      assert.strictEqual(of('flag').length, captures.length);
      assert.ok(captures.every(({ template }) => buildings.includes(template)), captures.map(({ template }) => template).join());
      assert.ok(of('flag').every((flag) => captures.some((capture) => distanceOf(flag, capture) >= 70 && distanceOf(flag, capture) <= (capture.template === harbour!.template ? 305 : 180))));
      assert.ok(new Set(captures.map(({ template }) => template)).size >= 2);
    }
  });

  test('a load order without the capturables gets no flag', () => {
    const { terrain } = maps[2];
    const none = dress(terrain, (template) => (/^(Outpost|SignalFire|Inn|ShipWright)$/.test(template) ? undefined : facts(template)));

    assert.strictEqual(none.of('capture').length, 0);
    assert.strictEqual(none.of('flag').length, 0);
  });

  test('key: a lair has ground its creeps walk on for 110 units every way', () => {
    for (const { ground, of } of maps) {
      assert.ok(of('creep').length >= 2);
      for (const lair of of('creep')) {
        for (let turn = 0; turn < 24; turn++) {
          for (let reach = 0; reach <= 110; reach += 10) {
            const cell = ground.getCell([lair.x + Math.cos((turn * Math.PI) / 12) * reach, lair.y + Math.sin((turn * Math.PI) / 12) * reach]);

            assert.ok(cell >= 0 && ground.walkable[cell] && !ground.wet[cell], `the lair at ${lair.x}, ${lair.y} is closed in ${reach} units off`);
          }
        }
      }
    }
  });

  test('key: a strip of sea along the edge, no room for a ship fight, gets no harbour', () => {
    const { sets, of } = coast;

    assert.ok(coast.terrain.water.standing.some(({ kind }) => kind === 'sea'));
    assert.ok(of('capture').every(({ template }) => template !== sets.shared.harbour!.template));
  });

  test('key: a sea\'s outline runs on under dry ground, so no wave is cut off at the waterline', () => {
    const { terrain } = coast;

    for (const { height, points, kind } of terrain.water.standing) {
      const inside = points.filter(([x, y]) => terrain.ground.getEdgeDistance(x, y) > 0);
      const buried = inside.filter(([x, y]) => terrain.ground.getHeight(x, y) > height + 3);

      assert.ok(kind !== 'sea' || buried.length >= inside.length * 0.9, `${buried.length} of ${inside.length} points under dry ground`);
    }
  });

  test('towers stand beside the ways, one a player at most six, and none where the load order has none', () => {
    for (const { terrain, ground, of } of maps) {
      const towers = of('tower');

      assert.ok(towers.length >= 1 && towers.length <= Math.max(terrain.settings.players, 6));
      assert.ok(towers.every(({ x, y }) => ground.toRoute[ground.getCell([x, y])] >= 4), 'none on a way');
    }
    assert.strictEqual(dress(maps[2].terrain, getShippedFacts).of('tower').length, 0);
  });

  test('key: which scenes a map holds is chance; those it holds lie in groups off the bases and farms, and every herd has its wander point', () => {
    const { terrain } = maps[2];
    const furnished = Array.from({ length: 24 }, (_, seed) => dress({ ...terrain, settings: { ...terrain.settings, seed: 100 + seed } }));
    const isLand = ({ ground }: Dressed) => ({ x, y }: WorldObject) => !ground.wet[ground.getCell([x, y])];

    for (const role of ['house', 'camp'] as const) {
      const holding = furnished.filter((map) => map.of(role).length > 0).length;

      assert.ok(holding > 0 && holding < furnished.length, `${holding} of ${furnished.length} hold a ${role}`);
    }
    const hasRuins = (map: Dressed) => map.of('ruin').filter(isLand(map)).some((piece) => map.of('tower').every((tower) => distanceOf(tower, piece) > 150));
    const hasSunken = (map: Dressed) => map.of('ruin').some((piece) => !isLand(map)(piece));

    for (const [name, has] of [['ruins', hasRuins], ['sunken ruins', hasSunken]] as const) {
      const holding = furnished.filter(has).length;

      assert.ok(holding > 0 && holding < furnished.length, `${holding} of ${furnished.length} hold ${name}`);
    }
    for (const map of furnished) {
      const { ground, of } = map;
      const scenes = [...of('ruin').filter(isLand(map)), ...of('house'), ...of('camp')];
      const animals = of('critter').filter(({ template }) => template !== 'AnimalWanderPoint');
      const points = of('critter').filter(({ template }) => template === 'AnimalWanderPoint');

      assert.ok(animals.length >= 4, `${animals.length} animals`);
      assert.ok(scenes.every(({ x, y }) => !(ground.kept[ground.getCell([x, y])] & (KEPT_PAD | KEPT_FARM))));
      assert.ok(scenes.every((piece) => [...scenes, ...of('ruin'), ...of('tower')].some((other) => other !== piece && distanceOf(other, piece) < 240)), 'none alone');
      assert.ok(animals.every((animal) => points.some((point) => distanceOf(point, animal) < 80)));
      assert.ok(points.every((point) => animals.some((animal) => distanceOf(point, animal) < 80)), 'no wander point without a herd');
    }
  });

  test('key: ruins are a place or two, of many models, overgrown; bushes hang on the cliffs\' faces', () => {
    const { terrain } = maps[2];
    const furnished = Array.from({ length: 16 }, (_, seed) => dress({ ...terrain, settings: { ...terrain.settings, seed: 100 + seed } }));
    const plants = (map: Dressed) => (['tree', 'shrub', 'undergrowth', 'decoration', 'ruin'] as ObjectRole[]).flatMap((role) => map.of(role)).filter(({ template }) => /Shrub|Bush|Grass|Tree/i.test(template));
    const isFace = ({ x, y }: WorldObject) => {
      const { ground } = terrain;

      return Math.hypot(ground.getHeight(x + 10, y) - ground.getHeight(x - 10, y), ground.getHeight(x, y + 10) - ground.getHeight(x, y - 10)) > 20;
    };
    const ruined = furnished.filter((map) => map.of('ruin').length);
    let pieces = 0;
    let models = 0;
    let overgrown = 0;
    let places = 0;

    for (const map of ruined) {
      const ruins = map.of('ruin').filter(({ template }) => !/Shrub|Bush|Grass|Tree/i.test(template));
      const green = plants(map);
      const spots: WorldObject[] = [];

      ruins.forEach((piece) => (spots.some((spot) => distanceOf(spot, piece) < 450) ? 0 : spots.push(piece)));
      places += spots.length;
      pieces += ruins.length;
      models += new Set(ruins.map(({ template }) => template)).size;
      overgrown += ruins.filter((piece) => green.some((plant) => distanceOf(plant, piece) < 45)).length;
    }
    assert.ok(ruined.length >= 3, `${ruined.length} maps with ruins`);
    assert.ok(places / ruined.length <= 2, `${places} places on ${ruined.length} maps`);
    assert.ok(models / pieces > 0.45, `${models} models in ${pieces} pieces`);
    assert.ok(overgrown / pieces > 0.5, `${overgrown} of ${pieces} pieces beside a plant`);
    assert.ok(furnished.every((map) => plants(map).filter(isFace).length >= 10), 'bushes on the faces');
  });

  test('a map without players holds ruins but no house nor camp', () => {
    const shaped = getShaped({ archetype: 'riverValley', players: 0 });
    const naturals = [1, 2, 3, 4, 5].map((seed) => dress({ ...shaped, settings: { ...shaped.settings, seed } }));

    assert.ok(naturals.some((natural) => natural.of('ruin').length > 0));
    assert.ok(naturals.every((natural) => natural.of('house').length + natural.of('camp').filter(({ template }) => /Tent|Camp/.test(template)).length === 0));
  });

  test('key: a drawn signal fire, harbour and tower stand at their markers and replace the automatic ones; a harbour far from water is noted', () => {
    const marker = (kind: Extract<SketchShape, { kind: 'marker' }>['marker'], u: number, v: number): SketchShape => ({ kind: 'marker', marker: kind, point: [u, v] });
    const lake = Array.from({ length: 20 }, (_, at): [number, number] => [0.5 + 0.17 * Math.cos((at * Math.PI) / 10), 0.5 + 0.17 * Math.sin((at * Math.PI) / 10)]);
    const drawn = (...extra: SketchShape[]) => {
      const sketch: LayoutSketch = {
        version: 2,
        symmetry: 'none',
        shapes: [marker('start', 0.15, 0.15), marker('start', 0.85, 0.85), { kind: 'area', area: 'water', points: lake, isSmooth: true }, marker('signalFire', 0.8, 0.3), marker('tower', 0.2, 0.75), ...extra],
      };
      const settings = readPanelSettings({ width: 400, height: 400, border: 30, players: 2, seed: 4, archetype: 'openSteppe', sketch });

      assert.ok(!('refusal' in settings));
      return dress(generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false }).shaped);
    };
    const toWorld = (u: number, v: number) => ({ x: u * 3400, y: (1 - v) * 3400 });
    const near = drawn(marker('harbour', 0.5, 0.32));
    const captures = near.of('capture');

    assert.deepStrictEqual(captures.map(({ template }) => template).sort(), ['ShipWright', 'SignalFire']);
    assert.ok(distanceOf(captures.find(({ template }) => template === 'SignalFire')!, toWorld(0.8, 0.3)) < 700);
    assert.ok(distanceOf(captures.find(({ template }) => template === 'ShipWright')!, toWorld(0.5, 0.32)) < 800);
    const harbour = captures.find(({ template }) => template === 'ShipWright')!;
    const { ground, terrain } = near;
    const at = (reach: number): [number, number] => [harbour.x + Math.cos(harbour.angle) * reach, harbour.y + Math.sin(harbour.angle) * reach];
    const flag = near.of('flag').find((each) => distanceOf(each, harbour) <= 305)!;
    const level = terrain.water.standing.find(({ kind }) => kind === 'lake')!.height;

    assert.ok([60, 140, 200, 250].every((reach) => ground.wet[ground.getCell(at(reach))]), 'water before it');
    assert.ok([140, 200, 250].every((reach) => level - terrain.ground.getHeight(...at(reach)) >= 6), 'deep enough for ships');
    assert.ok(!ground.wet[ground.getCell(at(-97))] && !ground.wet[ground.getCell([flag.x, flag.y])], 'land behind it');
    assert.ok(Math.cos(Math.atan2(flag.y - harbour.y, flag.x - harbour.x) - harbour.angle) < 0, 'the flag on the land side');
    assert.strictEqual(near.of('tower').length, 1);
    assert.ok(distanceOf(near.of('tower')[0], toWorld(0.2, 0.75)) <= 260);
    assert.ok(drawn(marker('harbour', 0.95, 0.05)).terrain.sketch!.notes.some((note) => /harbour 1/.test(note)));
  });
});
