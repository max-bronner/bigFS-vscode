import * as assert from 'assert';
import './provideRetailUsage';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import { generatePanelTerrain, readPanelSettings, type PanelSettings } from '../../game/mapgen/panelGenerator';
import { getShippedCatalogue } from '../../game/mapgen/catalogue/shippedCatalogue';
import { BANK_WIDTH } from '../../game/mapgen/plan/planLayoutGraph';
import { forEachInWater } from '../../game/mapgen/plan/planWaterLayers';
import { GROUND_PALETTES } from '../../game/mapgen/world/groundPalettes';
import { getCatalogueGroundSet, GROUND_SET_IDS, measureContrast, MOST_CONTRAST, resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { GROUND_PARTS, planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { measureChamfer } from '../../game/mapgen/plan/planGrid';
import { WET } from '../../formats/map/mapGround';

suite('Map generator valleys and banks', () => {
  const terrains = [1, 2].map((seed) =>
    generatePanelTerrain(readPanelSettings({ width: 450, height: 450, border: 30, players: 2, layout: 'free', archetype: 'riverValley', seed }) as PanelSettings, DEFAULT_GENERATOR_RULES, { erode: false }),
  );

  test('a river falls where the ground on both sides stands as high as its upper banks (key test)', () => {
    let falls = 0;

    for (const { heights, hydrology, plan } of terrains) {
      for (const { kind, upper, lower, surfaces } of hydrology.water.falls.filter((fall) => fall.kind === 'river')) {
        const [x, y] = [0, 1].map((axis) => upper.point[axis] + 2 * (upper.point[axis] - lower.point[axis]));

        for (const side of [-1, 1]) {
          const reach = side * (upper.halfWidth + BANK_WIDTH + 30);
          const [column, row] = plan.grid.toSample(x + upper.normal[0] * reach, y + upper.normal[1] * reach);
          const ground = heights[Math.min(plan.grid.height - 1, Math.max(0, Math.round(row))) * plan.grid.width + Math.min(plan.grid.width - 1, Math.max(0, Math.round(column)))];

          assert.ok(ground > surfaces.upper - 20, `${kind} at ${upper.point.map(Math.round).join(', ')}: ground ${ground.toFixed(0)}, water ${surfaces.upper}`);
        }
        falls++;
      }
    }
    assert.ok(falls >= 2, `${falls} falls`);
  });

  test('mountains climb from a river as a valley, not as a wall at its bank (key test)', () => {
    for (const { heights, hydrology, plan } of terrains) {
      const rises: number[] = [];

      forEachInWater(plan.grid, hydrology.terraceWater, 60, (at, distance, level) => {
        if (distance > 20 && distance < 50 && plan.terraces.wild[at]) {
          rises.push((heights[at] - plan.water.levels[level]) / distance);
        }
      });
      rises.sort((a, b) => a - b);
      assert.ok(rises.length > 100, `${rises.length} samples`);
      assert.ok(rises[Math.floor(rises.length * 0.95)] < 1.6, `rise over run ${rises[Math.floor(rises.length * 0.95)].toFixed(2)}`);
    }
  });

  test('bare earth, not grass, lies along a river (key test)', () => {
    const grass = [GROUND_PARTS.indexOf('grass'), GROUND_PARTS.indexOf('meadow')];
    const { shaped } = terrains[0];
    const { width, height } = shaped.settings;
    const plan = planGroundTypes(shaped, resolveGroundSets(shaped.settings.biomes));
    const wet = Uint8Array.from({ length: width * height }, (_, at) => ((shaped.ground.flags[Math.min(height - 2, Math.floor(at / width)) * shaped.ground.columns + Math.min(width - 2, at % width)] ?? 0) & WET ? 1 : 0));
    const toWater = measureChamfer(wet, width, height, 1);
    const near = [...plan.parts.keys()].filter((at) => toWater[at] >= 3 && toWater[at] < 6);

    assert.ok(near.filter((at) => grass.includes(plan.parts[at])).length < near.length * 0.5, `${near.filter((at) => grass.includes(plan.parts[at])).length} of ${near.length} cells are grass`);
  });

  test('grass whose texture glares out of the rest is left out, and bands that meet look alike', () => {
    const shipped = getShippedCatalogue();
    const names = getCatalogueGroundSet(shipped, 'temperate').grass.map(([name]) => name);
    const odd = names[2];
    const catalogue = {
      ...shipped,
      textures: shipped.textures.map((entry) => ({ ...entry, colour: entry.name === odd ? ([200, 210, 90] as const) : ([90, 100, 60] as const) })),
    };
    const [set] = resolveGroundSets(['temperate'], undefined, catalogue, {});

    assert.ok(measureContrast([200, 210, 90], [90, 100, 60]) > MOST_CONTRAST);
    assert.deepStrictEqual(set.grass.map(([name]) => name), names.filter((name) => name !== odd));
  });

  test('dirt that glares against the grass gives way to dirt near it (key test)', () => {
    const shipped = getShippedCatalogue();
    const pale = new Set(getCatalogueGroundSet(shipped, 'temperate').dirt);
    const catalogue = { ...shipped, textures: shipped.textures.map((entry) => ({ ...entry, colour: pale.has(entry.name) ? ([170, 168, 160] as const) : ([88, 84, 58] as const) })) };
    const [set] = resolveGroundSets(['temperate'], undefined, catalogue, {});

    assert.ok(set.dirt.length >= 2 && set.dirt.every((name) => !pale.has(name)), set.dirt.join());
  });

  test('a biome cuts its cliffs from one stone, never one green as grass (key test)', () => {
    const shipped = getShippedCatalogue();
    const names = getCatalogueGroundSet(shipped, 'temperate').cliff;
    const colours: [number, number, number][] = names.map(() => [100, 98, 90]);

    colours[2] = [88, 100, 80];
    const catalogue = { ...shipped, textures: shipped.textures.map((entry) => ({ ...entry, colour: colours[names.indexOf(entry.name)] ?? ([80, 100, 52] as [number, number, number]) })) };
    const [set] = resolveGroundSets(['temperate'], undefined, catalogue, {});

    assert.ok(names.length >= 4, `${names.length} cliff types`);
    assert.strictEqual(set.cliff[0], names[0]);
    assert.ok(!set.cliff.includes(names[2]), set.cliff.join());
  });

  test('a palette lays its types over the catalogue\'s where the load order holds them, and no type between them (key test)', () => {
    const shipped = getShippedCatalogue();
    const palette = GROUND_PALETTES.temperate;
    const [set] = resolveGroundSets(['temperate']);

    assert.deepStrictEqual(set.grass.map(([name]) => name), palette.grass);
    for (const part of ['meadow', 'dirt', 'path', 'floor', 'rock', 'cliff'] as const) {
      assert.deepStrictEqual(set[part], palette[part], part);
    }
    assert.deepStrictEqual(set.bridge, []);
    const gone = palette.cliff[0];
    const [held] = resolveGroundSets(['temperate'], (name) => name !== gone, shipped);

    assert.deepStrictEqual(held.cliff, palette.cliff.slice(1));
  });

  test('every ground set has a palette whose cliffs no grass or dirt of it shares (key test)', () => {
    for (const id of GROUND_SET_IDS) {
      const palette = GROUND_PALETTES[id];

      assert.ok(palette, id);
      assert.ok(palette.cliff.every((name) => !/grass|dirt/i.test(name) && ![...palette.grass, ...palette.meadow, ...palette.dirt].includes(name)), `${id}: ${palette.cliff.join()}`);
    }
  });
});
