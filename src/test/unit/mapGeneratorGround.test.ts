import './provideRetailUsage';
import * as assert from 'assert';
import { MAX_TEXTURE_TILES } from '../../formats/map/mapCheck';
import { readTerrainField } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { EDGE_ENDS, createHardEdgeReader } from '../../game/terrain/hardEdges';
import type { EdgeTextures } from '../../game/terrain/hardEdges';
import { HEIGHT_STEP, type ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { WATER_LOOKS } from '../../game/mapgen/waterLooks';
import { pickBiomeWaterLook } from '../../game/mapgen/biomes/biomeProfiles';
import { buildGeneratedMap, type MapBuild } from '../../game/mapgen/world/buildGeneratedMap';
import { GROUND_SET_IDS, resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { mergeCrowdedCells } from '../../game/mapgen/world/paintGround';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { CLIFF_SLOPE, GROUND_PARTS, MIN_PATCH, mergeSpeckles, type GroundPlan } from '../../game/mapgen/world/planGroundTypes';
import { createFieldWarp, warpField } from '../../game/mapgen/plan/naturalFields';
import { measureChamfer } from '../../game/mapgen/plan/planGrid';
import { readMapSurveyInput } from '../../game/mapsurvey/readMapSurveyInput';
import { surveyMap } from '../../game/mapsurvey/surveyMap';
import { CLIFF_RECORD_RANGE, SHEER_RANGE } from '../../game/terrain/cliffRecords';
import { getShaped } from './generatorFixtures';

const countUnfadedEdges = (width: number, height: number, textures: EdgeTextures) => {
  const reader = createHardEdgeReader(textures, width);
  const isFading = (cell: number, type: number, corners: readonly number[]) =>
    [Number(textures.blends[cell]), Number(textures.extraBlends[cell])].some((index) => index && reader.getRecordType(index) === type && corners.some((corner) => reader.getRecordCorners(index) & (1 << corner)));
  let count = 0;

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      for (const side of ['east', 'north'] as const) {
        const at = y * width + x;
        const other = side === 'east' ? at + 1 : at + width;
        const [type, otherType] = [reader.getType(at), reader.getType(other)];

        if ((side === 'east' ? x + 2 < width : y + 2 < height) && type >= 0 && otherType >= 0 && type !== otherType) {
          count += isFading(at, otherType, EDGE_ENDS[side].map(([corner]) => corner)) || isFading(other, type, EDGE_ENDS[side].map(([, corner]) => corner)) ? 0 : 1;
        }
      }
    }
  }
  return count;
};

const build = (terrain: ShapedTerrain): MapBuild => buildGeneratedMap(terrain, { mapName: 'Map:Generated', factions: [], factionSides: new Map() });

const listSetNames = (id: string): Set<string> => {
  const [set] = resolveGroundSets([id]);

  return new Set([...set.grass.map(([name]) => name), ...set.meadow, ...set.floor, ...set.dirt, ...set.path, ...set.stone, ...set.ford, ...set.shore, ...set.bed, ...set.rock, ...set.cliff, ...set.snow]);
};

const slopeAt = (terrain: ShapedTerrain, x: number, y: number) => {
  const { width } = terrain.settings;
  const corners = [terrain.samples[y * width + x], terrain.samples[y * width + x + 1], terrain.samples[(y + 1) * width + x], terrain.samples[(y + 1) * width + x + 1]];

  return ((Math.max(...corners) - Math.min(...corners)) * HEIGHT_STEP) / 10;
};

