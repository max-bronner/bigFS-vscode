import './provideRetailUsage';
import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { isPassable } from '../../formats/map/mapGround';
import type { WorldPoint } from '../../game/mapgen/layoutAnchors';
import { pickRiverNature, BED_SHAPES, type RiverNature } from '../../game/mapgen/plan/riverNature';
import { getBedDepth, measureBends } from '../../game/mapgen/terrain/riverBeds';
import { raiseSwells } from '../../game/mapgen/terrain/raiseSwells';
import type { ShapedFall } from '../../game/mapgen/terrain/dressFalls';
import type { GeneratedTerrain } from '../../game/mapgen/terrain/generateTerrain';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { layGushes } from '../../game/mapgen/world/planGushes';
import { getShippedFacts, resolveObjectSets } from '../../game/mapgen/world/objectSets';
import { FALL_CLOUD, writeSprayIni } from '../../game/mapgen/world/sprayIni';
import { getTerrain } from './generatorFixtures';
import { loadSageIniSchema } from './loadSageIniSchema';

const HEIGHT_STEP = 0.0390625;

const groundAt = ({ plan, shaped }: GeneratedTerrain, point: WorldPoint) => {
  const [column, row] = plan.grid.toSample(...point).map(Math.round);

  return shaped.samples[row * shaped.settings.width + column] * HEIGHT_STEP;
};

const createFalls = (widths: readonly number[], seed = 1, rocks: readonly { x: number; y: number }[] = []): ShapedTerrain =>
  ({
    settings: { seed },
    falls: widths.map((width, at): Pick<ShapedFall, 'flow' | 'tiers'> => ({
      flow: [0, -1],
      tiers: [{ drop: 40, sheets: [{ model: { span: width }, offset: 0, scale: 1 }], lip: [at * 1000, 0], upper: 90, lower: 50 }] as unknown as ShapedFall['tiers'],
    })),
    water: { objects: rocks.map((rock) => ({ template: 'DarkRockGrey04', angle: 0, owner: '', ...rock })) },
    ground: { getHeight: () => 40 },
  }) as unknown as ShapedTerrain;

