import './provideRetailUsage';
import * as assert from 'assert';
import { DEFAULT_OBJECT_LIMITS, labelRegions, findStandingCell } from '../../formats/map/mapCheck';
import { parseMap } from '../../formats/map/mapFile';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { HEIGHT_STEP, type ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { BRIDGE_MODELS, pickBridgeModel } from '../../game/mapgen/plan/planBridges';
import { getWorldBudget } from '../../game/mapgen/world/populateWorld';
import { formatGeneratorReport } from '../../game/mapgen/generatorReport';
import { getShaped } from './generatorFixtures';

suite('Map generator crossings', () => {
  let bridged: ShapedTerrain;

  suiteSetup(function () {
    this.timeout(60_000);
    bridged = getShaped({ seed: 5, options: { crossingKind: { mode: 'set', value: 'bridges' } } });
  });

  test('a bridge is the shortest model whose deck spans the river with bank to rest on; and none spans a river too wide', () => {
    assert.strictEqual(pickBridgeModel(50)?.template, BRIDGE_MODELS[0].template);
    assert.strictEqual(pickBridgeModel(90)?.template, 'DaleBridge');
    assert.strictEqual(pickBridgeModel(180)?.template, 'IronHillsBridge01');
    assert.strictEqual(pickBridgeModel(400), undefined);
  });

  test('bridged routes reach every start over the decks and keep the deep water under them', () => {
    const { bridges } = bridged.terraces.water;

    assert.ok(bridges.length >= 1, 'no bridge');
    const [first, second] = bridged.graph.anchors.starts;
    const reach = (ground: ShapedTerrain['ground']) => {
      const labels = labelRegions(ground);
      const a = labels[findStandingCell(ground, ...first)];

      return a !== 0 && a === labels[findStandingCell(ground, ...second)];
    };

    assert.ok(reach(bridged.walked), 'the starts do not meet over the bridges');
    for (const bridge of bridges) {
      const cell = bridged.ground.getCell(...bridge.point);

      assert.ok(bridged.ground.flags[cell] & 4, `the water under the bridge at ${bridge.point.join(', ')} is not deep`);
    }
  });

  test('a bridge stands so its ramps end at its banks\' height, turned square across the river, with the banks raised at its ends', () => {
    const { settings, terraces, water, samples } = bridged;
    const groundAt = ([x, y]: readonly [number, number]) => samples[Math.round(y / 10 + settings.border) * settings.width + Math.round(x / 10 + settings.border)] * HEIGHT_STEP;

    for (const bridge of terraces.water.bridges) {
      const object = water.objects.find((each) => each.template === bridge.model.template && Math.hypot(each.x - bridge.point[0], each.y - bridge.point[1]) < 2)!;
      const bank = terraces.layerHeights[bridge.layer];
      const rampEnd = groundAt([object.x, object.y]) + object.z! + bridge.model.rampZ;
      const end: [number, number] = [bridge.point[0] + bridge.direction[0] * bridge.model.rampEnd, bridge.point[1] + bridge.direction[1] * bridge.model.rampEnd];

      assert.ok(Math.abs(rampEnd - bank) < 1, `ramps end at ${rampEnd}, the bank stands at ${bank}`);
      assert.ok(Math.abs(groundAt(end) - bank) < 1, `the bank at the ramp's end stands at ${groundAt(end)}, not ${bank}`);
    }
  });

  test('a map with its bridges and world is the same for the same seed and parses with its bridges raised', function () {
    this.timeout(60_000);
    const make = () =>
      buildGeneratedMap(bridged, {
        mapName: 'Map:Generated',
        factions: [],
        factionSides: new Map(),
        world: { objects: getShippedObjectSets(bridged.settings.biomes), budget: getWorldBudget(DEFAULT_OBJECT_LIMITS) },
      });
    const first = make();

    assert.deepStrictEqual(Buffer.from(first.bytes), Buffer.from(make().bytes));
    const map = parseMap(first.bytes);

    assert.deepStrictEqual(map.problems, []);
    assert.ok(map.objects.some((object) => /Bridge/.test(object.template) && object.z > 0));
    assert.match(formatGeneratorReport({ terrain: bridged, validation: { failures: [], farms: [3, 3], buildable: [1, 1], nearestOpponent: [], distanceSpread: 0, fairness: 1, unreachedPlaces: [] }, retries: 0 }, first.world), /\d+ fords?, [1-9]\d* bridges?/);
  });
});
