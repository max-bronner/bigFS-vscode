import './provideRetailUsage';
import * as assert from 'assert';
import { DEFAULT_OBJECT_LIMITS } from '../../formats/map/mapCheck';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import { applyPreset, readPreset, savePreset } from '../../game/mapgen/generatorPresets';
import { PANEL_GENERATOR, generatePanelTerrain, readPanelSettings, resolvePanelBiomes, resolvePanelSettings, type PanelSettings } from '../../game/mapgen/panelGenerator';
import { planMap } from '../../game/mapgen/plan/planMap';
import {
  MAX_SKETCH_SHAPES,
  MAX_SKETCH_STARTS,
  decodeLayoutSketch,
  encodeLayoutSketch,
  listSymmetryCopies,
  type LayoutSketch,
  type SketchArea,
  type SketchLine,
  type SketchMarker,
  type SketchShape,
  type SketchSymmetry,
} from '../../game/mapgen/sketch/layoutSketch';
import type { SketchPoint } from '../../game/mapgen/sketch/sketchGeometry';
import { SKETCH_PALETTE, drawSketchImage, readPictureSize, readSketchImage, type SketchInk } from '../../game/mapgen/sketch/sketchImage';
import { SKETCH_GROUNDS, rasterizeSketch } from '../../game/mapgen/sketch/sketchRaster';
import { readLayoutSketch, traceSketchGrid } from '../../game/mapgen/sketch/sketchTrace';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { planGroundTypes } from '../../game/mapgen/world/planGroundTypes';
import { getWorldBudget } from '../../game/mapgen/world/populateWorld';
import { encodePng } from '../../node/png';

const disc = ([u, v]: SketchPoint, radius: number): SketchPoint[] =>
  Array.from({ length: 16 }, (_, at): SketchPoint => [u + radius * Math.cos((at * Math.PI) / 8), v + radius * Math.sin((at * Math.PI) / 8)]);

const box = ([u0, v0]: SketchPoint, [u1, v1]: SketchPoint): SketchPoint[] => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
];

const area = (kind: SketchArea, points: SketchPoint[], biome?: string): SketchShape => ({ kind: 'area', area: kind, points, isSmooth: true, ...(biome ? { biome } : {}) });
const line = (kind: SketchLine, points: SketchPoint[], width = 0.03): SketchShape => ({ kind: 'line', line: kind, points, width });
const marker = (kind: SketchMarker, point: SketchPoint): SketchShape => ({ kind: 'marker', marker: kind, point });
const starts = (...points: SketchPoint[]) => points.map((point) => marker('start', point));
const sketchOf = (shapes: SketchShape[], symmetry: SketchSymmetry = 'none'): LayoutSketch => ({ version: 2, symmetry, shapes });

const read = (sketch: LayoutSketch | undefined, value: Partial<PanelSettings> = {}): PanelSettings => {
  const settings = readPanelSettings({ width: 240, height: 240, border: 30, players: 2, seed: 11, archetype: 'openSteppe', ...value, ...(sketch ? { sketch: encodeLayoutSketch(sketch) } : {}) });

  assert.ok(!('refusal' in settings));
  return settings;
};

const plan = (sketch: LayoutSketch, value: Partial<PanelSettings> = {}) => planMap(resolvePanelSettings(read(sketch, value)), { castleRadius: DEFAULT_GENERATOR_RULES.castleRadius, farmRadius: DEFAULT_GENERATOR_RULES.farmRadius });

const toWorld = ([u, v]: SketchPoint): [number, number] => [u * 1800, (1 - v) * 1800];

const regionAt = (planned: ReturnType<typeof plan>, point: SketchPoint) => {
  const [x, y] = toWorld(point);

  return planned.graph.labels[Math.round(y / 10 + 30) * 240 + Math.round(x / 10 + 30)];
};