suite('Map generator ground', () => {
  let river: { terrain: ShapedTerrain; built: MapBuild };

  suiteSetup(function () {
    this.timeout(60_000);
    const terrain = getShaped();

    river = { terrain, built: build(terrain) };
  });

  test('lakes take a shipped lake look and the water alpha of maps with lakes alone; their body covers the basin', function () {
    this.timeout(60_000);
    const terrain = getShaped({ archetype: 'lakeBasin' });
    const { map } = build(terrain);
    const lakeShaders = ['wtr_Riv_pond.W3D', 'Wtr_Celduin.W3D', 'Wtr_Arnor.W3D', 'Wtr_Argonath.W3D', 'Wtr_Moat.W3D', 'Wtr_Ettenmoors.W3D'];

    for (const biome of ['temperate', 'woodland', 'dry', 'alpine', 'snow', 'wasteland']) {
      for (let seed = 0; seed < 12; seed++) {
        assert.ok(lakeShaders.includes(pickBiomeWaterLook(seed, biome, 'lake').fxShader), `${biome} ${seed}`);
      }
    }
    assert.notStrictEqual(pickBiomeWaterLook(1, 'woodland', 'lake'), WATER_LOOKS.mirkwood);
    assert.ok(map.environment!.waterMaxAlphaDepth! >= 9 && map.environment!.waterMaxAlphaDepth! <= 13);
    assert.ok(map.environment!.deepWaterAlpha! >= 0.66 - 1e-6 && map.environment!.deepWaterAlpha! <= 0.84 + 1e-6);
    const { ground } = terrain;
    const lakes = terrain.terraces.water.lakes;

    for (const lake of lakes) {
      const cell = ground.getCell(...lake.centre);

      assert.ok(ground.flags[cell] & 2, 'the lake middle is wet');
    }
  });

  test('every cell is painted from the chosen biome set, every steep cell with one of its cliff types, the map edge with the first', () => {
    const { terrain, built } = river;
    const names = listSetNames('temperate');
    const { ground } = built;
    const { width, height } = terrain.settings;
    const [{ cliff }] = resolveGroundSets(['temperate']);
    const cliffNames = new Set(cliff);

    assert.ok(ground.names.every((name) => names.has(name)), ground.names.filter((name) => !names.has(name)).join());
    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        if (slopeAt(terrain, x, y) >= CLIFF_SLOPE + 0.01) {
          assert.ok(cliffNames.has(ground.names[ground.types[y * width + x]]), `${x}, ${y}`);
        }
      }
    }
    const usedCliffs = ground.names.filter((name) => cliffNames.has(name));

    assert.ok(usedCliffs.length >= 2, `cliff types ${usedCliffs.join()}`);
    let edge = 0;
    let first = 0;

    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < terrain.settings.border / 2; x++) {
        if (GROUND_PARTS[ground.parts[y * width + x]] === 'cliff') {
          edge++;
          first += ground.names[ground.types[y * width + x]] === cliff[0] ? 1 : 0;
        }
      }
    }
    assert.ok(edge > 0 && first / edge > 0.9, `${first} of ${edge} edge cliff cells take the first cliff type`);
  });

  test('every sheer cliff face carries a cliff record of its own cliff type, the commonest first (key test)', () => {
    const { terrain, built } = river;
    const { ground } = built;
    const blendTiles = built.map.blendTiles!;
    const { width, height } = terrain.settings;
    const classOf = (tile: number) => blendTiles.textureClasses.findIndex((each) => tile >> 2 >= each.firstTile && tile >> 2 < each.firstTile + each.tileCount);
    const cliffNames = new Set(resolveGroundSets(['temperate'])[0].cliff);
    const counts = new Map<number, number>();
    let faces = 0;

    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const at = y * width + x;
        const index = blendTiles.cliffs[at];
        const corners = [terrain.samples[at], terrain.samples[at + 1], terrain.samples[at + width], terrain.samples[at + width + 1]];
        const range = Math.max(...corners) - Math.min(...corners);
        const isCliff = GROUND_PARTS[ground.parts[at]] === 'cliff';

        assert.ok(!(isCliff && range >= SHEER_RANGE) || index > 0, `${x}, ${y} sheer without a record`);
        assert.ok(!index || (isCliff && range >= CLIFF_RECORD_RANGE), `${x}, ${y} gentle with a record`);
        if (index) {
          const recordClass = classOf(blendTiles.cliffRecords[index - 1].tile);

          assert.strictEqual(recordClass, classOf(blendTiles.tiles[at]), `${x}, ${y}`);
          counts.set(recordClass, (counts.get(recordClass) ?? 0) + 1);
          faces++;
        }
      }
    }
    assert.ok(faces > 100, `${faces} faces`);
    assert.strictEqual(blendTiles.cliffRecords.length, faces);
    const first = classOf(blendTiles.cliffRecords[0].tile);

    assert.ok(cliffNames.has(blendTiles.textureClasses[first].name));
    assert.strictEqual(counts.get(first), Math.max(...counts.values()));
  });

  test('each sheer face is painted in one cliff type, the steep cells along its lip and foot too (key test)', () => {
    const { terrain, built } = river;
    const blendTiles = built.map.blendTiles!;
    const { width, height } = terrain.settings;
    const classOf = (tile: number) => blendTiles.textureClasses.findIndex((each) => tile >> 2 >= each.firstTile && tile >> 2 < each.firstTile + each.tileCount);
    const rangeOf = (at: number) => {
      const corners = [terrain.samples[at], terrain.samples[at + 1], terrain.samples[at + width], terrain.samples[at + width + 1]];

      return Math.max(...corners) - Math.min(...corners);
    };
    const seen = new Uint8Array(width * height);
    let faces = 0;
    let lips = 0;

    for (let first = 0; first < width * height; first++) {
      if (!blendTiles.cliffs[first] || seen[first]) {
        continue;
      }
      const face = [first];
      const faceClass = classOf(blendTiles.tiles[first]);

      seen[first] = 1;
      for (let at = 0; at < face.length; at++) {
        const cell = face[at];

        for (const next of [cell - 1, cell + 1, cell - width, cell + width]) {
          if (next < 0 || next >= width * height || Math.abs((next % width) - (cell % width)) > 1 || seen[next]) {
            continue;
          }
          if (blendTiles.cliffs[next]) {
            seen[next] = 1;
            face.push(next);
          } else if (rangeOf(next) >= SHEER_RANGE / 2 && next % width < width - 1 && Math.floor(next / width) < height - 1) {
            assert.strictEqual(classOf(blendTiles.tiles[next]), faceClass, `lip ${next % width}, ${Math.floor(next / width)} range ${rangeOf(next)} part ${built.ground.parts[next]} around ${[next - 1, next + 1, next - width, next + width].map((each) => `${classOf(blendTiles.tiles[each])}${blendTiles.cliffs[each] ? "r" : ""}`).join(" ")}`);
            lips++;
          }
        }
        assert.strictEqual(classOf(blendTiles.tiles[cell]), faceClass, `face cell ${cell % width}, ${Math.floor(cell / width)}`);
      }
      faces++;
    }
    assert.ok(faces > 3, `${faces} faces, ${lips} lip cells`);
  });

  test('the painted ground matches the shipped maps: classes, variety per window and blends, every texture edge faded, tiles in budget', () => {
    const { built } = river;
    const survey = surveyMap(readMapSurveyInput(built.map)!);
    const blendTiles = built.map.blendTiles!;

    assert.ok(survey.textures!.used >= 25 && survey.textures!.used <= 45, `${survey.textures!.used} classes`);
    assert.ok(survey.textures!.perWindow >= 3 && survey.textures!.perWindow <= 5, `${survey.textures!.perWindow} per window`);
    assert.ok(survey.textures!.blended >= 0.25 && survey.textures!.blended <= 0.45, `${survey.textures!.blended} blended`);
    assert.strictEqual(countUnfadedEdges(built.map.heights!.width, built.map.heights!.height, blendTiles), 0);
    assert.ok(blendTiles.bitmapTileCount <= MAX_TEXTURE_TILES);
  });

  test('water, shores, trails and bases take their parts: bed or ford under water, shore beside it, trodden ground under each castle', () => {
    const { terrain, built } = river;
    const { ground } = built;
    const { width, height, border } = terrain.settings;
    const part = (at: number) => GROUND_PARTS[ground.parts[at]];
    let wet = 0;
    let wetPainted = 0;

    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const at = y * width + x;

        if (terrain.ground.flags[y * (width - 1) + x] & 2 && slopeAt(terrain, x, y) < CLIFF_SLOPE) {
          wet++;
          wetPainted += part(at) === 'bed' || part(at) === 'ford' ? 1 : 0;
        }
      }
    }
    assert.ok(wet > 100 && wetPainted / wet > 0.97, `${wetPainted} of ${wet} wet cells are bed or ford`);
    assert.ok(ground.parts.some((value) => GROUND_PARTS[value] === 'shore'));
    assert.ok(ground.parts.some((value) => GROUND_PARTS[value] === 'ford'));
    for (const [sx, sy] of terrain.graph.anchors.starts) {
      const at = Math.round(sy / 10 + border) * width + Math.round(sx / 10 + border);

      assert.strictEqual(part(at), 'path', 'the castle stands on trodden ground');
    }
  });

  test('snow lies only where the biome lays it: none by default, the mountains above the top layer for snowy mountains, everywhere for snow', function () {
    this.timeout(90_000);
    const isSnow = (name: string) => /^Snow/i.test(name);
    const temperate = river.built.ground;

    assert.ok(!temperate.names.some(isSnow));
    const alpine = getShaped({ seed: 2, options: { mountains: { mode: 'set', value: 'high' } } }, { biomes: ['alpine'] });
    const alpineGround = build(alpine).ground;
    const top = alpine.terraces.layerHeights[alpine.terraces.layerHeights.length - 1];
    const { width } = alpine.settings;
    let snowy = 0;

    alpineGround.types.forEach((type, at) => {
      if (isSnow(alpineGround.names[type])) {
        snowy++;
        assert.ok(alpine.samples[at] * HEIGHT_STEP > top + 40, `snow at ${at % width}, ${Math.floor(at / width)} below the line`);
      }
    });
    assert.ok(snowy > 100, `${snowy} snowy cells`);
    const snow = build(getShaped({ seed: 2 }, { biomes: ['snow'] })).ground;
    const grass = snow.parts.filter((value) => GROUND_PARTS[value] === 'grass').length;
    const snowGrass = snow.types.filter((type, at) => GROUND_PARTS[snow.parts[at]] === 'grass' && isSnow(snow.names[type])).length;

    assert.ok(grass > 0 && snowGrass === grass, 'the snow biome lays snow for its grass');
  });

  test('two biomes meet over a belt where both their grasses interleave', function () {
    this.timeout(60_000);
    const terrain = getShaped({ seed: 7 }, { biomes: ['temperate', 'dry'] });
    const { ground } = build(terrain);
    const [temperate, dry] = resolveGroundSets(['temperate', 'dry']).map((set) => new Set(set.grass.map(([name]) => name)));
    const families = (name: string) => (temperate.has(name) ? 0 : dry.has(name) ? 1 : -1);
    const { width, height } = terrain.settings;
    let mixed = 0;

    for (let y = 0; y + 8 <= height; y += 8) {
      for (let x = 0; x + 8 <= width; x += 8) {
        const seen = new Set<number>();

        for (let dy = 0; dy < 8; dy++) {
          for (let dx = 0; dx < 8; dx++) {
            const at = (y + dy) * width + x + dx;

            if (GROUND_PARTS[ground.parts[at]] === 'grass') {
              seen.add(families(ground.names[ground.types[at]]));
            }
          }
        }
        mixed += seen.has(0) && seen.has(1) ? 1 : 0;
      }
    }
    assert.ok(ground.names.some((name) => families(name) === 0) && ground.names.some((name) => families(name) === 1));
    assert.ok(mixed >= 12, `${mixed} windows where the biomes interleave`);
  });

  test('the ground lies in patches of a brush\'s size, as the shipped maps\': little speckle, the median cell in a patch of a few hundred cells (key test)', () => {
    const { patches } = surveyMap(readMapSurveyInput(river.built.map)!).textures!;

    assert.ok(patches.speckle <= 0.025, `${patches.speckle} of the cells in speckle`);
    assert.ok(patches.cellMedianCells >= 150 && patches.cellMedianCells <= 2000, `the median cell in a patch of ${patches.cellMedianCells}`);
    assert.ok(patches.medianCells >= 17 && patches.medianCells <= 60, `median patch ${patches.medianCells}`);
  });

  test('the ground follows the terrain: rock beside the cliffs, meadow nearer the water than grass', () => {
    const { terrain, built } = river;
    const { ground } = built;
    const { width, height } = terrain.settings;
    const part = (at: number) => GROUND_PARTS[ground.parts[at]];
    const wet = Uint8Array.from({ length: width * height }, (_, at) => (terrain.ground.flags[Math.min(height - 2, Math.floor(at / width)) * (width - 1) + Math.min(width - 2, at % width)] & 2 ? 1 : 0));
    const toWater = measureChamfer(wet, width, height, 1);
    let beside = 0;
    let rocky = 0;

    for (let y = 1; y < height - 2; y++) {
      for (let x = 1; x < width - 2; x++) {
        const at = y * width + x;

        if (wet[at] || slopeAt(terrain, x, y) >= CLIFF_SLOPE || part(at) === 'path') {
          continue;
        }
        if ([[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].some(([nx, ny]) => slopeAt(terrain, nx, ny) >= CLIFF_SLOPE)) {
          beside++;
          rocky += part(at) === 'rock' || part(at) === 'cliff' ? 1 : 0;
        }
      }
    }
    assert.ok(beside > 200 && rocky / beside > 0.6, `${rocky} of ${beside} cells beside a cliff are rock`);
    const meadowShare = (isNear: boolean) => {
      const cells = [...ground.parts.keys()].filter((at) => (part(at) === 'grass' || part(at) === 'meadow') && toWater[at] <= 10 === isNear);

      return cells.filter((at) => part(at) === 'meadow').length / Math.max(1, cells.length);
    };

    assert.ok(meadowShare(true) > meadowShare(false) * 1.5, `meadow is ${meadowShare(true)} of the grass by the water and ${meadowShare(false)} further out`);
  });

  test('the woods\' floor lies under the groves and nowhere far from a tree (key test)', function () {
    this.timeout(180_000);
    const budget = { total: 4000, trees: 1000, shrubs: 1800, props: 3500, treeModels: 56, shrubModels: 56, propModels: 84 };
    const counts = [river.terrain, getShaped({ seed: 3 })].map((terrain) => {
      const built = buildGeneratedMap(terrain, { mapName: 'Map:Generated', factions: [], factionSides: new Map(), world: { objects: getShippedObjectSets(terrain.settings.biomes), budget } });
      const { ground } = built;
      const { width, border } = terrain.settings;
      const trees = built.world!.objects.filter((object) => object.role === 'tree' || object.role === 'deadTree').map((object): [number, number] => [object.x, object.y]);
      const floors = new Set(resolveGroundSets(terrain.settings.biomes).flatMap((set) => set.floor));
      const cellOf = ([x, y]: [number, number]) => Math.round(y / 10 + border) * width + Math.round(x / 10 + border);
      const isFloor = (at: number) => GROUND_PARTS[ground.parts[at]] === 'floor';
      let floorCells = 0;
      let nearTrees = 0;

      ground.parts.forEach((_, at) => {
        if (!isFloor(at)) {
          return;
        }
        floorCells++;
        assert.ok(floors.has(ground.names[ground.types[at]]), `${ground.names[ground.types[at]]} is no floor type`);
        const point: [number, number] = [((at % width) - border) * 10, (Math.floor(at / width) - border) * 10];

        nearTrees += trees.some(([x, y]) => Math.hypot(x - point[0], y - point[1]) < 90) ? 1 : 0;
      });
      const inGroves = trees.filter((tree) => trees.filter((other) => Math.hypot(other[0] - tree[0], other[1] - tree[1]) < 50).length >= 4);
      const onFloor = inGroves.filter((tree) => isFloor(cellOf(tree)) || ground.parts[cellOf(tree)] > GROUND_PARTS.indexOf('dirt')).length;

      return { floorCells, nearTrees, inGroves: inGroves.length, onFloor };
    });
    const total = (key: keyof (typeof counts)[number]) => counts.reduce((sum, count) => sum + count[key], 0);

    assert.ok(total('nearTrees') / Math.max(1, total('floorCells')) > 0.95, `${total('nearTrees')} of ${total('floorCells')} floor cells within 90 units of a tree`);
    assert.ok(counts.every((count) => count.floorCells > 50), `${counts.map((count) => count.floorCells).join(', ')} floor cells`);
    assert.ok(total('inGroves') > 30 && total('onFloor') / total('inGroves') > 0.7, `${total('onFloor')} of ${total('inGroves')} trees in groves stand on the floor`);
  });

  test('a patch of the open ground smaller than a brush joins the type round it most; a larger one and the parts not open stay', () => {
    const width = 6;
    const height = 4;
    const types = Uint16Array.from([0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 3, 2, 2, 2, 0, 0, 0, 2, 2, 2, 0, 0, 0]);
    const parts = Uint8Array.from(types, (type) => (type === 3 ? 2 : 0));

    assert.strictEqual(mergeSpeckles({ width, height, types, parts }, (value) => value === 0, MIN_PATCH), 2);
    assert.deepStrictEqual([...types], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 2, 2, 2, 0, 0, 0, 2, 2, 2, 0, 0, 0]);
  });

  test('a warp along a symmetric potential keeps a symmetric field symmetric', () => {
    const width = 40;
    const height = 30;
    const mirror = (at: number) => Math.floor(at / width) * width + (width - 1 - (at % width));
    const symmetric = (wave: (x: number, y: number) => number) =>
      Float32Array.from({ length: width * height }, (_, at) => {
        const x = Math.abs((at % width) - (width - 1) / 2);

        return wave(x, Math.floor(at / width));
      });
    const potential = symmetric((x, y) => Math.sin(x * 0.4) * Math.cos(y * 0.3));
    const field = symmetric((x, y) => Math.cos(x * 0.25 + y * 0.2));
    const warp = createFieldWarp(potential, width, height, 3);
    const warped = warpField(field, warp, width, height);

    assert.ok(warp.dx.some((value) => Math.abs(value) > 1), 'the warp moves the readings');
    warped.forEach((value, at) => assert.ok(Math.abs(value - warped[mirror(at)]) < 2e-3, `${value} against ${warped[mirror(at)]} at ${at}`));
  });

  test('a crowded cell takes the type lying highest over it, so its blends fit in two layers (key test)', () => {
    const width = 3;
    const height = 3;
    const plan: GroundPlan = {
      width,
      height,
      names: ['a', 'b', 'c', 'd'],
      types: Uint16Array.from([0, 1, 0, 2, 0, 3, 0, 0, 0]),
      ranks: Uint8Array.from([1, 2, 1, 3, 1, 4, 1, 1, 1]),
      parts: new Uint8Array(9),
      biomes: new Uint8Array(9),
    };

    assert.ok(mergeCrowdedCells(plan) >= 1);
    assert.strictEqual(plan.types[4], 3);
    assert.strictEqual(plan.ranks[4], 4);
    const roomy: GroundPlan = { ...plan, types: Uint16Array.from([0, 1, 0, 2, 0, 0, 0, 0, 0]), ranks: Uint8Array.from([1, 2, 1, 3, 1, 1, 1, 1, 1]) };

    assert.strictEqual(mergeCrowdedCells(roomy), 0);
  });

  test('ground sets resolve to the types the load order holds; snow stays empty for a biome without it', () => {
    const [full] = resolveGroundSets(['temperate']);
    const [grass, weight] = full.grass[1];
    const held = new Set([grass, full.cliff[1]].map((name) => name.toLowerCase()));
    const [set] = resolveGroundSets(['temperate'], (name) => held.has(name.toLowerCase()));

    assert.deepStrictEqual(set.grass, [[grass, weight]]);
    assert.deepStrictEqual(set.cliff, [full.cliff[1]]);
    assert.deepStrictEqual(set.dirt, [grass]);
    assert.deepStrictEqual(set.snow, []);
    assert.strictEqual(resolveGroundSets(['nothing'])[0].id, 'temperate');
    assert.ok(resolveGroundSets(GROUND_SET_IDS).filter((each) => each.snow.length).every((each) => each.id === 'alpine'));
    assert.ok(readTerrainField(getMapTerrain(river.built.map), 'flags')!.some((value) => value & 1));
  });
});