suite('Map generator natural land', function () {
  this.timeout(240_000);

  const sets = resolveObjectSets(['temperate'], getShippedFacts);

  test('key: a narrow fall throws up a single cloud, a wide one a gush along its foot as long as it is wide, its look by chance', () => {
    const { objects, slots } = layGushes(createFalls([40, 180]), sets);
    const [narrow, wide] = objects;

    assert.strictEqual(objects.length, 2);
    assert.strictEqual(narrow.template, FALL_CLOUD);
    assert.ok(slots.length === 1 && wide.template === slots[0].proxy, wide.template);
    assert.ok(slots[0].half * 2 > 180 * 0.75 && slots[0].half * 2 <= 180, `${slots[0].half * 2} along`);
    assert.ok(Math.abs(Math.sin(wide.angle)) < 1e-6, `turned ${wide.angle}`);

    const looks = new Set(Array.from({ length: 20 }, (_, seed) => layGushes(createFalls([180], seed), sets).slots[0].style));

    assert.ok(looks.size >= 2, [...looks].join());
  });

  test('a stone standing in a wide fall throws up a cloud of its own, one beside it none', () => {
    const count = (rocks: readonly { x: number; y: number }[]) => layGushes(createFalls([180], 1, rocks), sets).objects.filter(({ template }) => template === FALL_CLOUD).length;

    assert.strictEqual(count([{ x: 30, y: -12 }]), 1);
    assert.strictEqual(count([{ x: 160, y: -12 }]), 0);
  });

  test('key: the map.ini makes a long gush emit along its whole length, more of it the longer it is', () => {
    const { slots } = layGushes(createFalls([140, 330]), sets);
    const text = writeSprayIni(slots);
    const bursts = [...text.matchAll(/BurstCount = \d+ (\d+)/g)].map((match) => Number(match[1]));

    assert.strictEqual(parseSageIni(text.split('\n'), loadSageIniSchema()).blocks.filter(({ keyword }) => keyword === 'Object').length, slots.length);
    for (const { proxy, module, half } of slots) {
      assert.match(text, new RegExp(`Object ${proxy}\\s+ReplaceModule ${module}`));
      assert.ok(text.includes(`X:-${half}`) && text.includes(`X:${half}`), `${half} either way`);
    }
    assert.ok(Math.max(...bursts) >= 5, bursts.join());
  });

  test('key: a bed takes the shape of its material, its deepest line at the outer bank of a bend, and a shallow river wades from bank to bank', () => {
    const nature = (material: RiverNature['materials'][0], isShallow = false): RiverNature => ({ materials: [material, material], isShallow, sides: 'level', sunk: 0 });
    const across = (river: RiverNature, bend = 0) =>
      Array.from({ length: 21 }, (_, at) => {
        const share = (at - 10) / 10;
        const depths = Array.from({ length: 40 }, (_, place) => getBedDepth([place * 173, place * 91], { nature: river, across: share * 60, halfWidth: 60, bend, ford: 0, fordDepth: 2.5, edge: 1.5, seed: 7 }));

        return { share, mean: depths.reduce((sum, depth) => sum + depth) / depths.length, most: Math.max(...depths) };
      });
    const deepest = (profile: ReturnType<typeof across>) => profile.reduce((best, each) => (each.mean > best.mean ? each : best));

    assert.ok(deepest(across(nature('rock'))).mean > deepest(across(nature('mud'))).mean + 4, 'rock is cut deeper than mud');
    assert.ok(across(nature('mud'))[4].mean / deepest(across(nature('mud'))).mean > across(nature('sand'))[4].mean / deepest(across(nature('sand'))).mean + 0.1, 'mud lies flatter than sand');
    assert.ok(deepest(across(nature('sand'), 0.9)).share < -0.3 && deepest(across(nature('sand'), -0.9)).share > 0.3);
    assert.ok(across(nature('rock', true)).every(({ most }) => most < 5), 'a shallow river wades');
    assert.ok(measureBends({ stations: [[0, 0], [40, 0], [70, 30], [70, 70]].map((point) => ({ point })) } as never)[1] > 0.3, 'a left turn counts up');
  });

  test('rivers of one form differ: their beds, their depth, how they lie in the land; a gorge is always deep between walls', () => {
    const rivers = Array.from({ length: 60 }, (_, seed) => pickRiverNature('winding', 40, false, seed));
    const gorges = Array.from({ length: 60 }, (_, seed) => pickRiverNature('gorge', 40, false, seed));

    assert.strictEqual(new Set(rivers.map(({ materials }) => materials[0])).size, Object.keys(BED_SHAPES).length);
    assert.strictEqual(new Set(rivers.map(({ sides }) => sides)).size, 3);
    assert.ok(rivers.some(({ isShallow }) => isShallow) && !gorges.some(({ isShallow }) => isShallow));
    assert.ok(gorges.every(({ sides, sunk }) => sides === 'cut' && sunk >= 12 && sunk <= 28));
    assert.ok(!Array.from({ length: 60 }, (_, seed) => pickRiverNature('broad', 40, true, seed)).some(({ isShallow }) => isShallow), 'no bridge over a wadeable river');
  });

  test('key: a river cut into the land lies between banks no unit climbs, but for its fords, where they fall to the water', () => {
    const terrain = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((seed) => () => getTerrain({ archetype: 'riverValley', seed })).map((make) => make()).find(({ shaped }) => shaped.river?.nature.sides === 'cut')!;
    const { terraceWater } = terrain.hydrology;
    const walked = terrain.shaped.walked;
    const isOpen = ([x, y]: WorldPoint) => isPassable(walked, walked.getCell(x, y));
    let walls = 0;
    let banks = 0;

    assert.deepStrictEqual(terrain.validation.failures, []);
    terraceWater.courses.filter(({ kind }) => kind === 'river').forEach(({ stations }) =>
      stations.forEach(({ point, normal, halfWidth }) => {
        for (const side of [-1, 1]) {
          const line = Array.from({ length: 8 }, (_, step): WorldPoint => [point[0] + normal[0] * side * (halfWidth + step * 10), point[1] + normal[1] * side * (halfWidth + step * 10)]);

          banks++;
          walls += line.some((each) => !isOpen(each)) ? 1 : 0;
        }
      }),
    );
    assert.ok(walls / banks > 0.45, `${walls} of ${banks} banks walled`);
    for (const { point, course, station } of terraceWater.fords) {
      const { normal, halfWidth } = terraceWater.courses[course].stations[station];

      assert.ok([-1, 1].every((side) => Array.from({ length: 10 }, (_, step) => step * 10).every((off) => isOpen([point[0] + normal[0] * side * (halfWidth + off), point[1] + normal[1] * side * (halfWidth + off)]))), `the ford at ${point}`);
    }
  });

  test('key: under a fall the river runs on at its lower level, even where its bed over the fall is as deep as rock is cut', () => {
    let checked = 0;

    for (const seed of [1, 2, 3, 4]) {
      const terrain = getTerrain({ archetype: 'riverValley', seed });

      for (const { flow, tiers, surfaces } of terrain.hydrology.falls) {
        const { lip } = tiers[tiers.length - 1];

        for (const down of [30, 40, 50, 60]) {
          const ground = groundAt(terrain, [lip[0] + flow[0] * down, lip[1] + flow[1] * down]);

          assert.ok(ground < surfaces.lower + 12, `seed ${seed}: ground ${ground} ${down} under a fall to ${surfaces.lower}`);
        }
        checked++;
      }
    }
    assert.ok(checked >= 4, `${checked} falls`);
  });

  test('key: open ground between the bases rises and falls in swells units walk over, never on a pad or a farm', () => {
    const { plan } = getTerrain({ archetype: 'openSteppe', players: 4, width: 450, height: 450 });
    const { width, height } = plan.grid;
    const { swells, raised } = raiseSwells(plan, new Float32Array(width * height), new Uint8Array(width * height), 5);
    let steepest = 0;

    assert.ok(swells.length >= 2, `${swells.length} swells`);
    assert.ok(raised.some((rise) => Math.abs(rise) > 8), 'hills or vales of more than 8');
    for (let at = 0; at < raised.length - width; at++) {
      assert.ok(!plan.terraces.merged[at] || !raised[at], 'a pad stays level');
      if (at % width < width - 1) {
        steepest = Math.max(steepest, Math.abs(raised[at + 1] - raised[at]), Math.abs(raised[at + width] - raised[at]));
      }
    }
    assert.ok(steepest < 5, `${steepest} a cell`);
  });

  test('key: a ramp is walkable all along but no plane: its slope changes along and across it', () => {
    const terrain = getTerrain({ archetype: 'highlandPlateaus', players: 4, width: 450, height: 450, seed: 2 });
    const walked = terrain.shaped.walked;
    const offs: number[] = [];
    let blocked = 0;

    const ramps = terrain.plan.routes.ramps.filter(({ centre }) => centre.every((each) => each > 300 && each < 3600));

    for (const { centre, direction, length, width, rise } of ramps) {
      const at = (along: number, across: number): WorldPoint => [centre[0] + direction[0] * along - direction[1] * across, centre[1] + direction[1] * along + direction[0] * across];
      const climb = rise * terrain.plan.settings.layerStep;
      const middle = groundAt(terrain, at(0, 0));
      let off = 0;

      for (let along = -length * 0.4; along <= length * 0.4; along += length * 0.1) {
        blocked += isPassable(walked, walked.getCell(...at(along, 0))) ? 0 : 1;
        for (const across of [-0.3, 0, 0.3]) {
          off = Math.max(off, Math.abs(groundAt(terrain, at(along, across * width)) - middle - (climb * along) / length));
        }
      }
      offs.push(off);
    }
    assert.strictEqual(blocked, 0, 'cells of ramps no unit climbs');
    assert.ok(offs.length >= 3 && offs.every((off) => off > 2), offs.map(Math.round).join());
  });
});