suite('Map generator layout sketch', function () {
  this.timeout(120_000);

  test('a sketch round-trips through its stored form, and one that is too large or malformed reads bounded (key test)', () => {
    const sketch = sketchOf([...starts([0.2, 0.3]), area('mountains', disc([0.2, 0.2], 0.1)), line('river', [[0, 0.6], [1, 0.7]]), area('biome', disc([0.8, 0.8], 0.1), 'dry')], 'mirrorX');
    const stored = JSON.parse(JSON.stringify(encodeLayoutSketch(sketch))) as LayoutSketch;

    assert.deepStrictEqual(decodeLayoutSketch(stored), encodeLayoutSketch(sketch));
    assert.strictEqual(decodeLayoutSketch('text'), undefined);
    const many = decodeLayoutSketch({ ...stored, shapes: Array.from({ length: 2000 }, () => marker('start', [0.5, 0.5])) })!;

    assert.strictEqual(many.shapes.length, MAX_SKETCH_STARTS, 'no more starts than players');
    const overfull = decodeLayoutSketch({ ...stored, shapes: Array.from({ length: 2000 }, () => marker('inn', [0.5, 0.5])) })!;

    assert.strictEqual(overfull.shapes.length, MAX_SKETCH_SHAPES);
    const bad = decodeLayoutSketch({
      ...stored,
      shapes: [
        area('water', Array.from({ length: 5000 }, (_, at): SketchPoint => [at / 5000, 0.5])),
        area('water', [[0, 0], [1, 1]]),
        { kind: 'marker', marker: 'castle', point: [0.5, 0.5] },
        marker('lair', [Number.NaN, 0.5]),
        marker('lair', [9, 0.5]),
        line('path', [[0, 0], [1.2, 1]], 99),
      ],
    })!;

    assert.deepStrictEqual(bad.shapes, [line('path', [[0, 0], [1, 1]], 0.15)], 'too many points, too few, unknown kinds and far points are dropped; a point a little off is kept on the area, a width bounded');
    assert.ok(!decodeLayoutSketch(stored, (id) => id !== 'dry')!.shapes.some((shape) => shape.kind === 'area' && shape.area === 'biome'));
  });

  test('a sketch of the first, painted form reads as shapes traced from its cells', () => {
    const runs = (values: number[]) => values.map((value) => `${(16).toString(36)}.${value}`).join(',');
    const ground = runs(Array.from({ length: 16 }, (_, row) => (row >= 4 && row < 12 ? 1 : 0)));
    const blank = runs(Array.from({ length: 16 }, () => 0));
    const read = readLayoutSketch({ columns: 16, rows: 16, ground, rivers: blank, cliffs: blank, forests: blank, biomes: blank, biomeIds: [], starts: [[0.5, 0.1]] })!;

    assert.deepStrictEqual(
      read.shapes.map((shape) => (shape.kind === 'area' ? shape.area : shape.kind === 'marker' ? shape.marker : shape.line)),
      ['start', 'water'],
    );
  });

  test('a sketch fills into cells by its smoothed outlines, its later areas over earlier ones, its lines at their width and its paths clearing mountains and forest (key test)', () => {
    const grid = rasterizeSketch(
      sketchOf([
        area('mountains', box([0, 0], [1, 0.5])),
        area('water', disc([0.5, 0.25], 0.15)),
        { kind: 'area', area: 'high', points: box([0, 0.6], [0.3, 1]), isSmooth: false },
        area('forest', box([0.5, 0.6], [1, 1])),
        line('path', [[0.75, 0], [0.75, 1]], 0.1),
        line('cliff', [[0.05, 0.55], [0.95, 0.55]], 0.01),
        ...starts([0.1, 0.9]),
        marker('inn', [0.6, 0.8]),
      ]),
      64,
      64,
    );
    const at = (u: number, v: number) => Math.floor(v * 64) * 64 + Math.floor(u * 64);
    const code = (ground: (typeof SKETCH_GROUNDS)[number]) => SKETCH_GROUNDS.indexOf(ground);

    assert.strictEqual(grid.ground[at(0.5, 0.25)], code('water'), 'the lake over the mountains');
    assert.strictEqual(grid.ground[at(0.1, 0.1)], code('mountains'));
    assert.strictEqual(grid.ground[at(0.01, 0.99)], code('high'));
    assert.strictEqual(grid.forests[at(0.99, 0.99)], 0, 'a smooth outline cuts its corners');
    assert.strictEqual(grid.forests[at(0.6, 0.8)], 1);
    assert.strictEqual(grid.ground[at(0.75, 0.1)], 0, 'the path clears the mountains');
    assert.strictEqual(grid.forests[at(0.75, 0.8)], 0, 'and the forest');
    assert.ok(grid.paths[at(0.79, 0.5)] && !grid.paths[at(0.85, 0.5)], 'a path is as wide as drawn');
    assert.ok(grid.cliffs[at(0.5, 0.55)] && !grid.cliffs[at(0.5, 0.6)]);
    assert.deepStrictEqual(grid.starts, [[0.1, 0.9]]);
    assert.deepStrictEqual(grid.markers, [{ marker: 'inn', point: [0.6, 0.8] }]);
  });

  test('a symmetry copies a shape to the other players\' parts, but not onto itself (key test)', () => {
    const copies = listSymmetryCopies(marker('start', [0.2, 0.2]), 'rotate4').map((shape) => (shape as { point: SketchPoint }).point.map((share) => Math.round(share * 100)));

    assert.deepStrictEqual(copies, [
      [80, 20],
      [80, 80],
      [20, 80],
    ]);
    assert.deepStrictEqual(listSymmetryCopies(marker('inn', [0.5, 0.5]), 'rotate3'), []);
    assert.deepStrictEqual(listSymmetryCopies(marker('inn', [0.5, 0.3]), 'mirrorX'), []);
    const [mirrored] = listSymmetryCopies(line('river', [[0.1, 0.2], [0.3, 0.4]]), 'mirrorY');

    assert.deepStrictEqual(mirrored, line('river', [[0.1, 0.8], [0.3, 0.6]]));
  });

  test('drawn starts are where the map\'s starts stand, any number of them, and the map is not symmetric without a symmetry (key test)', () => {
    const drawn: SketchPoint[] = [
      [0.3, 0.3],
      [0.62, 0.36],
      [0.35, 0.7],
      [0.7, 0.72],
      [0.5, 0.5],
    ];
    const settings = read(sketchOf(starts(...drawn)), { symmetry: { mode: 'set', value: 'rotational' } });
    const planned = planMap(resolvePanelSettings(settings));

    assert.strictEqual(settings.players, 5);
    assert.strictEqual(planned.anchors.imageKind, 'none');
    assert.deepStrictEqual(planned.anchors.starts, drawn.map((start) => toWorld(start).map(Math.round)));
    assert.strictEqual(planned.roles.startRegions.length, 5);
  });

  test('starts that follow the sketch\'s symmetry make the map symmetric and fair; starts that break it do not (key test)', () => {
    const drawn = sketchOf(starts([0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]), 'rotate4');
    const settings = read(drawn, { players: 4, width: 320, height: 320 });
    const terrain = generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false });

    assert.strictEqual(terrain.plan.anchors.imageKind, 'rotation');
    assert.deepStrictEqual(terrain.validation.failures, []);
    const broken = plan(sketchOf(starts([0.25, 0.25], [0.75, 0.3]), 'mirrorX'));

    assert.strictEqual(broken.anchors.imageKind, 'none');
    assert.match(broken.sketch!.notes.join(), /symmetry/);
  });

  test('uneven drawn starts fail no fairness rule, and a map of one drawn base keeps its places (key test)', () => {
    const uneven = generatePanelTerrain(read(sketchOf(starts([0.27, 0.27], [0.6, 0.3], [0.7, 0.73]))), DEFAULT_GENERATOR_RULES, { erode: false });

    assert.ok(uneven.validation.distanceSpread > 0.1, `walks vary by ${uneven.validation.distanceSpread}`);
    assert.doesNotMatch(uneven.validation.failures.join(), /walks|apart/);
    const campaign = generatePanelTerrain(read(sketchOf([...starts([0.3, 0.3]), marker('outpost', [0.7, 0.6]), marker('lair', [0.35, 0.75])])), DEFAULT_GENERATOR_RULES, { erode: false });

    assert.strictEqual(campaign.plan.settings.players, 1);
    assert.deepStrictEqual(campaign.plan.sites.map((site) => site.marker), ['outpost', 'lair']);
    const built = buildGeneratedMap(campaign.shaped, { mapName: 'campaign', world: { objects: getShippedObjectSets(campaign.shaped.settings.biomes), budget: getWorldBudget(DEFAULT_OBJECT_LIMITS) }, factions: [], factionSides: new Map() });

    assert.ok(['PlyrNeutral', 'PlyrCreeps'].every((name) => built.map.sides.some((side) => JSON.stringify([...side.entries]).includes(name))), 'the places have their owners');

    assert.deepStrictEqual(['creep', 'capture'].map((role) => built.world!.objects.filter((object) => object.role === role).length), [1, 1]);
  });

  test('a start drawn at the edge moves in for its castle and farms, and the report says so', () => {
    const planned = plan(sketchOf(starts([0.02, 0.5], [0.8, 0.5])));

    assert.ok(planned.anchors.starts[0][0] >= 140 + 300);
    assert.match(planned.sketch!.notes.join(), /start 1 moved/);
  });

  test('drawn water is a lake of water regions, mountains wild ground, high ground the top layer and low ground the bottom (key test)', () => {
    const drawn = sketchOf([
      ...starts([0.2, 0.2], [0.2, 0.8]),
      area('water', disc([0.62, 0.18], 0.16)),
      area('mountains', disc([0.62, 0.82], 0.16)),
      area('high', disc([0.88, 0.5], 0.12)),
      area('low', disc([0.5, 0.5], 0.1)),
    ]);
    const resolved = resolvePanelSettings(read(drawn, { options: { layers: { mode: 'set', value: 3 } } }));
    const planned = planMap(resolved);
    const water = regionAt(planned, [0.62, 0.18]);

    assert.strictEqual(planned.roles.roles[water], 'water');
    assert.ok(planned.water.lakes.some((lake) => lake.regions.includes(water)));
    assert.strictEqual(planned.roles.roles[regionAt(planned, [0.62, 0.82])], 'wild');
    assert.strictEqual(planned.layers.layers[regionAt(planned, [0.88, 0.5])], planned.layers.heights.length - 1);
    assert.strictEqual(planned.layers.layers[regionAt(planned, [0.5, 0.5])], 0);
  });

  test('a river line is planned as a course from off the edge, as wide as drawn', () => {
    const planned = plan(sketchOf([...starts([0.2, 0.5], [0.8, 0.5]), line('river', [[0.52, 1], [0.5, 0.5], [0.53, 0]], 0.06)]));
    const course = planned.water.courses.find((each) => each.stations.some(({ point }) => Math.abs(point[0] - 0.5 * 1800) < 120 && Math.abs(point[1] - 900) < 120));

    assert.ok(course, 'a course runs down the middle');
    assert.ok(course.stations[0].point[1] < 0 || course.stations[course.stations.length - 1].point[1] < 0, 'an end runs off the edge');
    assert.ok(planned.water.armOrbits.some((orbit) => orbit.includes(planned.water.courses.indexOf(course))));
  });

  test('a path keeps a walkable corridor through drawn mountains, a choke walls in the ground beside it and a ramp marker gets a ramp (key test)', () => {
    const wall = area('mountains', box([0.4, 0], [0.6, 1]));
    const path = line('path', [[0.2, 0.5], [0.8, 0.5]]);
    const shapes = [...starts([0.2, 0.5], [0.8, 0.5]), wall];
    const walled = plan(sketchOf(shapes));
    const routed = plan(sketchOf([...shapes, path, marker('choke', [0.5, 0.5])]));
    const middle = regionAt(routed, [0.5, 0.5]);

    assert.strictEqual(walled.roles.roles[regionAt(walled, [0.5, 0.5])], 'wild', 'without the path the wall closes the middle');
    assert.notStrictEqual(routed.roles.roles[middle], 'wild', 'the path keeps its corridor open');
    assert.ok(routed.routes.routes.some((route) => route.regions.includes(middle)), 'a route runs along the path');
    assert.ok(routed.routes.unreached.every((region) => region !== middle));
    const plateau = (shapes: SketchShape[] = []) => plan(sketchOf([...starts([0.2, 0.5], [0.8, 0.5]), area('high', box([0.4, 0.3], [0.6, 0.7])), ...shapes]), { width: 320, height: 320 });
    const nearMarker = (planned: ReturnType<typeof plan>) => planned.routes.ramps.filter((ramp) => Math.hypot(ramp.centre[0] - 0.4 * 2600, ramp.centre[1] - 1300) < 300);

    assert.strictEqual(nearMarker(plateau()).length, 0);
    assert.strictEqual(nearMarker(plateau([marker('ramp', [0.4, 0.5])])).length, 1);
  });

  test('drawn outposts, inns and lairs are the sites, at their markers, and a farm marker is farm room (key test)', () => {
    const planned = plan(sketchOf([...starts([0.2, 0.2], [0.8, 0.8]), marker('outpost', [0.5, 0.5]), marker('inn', [0.2, 0.75]), marker('lair', [0.8, 0.25]), marker('farm', [0.4, 0.15])]));
    const near = (point: SketchPoint) => (place: { point: [number, number] }) => Math.hypot(place.point[0] - toWorld(point)[0], place.point[1] - toWorld(point)[1]) < 350;

    assert.strictEqual(planned.sites.length, 3, 'the drawn sites alone');
    assert.ok(planned.sites.some((site) => site.kind === 'centre' && site.marker === 'outpost' && near([0.5, 0.5])(site)));
    assert.ok(planned.sites.some((site) => site.kind === 'centre' && site.marker === 'inn' && near([0.2, 0.75])(site)));
    assert.ok(planned.sites.some((site) => site.kind === 'creep' && near([0.8, 0.25])(site)));
    assert.ok(planned.farms.some((farm) => farm.start === 0 && Math.hypot(farm.centre[0] - toWorld([0.4, 0.15])[0], farm.centre[1] - toWorld([0.4, 0.15])[1]) < 1));
  });

  test('drawn biomes paint the ground where they are drawn, the rest by climate, and join the mix (key test)', () => {
    const settings = read(sketchOf([...starts([0.2, 0.5], [0.4, 0.5]), { kind: 'area', area: 'biome', points: box([0.7, -0.2], [1.2, 1.2]), isSmooth: false, biome: 'dry' }]), {
      biomes: ['temperate', 'snow'],
    });

    assert.deepStrictEqual(resolvePanelBiomes(settings).slice(-1), ['dry']);
    const terrain = generatePanelTerrain(settings, DEFAULT_GENERATOR_RULES, { erode: false });
    const sets = resolveGroundSets(terrain.shaped.settings.biomes);
    const ground = planGroundTypes(terrain.shaped, sets);
    const dry = sets.findIndex((set) => set.id === 'dry');
    const share = (columns: [number, number]) => {
      let count = 0;
      let hits = 0;

      for (let row = 40; row < 200; row++) {
        for (let column = columns[0]; column < columns[1]; column++) {
          count++;
          hits += ground.biomes[row * 240 + column] === dry ? 1 : 0;
        }
      }
      return hits / count;
    };

    assert.ok(share([200, 208]) > 0.95, `the drawn east is dry: ${share([200, 208])}`);
    assert.ok(share([32, 120]) < 0.05, `the west is not: ${share([32, 120])}`);
  });

  test('drawn forests take more trees than the same map without, and the same sketch and seed make the same map', () => {
    const plain = sketchOf(starts([0.2, 0.2], [0.8, 0.2]));
    const forested = sketchOf([...plain.shapes, area('forest', disc([0.5, 0.72], 0.19))]);
    const world = { objects: getShippedObjectSets(['temperate']), budget: getWorldBudget(DEFAULT_OBJECT_LIMITS) };
    const preview = (sketch: LayoutSketch) => PANEL_GENERATOR.preview({ id: 1, settings: read(sketch), rules: DEFAULT_GENERATOR_RULES, world });
    const treesIn = (result: ReturnType<typeof preview>) => {
      const [cx, cy] = toWorld([0.5, 0.72]);
      const tree = result.roleNames.indexOf('tree');

      return [...result.objects.roles].filter((role, at) => role === tree && Math.hypot(result.objects.xs[at] - cx, result.objects.ys[at] - cy) < 250).length;
    };
    const drawn = preview(forested);

    assert.ok(treesIn(drawn) > treesIn(preview(plain)) + 20, `${treesIn(drawn)} trees drawn, ${treesIn(preview(plain))} without`);
    assert.deepStrictEqual(Array.from(preview(forested).samples), Array.from(drawn.samples));
  });

  test('a picture reads by the palette into shapes: areas traced round their patches, strokes into lines, red blobs as starts in reading order (key test)', () => {
    const [width, height] = [256, 256];
    const pixels = new Uint8Array(width * height * 4);
    const paint = (ink: SketchInk, x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          pixels.set([...SKETCH_PALETTE[ink], 255], (y * width + x) * 4);
        }
      }
    };

    paint('blank', 0, 0, width, height);
    paint('water', 0, 0, 128, 64);
    paint('mountains', 128, 192, 256, 256);
    paint('river', 100, 0, 101, 256);
    pixels.set([10, 20, 240, 255], (200 * width + 10) * 4);
    paint('start', 200, 20, 206, 26);
    paint('start', 20, 120, 26, 126);
    paint('start', 230, 230, 236, 236);
    const sketch = traceSketchGrid(readSketchImage({ width, height, pixels }, 32, 32));
    const grid = rasterizeSketch(sketch, 32, 32);
    const river = sketch.shapes.find((shape) => shape.kind === 'line' && shape.line === 'river');

    assert.ok(sketch.shapes.some((shape) => shape.kind === 'area' && shape.area === 'water' && shape.points.length < 12), 'the lake a few handles');
    assert.strictEqual(grid.ground[3 * 32 + 3], 1, 'water in the north-west');
    assert.strictEqual(grid.ground[30 * 32 + 25], 3, 'mountains in the south-east');
    assert.strictEqual(grid.ground[16 * 32 + 30], 0, 'blank elsewhere');
    assert.ok(river && river.kind === 'line' && river.points.length <= 4 && Math.abs(river.points[0][1] - river.points[river.points.length - 1][1]) > 0.9, 'the river one line the whole length');
    assert.deepStrictEqual(
      grid.starts.map(([u, v]) => [Math.round(u * 256), Math.round(v * 256)]),
      [
        [203, 23],
        [23, 123],
        [233, 233],
      ],
    );
  });

  test('an exported picture reads back as the same cells, and its size reads from its header', () => {
    const grid = rasterizeSketch(
      sketchOf([...starts([0.25, 0.25], [0.75, 0.6]), area('high', disc([0.3, 0.6], 0.1)), area('low', disc([0.7, 0.3], 0.1)), area('forest', disc([0.7, 0.8], 0.08)), line('cliff', [[0.08, 0.08], [0.08, 0.92]], 0.005), line('path', [[0.2, 0.95], [0.9, 0.95]])]),
      64,
      64,
    );
    const image = drawSketchImage(grid);
    const back = readSketchImage(image, 64, 64);

    assert.deepStrictEqual([back.ground, back.forests, back.cliffs, back.paths], [grid.ground, grid.forests, grid.cliffs, grid.paths]);
    assert.deepStrictEqual(
      back.starts.map((start) => start.map((share) => Math.round(share * 100))),
      grid.starts.map((start) => start.map((share) => Math.round(share * 100))),
    );
    assert.deepStrictEqual(readPictureSize(encodePng(image)), [image.width, image.height]);
    assert.throws(() => readSketchImage({ width: 5000, height: 1, pixels: new Uint8Array(20_000) }, 64, 64));
  });

  test('a preset keeps the sketch, and applying one without a sketch keeps the sketch drawn', () => {
    const settings = read(sketchOf(starts([0.3, 0.3], [0.7, 0.7])));
    const [saved] = savePreset([], 'Drawn', settings);

    assert.deepStrictEqual(readPreset(JSON.parse(JSON.stringify(saved)))?.settings.sketch, settings.sketch);
    const plain = readPreset({ name: 'Plain', settings: { archetype: 'lakeBasin' } })!;

    assert.deepStrictEqual(applyPreset(settings, plain).sketch, settings.sketch);
  });
});
