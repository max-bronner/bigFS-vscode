import './provideRetailUsage';
import * as assert from 'assert';
import { DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import { parseMap } from '../../formats/map/mapFile';
import { planLayoutAnchors } from '../../game/mapgen/layoutAnchors';
import { WATER_LOOKS } from '../../game/mapgen/waterLooks';
import { pickBiomeWaterLook } from '../../game/mapgen/biomes/biomeProfiles';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { BIOME_CHOICE_IDS } from '../../game/mapgen/biomeChoices';
import { GROUND_SET_IDS } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { getWorldBudget } from '../../game/mapgen/world/populateWorld';
import { DEFAULT_TERRAIN_PLAN_SETTINGS } from '../../game/mapgen/terrain/terrainPlanSettings';
import { formatGeneratorReport } from '../../game/mapgen/generatorReport';
import { generateTerrain } from '../../game/mapgen/terrain/generateTerrain';
import { settingsFor } from './generatorFixtures';

suite('Map generator form and presets', () => {
  test('every biome the form offers has its ground set and its objects', () => {
    assert.deepStrictEqual([...BIOME_CHOICE_IDS].sort(), [...GROUND_SET_IDS].sort());
    assert.ok(BIOME_CHOICE_IDS.every((id) => getShippedObjectSets([id]).sets.some((set) => set.id === id && set.tree.length)));
  });

  test('each symmetry mode copies the starts onto each other', () => {
    for (const overrides of [
      { layout: 'ring', symmetry: 'rotational', players: 6 },
      { layout: 'ring', symmetry: 'mirror', players: 4 },
      { layout: 'lines', symmetry: 'rotational', players: 4 },
      { layout: 'lines', symmetry: 'mirror', players: 8 },
      { layout: 'free', symmetry: 'rotational', players: 3 },
      { layout: 'free', symmetry: 'mirror', players: 4 },
    ] as const) {
      const anchors = planLayoutAnchors({ ...DEFAULT_TERRAIN_PLAN_SETTINGS, ...overrides, width: 600, height: 600, seed: 3 }, 460, 300);

      assert.notStrictEqual(anchors.imageKind, 'none');
      for (const [x, y] of anchors.starts) {
        for (const [ix, iy] of anchors.getImages(x, y)) {
          assert.ok(anchors.starts.some(([sx, sy]) => Math.hypot(sx - ix, sy - iy) < 2), `${JSON.stringify(overrides)}: start ${x}, ${y} has no image at ${ix}, ${iy}`);
        }
      }
    }
  });

  test('water takes looks the shipped maps use, picked per biome and per map', () => {
    const shipped = Object.values(WATER_LOOKS);

    for (const biome of BIOME_CHOICE_IDS) {
      for (const kind of ['lake', 'river', 'stream', 'sea'] as const) {
        const picks = Array.from({ length: 24 }, (_, seed) => pickBiomeWaterLook(seed * 7919, biome, kind));

        assert.ok(picks.every((look) => shipped.some((each) => JSON.stringify(each) === JSON.stringify(look))));
        assert.deepStrictEqual(pickBiomeWaterLook(42, biome, kind), pickBiomeWaterLook(42, biome, kind));
      }
    }
  });

  test('a generated map with its world is the same for the same seed, parses with no problems and keeps under the soft limits', function () {
    this.timeout(120_000);
    const make = () => {
      const terrain = generateTerrain(settingsFor({ seed: 8 }));
      const run = { terrain: terrain.shaped, validation: terrain.validation, retries: terrain.candidate };
      const built = buildGeneratedMap(run.terrain, {
        mapName: 'Map:Generated',
        factions: [],
        factionSides: new Map(),
        world: { objects: getShippedObjectSets(run.terrain.settings.biomes), budget: getWorldBudget(DEFAULT_OBJECT_LIMITS) },
      });

      return { run, built };
    };
    const first = make();
    const second = make();

    assert.deepStrictEqual(Buffer.from(first.built.bytes), Buffer.from(second.built.bytes));
    const map = parseMap(first.built.bytes);

    assert.deepStrictEqual(map.problems, []);
    const { counts, budget } = first.built.world!;

    assert.strictEqual(map.objects.filter((object) => !/^(Player_\d+_Start|SpawnPoint_)/i.test(String(object.properties.entries.find((entry) => entry.key === 'waypointName')?.value.value ?? ''))).length >= counts.total, true);
    assert.ok(counts.trees <= budget.trees && counts.shrubs <= budget.shrubs && counts.total <= budget.total && counts.treeModels <= budget.treeModels);
    assert.match(formatGeneratorReport(first.run, first.built.world), /wood \d+( to \d+)? per start · objects/);
  });
});
