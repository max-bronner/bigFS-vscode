import './provideRetailUsage';
import * as assert from 'assert';
import type { Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import { getShippedCatalogue } from '../../game/mapgen/catalogue/shippedCatalogue';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { readTerrainField } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { createHardEdgeReader } from '../../game/terrain/hardEdges';
import type { EdgeTextures } from '../../game/terrain/hardEdges';
import { HEIGHT_STEP, type ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { WATER_LOOKS } from '../../game/mapgen/waterLooks';
import { pickBiomeWaterLook } from '../../game/mapgen/biomes/biomeProfiles';
import { buildGeneratedMap, type MapBuild } from '../../game/mapgen/world/buildGeneratedMap';
import { BRIDGED_CONTRAST, GROUND_SET_IDS, listGroundSetTypes, measureContrast, resolveGroundSets } from '../../game/mapgen/world/groundSets';
import { paintGround } from '../../game/mapgen/world/paintGround';
import { bridgeContrasts, dropThinParts } from '../../game/mapgen/world/softenGround';
import { getShippedObjectSets } from '../../game/mapgen/world/objectSets';
import { DEFAULT_OBJECT_LIMITS, MAX_TEXTURE_TILES } from '../../formats/map/mapCheck';
import { getWorldBudget } from '../../game/mapgen/world/populateWorld';
import { CLIFF_SLOPE, GROUND_PARTS, MIN_PATCH, findWalls, mergeSpeckles, planGroundTypes, ROCKY_INCLINE, type GroundPlan } from '../../game/mapgen/world/planGroundTypes';
import type { GenerationSettings } from '../../game/mapgen/generationSettings';
import { createRandom } from '../../game/mapgen/noise';
import { createFieldWarp, warpField } from '../../game/mapgen/plan/naturalFields';
import { measureChamfer } from '../../game/mapgen/plan/planGrid';
import { readMapSurveyInput } from '../../game/mapsurvey/readMapSurveyInput';
import { surveyMap } from '../../game/mapsurvey/surveyMap';
import { CLIFF_RECORD_RANGE, SHEER_RANGE } from '../../game/terrain/cliffRecords';
import { getShaped } from './generatorFixtures';

const countCutEdges = (width: number, height: number, textures: EdgeTextures) => {
  const drawn = (values: ArrayLike<number>) => Array.from(values, (value, at) => (Number(textures.cliffs[at]) ? 0 : Number(value)));
  const reader = createHardEdgeReader({ ...textures, blends: drawn(textures.blends), extraBlends: drawn(textures.extraBlends), cliffs: new Uint32Array(textures.cliffs.length) }, width);
  let count = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;

      count += (x + 1 < width && reader.isHardEdge(at, 'east') ? 1 : 0) + (y + 1 < height && reader.isHardEdge(at, 'north') ? 1 : 0);
    }
  }
  return count;
};

const getColouredCatalogue = (): Catalogue => {
  const shipped = getShippedCatalogue();
  const kinds: Record<string, [number, number, number]> = { grass: [80, 88, 45], meadow: [84, 88, 44], forestFloor: [74, 72, 44], dirt: [98, 90, 66], path: [104, 92, 68], sand: [140, 115, 74], rock: [110, 104, 90], riverbed: [70, 64, 54], cliff: [116, 110, 98] };
  const textures = shipped.textures.map((entry) => {
    const shift = ([...entry.name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 997, 7) % 41) - 20;

    return { ...entry, colour: (kinds[entry.type] ?? [120, 115, 105]).map((channel) => channel + shift) as [number, number, number] };
  });

  return { ...shipped, textures };
};

const build = (terrain: ShapedTerrain): MapBuild => buildGeneratedMap(terrain, { mapName: 'Map:Generated', factions: [], factionSides: new Map() });

const listSetNames = (id: string): Set<string> => {
  const [set] = resolveGroundSets([id]);

  return new Set([...set.grass.map(([name]) => name), ...set.meadow, ...set.floor, ...set.dirt, ...set.path, ...set.stone, ...set.ford, ...set.shore, ...set.bed, ...set.seabed, ...set.beach, ...set.wetSand, ...set.drySand, ...set.grassySand, ...set.road, ...set.rock, ...set.cliff, ...set.snow]);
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
    assert.ok(map.environment!.waterMaxAlphaDepth! >= 6 && map.environment!.waterMaxAlphaDepth! <= 9);
    assert.ok(map.environment!.deepWaterAlpha! >= 0.86 - 1e-6 && map.environment!.deepWaterAlpha! <= 0.95 + 1e-6);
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
        if (slopeAt(terrain, x, y) >= CLIFF_SLOPE + 0.01 && !ground.steps![y * width + x]) {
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
          } else if (!built.ground.steps![next] && rangeOf(next) >= SHEER_RANGE / 2 && next % width < width - 1 && Math.floor(next / width) < height - 1) {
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

    assert.ok(survey.textures!.used >= 15 && survey.textures!.used <= 45, `${survey.textures!.used} classes`);
    assert.ok(survey.textures!.perWindow >= 3 && survey.textures!.perWindow <= 5, `${survey.textures!.perWindow} per window`);
    assert.ok(survey.textures!.blended >= 0.25 && survey.textures!.blended <= 0.45, `${survey.textures!.blended} blended`);
    assert.strictEqual(countCutEdges(built.map.heights!.width, built.map.heights!.height, blendTiles), 0);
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

      assert.ok(['path', 'stone'].includes(part(at)), 'the castle stands on trodden or paved ground');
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

    assert.ok(patches.speckle <= 0.035, `${patches.speckle} of the cells in speckle`);
    assert.ok(patches.cellMedianCells >= 90 && patches.cellMedianCells < 700, `the median cell in a patch of ${patches.cellMedianCells}`);
    assert.ok(patches.medianCells >= 17 && patches.medianCells <= 60, `median patch ${patches.medianCells}`);
  });

  test('two biomes meet in a ragged border: it winds, and the biomes interleave in patches before one takes over (key test)', function () {
    this.timeout(60_000);
    const terrain = getShaped({ seed: 7 }, { biomes: ['temperate', 'dry'] });
    const { biomes, width, height } = build(terrain).ground;
    let edges = 0;

    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const at = y * width + x;

        edges += (biomes[at] !== biomes[at + 1] ? 1 : 0) + (biomes[at] !== biomes[at + width] ? 1 : 0);
      }
    }
    assert.ok(edges > 4400, `${edges} cell edges between the biomes`);
  });

  test('a start and a site stand on deliberate ground: paving at the footprint, worn ground mottled with the biome\'s path and road types round it (key test)', () => {
    const { terrain, built } = river;
    const { ground } = built;
    const { width, border } = terrain.settings;
    const [set] = resolveGroundSets(terrain.settings.biomes);
    const worn = new Set<string>();
    const reach = Math.round((terrain.graph.zoneRadius - 40) / 10 * 0.6);

    for (const [sx, sy] of terrain.graph.anchors.starts) {
      const [cx, cy] = [Math.round(sx / 10 + border), Math.round(sy / 10 + border)];

      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const at = (cy + dy) * width + cx + dx;

          if (['path', 'stone'].includes(GROUND_PARTS[ground.parts[at]])) {
            worn.add(ground.names[ground.types[at]]);
          }
        }
      }
    }
    assert.ok(worn.size >= 3, `${worn.size} types of worn ground: ${[...worn]}`);
    assert.ok([...worn].some((name) => set.road.includes(name) || set.stone.includes(name)));
  });

  test('a sea\'s bed and beach take the biome\'s underwater and sand types, never its grass, and no river runs in from it (key test)', function () {
    this.timeout(120_000);
    const terrain = getShaped({ archetype: 'coastAndIsles', players: 3, width: 450, height: 450, seed: 3 }, { biomes: ['temperate'] });
    const { ground } = build(terrain);
    const [set] = resolveGroundSets(['temperate']);
    const allowed = new Set([...set.seabed, ...set.beach, ...set.wetSand, ...set.bed]);
    let seabed = 0;

    ground.parts.forEach((part, at) => {
      if (terrain.sea![at] && GROUND_PARTS[part] === 'bed') {
        seabed++;
        assert.ok(allowed.has(ground.names[ground.types[at]]), `${ground.names[ground.types[at]]} under the sea`);
      }
    });
    assert.ok(seabed > 5000, `${seabed} cells of seabed`);
    assert.ok(ground.names.some((name) => set.beach.includes(name)));
    assert.ok(terrain.water.ribbons.every((ribbon) => ribbon.kind !== 'river'), 'no inland river');
    const { width, height } = terrain.settings;
    let shallows = 0;

    for (let at = width; at < width * (height - 1); at++) {
      const isAtEdge = [at - 1, at + 1, at - width, at + width].some((next) => GROUND_PARTS[ground.parts[next]] === 'shore');

      if (at % width > 0 && at % width < width - 1 && terrain.sea![at] && isAtEdge && GROUND_PARTS[ground.parts[at]] === 'bed') {
        shallows++;
        assert.ok(set.wetSand.includes(ground.names[ground.types[at]]), `${ground.names[ground.types[at]]} at the waterline`);
      }
    }
    assert.ok(shallows > 50, `${shallows} cells of shallows`);
  });

  test('key: a beach varies its sand by the textures\' colours: darker where it is wet, paler where it is dry, overgrown by the grass, each of the beach\'s own tint', () => {
    const shipped = getShippedCatalogue();
    const sand = shipped.textures.find(({ name }) => name === resolveGroundSets(['temperate'])[0].beach[0])!;
    const sands: [string, [number, number, number]][] = [
      ['ModSandWet', [112, 86, 42]],
      ['ModSandDry', [155, 128, 84]],
      ['ModSandGrassy', [128, 108, 62]],
      ['ModSandBlue', [110, 90, 45]],
      ['ModSandRed', [150, 60, 60]],
    ];
    const catalogue = {
      ...shipped,
      textures: [...shipped.textures.map((entry) => ({ ...entry, colour: (entry === sand ? [131, 105, 60] : entry.type === 'sand' ? [240, 240, 240] : [90, 100, 60]) as [number, number, number] })), ...sands.map(([name, colour]) => ({ ...sand, name, colour, weight: 0 }))],
    };
    const [set] = resolveGroundSets(['temperate'], undefined, catalogue);

    assert.ok(GROUND_SET_IDS.every((id) => listGroundSetTypes(resolveGroundSets([id], undefined, getColouredCatalogue())[0]).every((name) => name !== 'DirtMediumType2')), 'no dirt with a harsh grain');
    assert.deepStrictEqual([set.wetSand, set.drySand, set.grassySand], [['ModSandWet'], ['ModSandDry'], ['ModSandGrassy']]);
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
    const own = [...ground.parts.keys()].filter((at) => part(at) === 'cliff' && slopeAt(terrain, Math.min(width - 2, at % width), Math.min(height - 2, Math.floor(at / width))) < CLIFF_SLOPE).length;
    const other = [...ground.parts.keys()].filter((at) => part(at) === 'rock' && [1, -1, width, -width].some((step) => part(at + step) === 'cliff')).length;

    assert.ok(own > other * 2, `${own} gentler cells painted as the cliff beside them, ${other} as another rock`);
    const meadowShare = (isNear: boolean) => {
      const cells = [...ground.parts.keys()].filter((at) => (part(at) === 'grass' || part(at) === 'meadow') && toWater[at] <= 10 === isNear);

      return cells.filter((at) => part(at) === 'meadow').length / Math.max(1, cells.length);
    };

    assert.ok(meadowShare(true) > meadowShare(false) * 1.5, `meadow is ${meadowShare(true)} of the grass by the water and ${meadowShare(false)} further out`);
  });

  test('slopes too steep for grass are rock, and a massif\'s gentle top away from its cliffs is open ground (key test)', function () {
    this.timeout(90_000);
    const terrain = getShaped({ archetype: 'mountainPass' });
    const { ground } = build(terrain);
    const { width, height } = terrain.settings;
    const part = (at: number) => GROUND_PARTS[ground.parts[at]];
    const cliffy = Uint8Array.from({ length: width * height }, (_, at) => (part(at) === 'cliff' ? 1 : 0));
    const toCliff = measureChamfer(cliffy, width, height, 1);
    let steep = 0;
    let grassy = 0;
    let top = 0;
    let open = 0;

    for (let y = 1; y < height - 2; y++) {
      for (let x = 1; x < width - 2; x++) {
        const at = y * width + x;
        const slope = slopeAt(terrain, x, y);

        if (ground.steps![at]) {
          continue;
        }
        if (slope >= ROCKY_INCLINE + 0.05) {
          steep++;
          grassy += part(at) === 'grass' || part(at) === 'meadow' ? 1 : 0;
        }
        if (terrain.barriers.footprint[at] === 1 && slope < 0.2 && toCliff[at] > 4 && !(terrain.ground.flags[y * (width - 1) + x] & 2) && part(at) !== 'shore') {
          top++;
          open += part(at) === 'grass' || part(at) === 'meadow' ? 1 : 0;
        }
      }
    }
    assert.ok(steep > 200 && grassy / steep < 0.05, `${grassy} of ${steep} steep cells are grass`);
    assert.ok(top > 30 && open / top > 0.7, `${open} of ${top} cells on the massif tops are grass`);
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

  const toPlan = (rows: readonly string[]): GroundPlan => {
    const types = Uint16Array.from([...rows.join('')].map((letter) => letter.charCodeAt(0) - 97));

    return { width: rows[0].length, height: rows.length, names: ['a', 'b', 'c', 'd', 'e'], types, ranks: Uint8Array.from(types, (type) => type + 1), parts: Uint8Array.from(types), biomes: new Uint8Array(types.length) };
  };

  test('any ground paints without a cut: strips a cell wide, checkers, five types round a point (key test)', () => {
    const classes = ['a', 'b', 'c', 'd', 'e'].map((name, at): MapTextureClass => ({ name, firstTile: at * 16, tileCount: 16, width: 4 }));
    const random = createRandom(5, 1);
    const noisy = Array.from({ length: 24 }, () => Array.from({ length: 24 }, () => 'abcde'[Math.floor(random.next() * 5)]).join(''));

    for (const rows of [['aaaaa', 'aabaa', 'aabaa', 'aaaaa'], ['ababab', 'bababa', 'ababab'], ['bcbbb', 'bcbdd', 'bbadd', 'eeebb'], noisy]) {
      const plan = toPlan(rows);
      const cliffs = new Uint32Array(plan.types.length);

      cliffs[plan.width + 1] = 1;
      const type = plan.types[plan.width + 1];
      const painted = paintGround(plan, classes, undefined, cliffs);

      assert.strictEqual(countCutEdges(plan.width, plan.height, { ...painted, cliffs, textureClasses: classes, blendRecords: painted.records }), 0, rows.slice(0, 4).join('/'));
      assert.strictEqual(plan.types[plan.width + 1], type);
    }
  });

  test('parts too thin for a brush go, whatever their kind; a cliff, a bed and a ford keep theirs', () => {
    const plan = toPlan(['aaaaaaa', 'aaadaaa', 'addddaa', 'addaaaa', 'aaaaaaa']);

    assert.ok(dropThinParts(plan) > 0);
    assert.strictEqual(plan.types.filter((type) => type === 3).length, 4);
    const bed = toPlan(['aaaaa', 'abaaa', 'aaaaa']);

    bed.parts[6] = GROUND_PARTS.indexOf('bed');
    assert.strictEqual(dropThinParts(bed), 0);
  });

  test('two types far apart in colour take one between them along their border, on the side that lies under (key test)', () => {
    const terrain = river.terrain;
    const { width, height } = terrain.settings;
    const [full] = resolveGroundSets(['temperate']);
    const colours = new Map<string, [number, number, number]>([['pale', [150, 140, 100]], ['green', [80, 88, 45]], ['between', [112, 112, 72]]]);
    const set = { ...full, grass: [['green', 1] as const], meadow: ['green'], dirt: ['pale'], path: ['pale'], floor: ['green'], shore: ['pale'], beach: [], wetSand: [], drySand: [], grassySand: [], bridge: ['between'], shelf: [], colours };
    const types = Uint16Array.from({ length: width * height }, (_, at) => (at % width < width / 2 ? 0 : 1));
    const parts = Uint8Array.from(types, (type) => GROUND_PARTS.indexOf(type ? 'dirt' : 'grass'));
    const plan: GroundPlan = { width, height, names: ['green', 'pale'], types, parts, ranks: parts.map((part) => part + 1), biomes: new Uint8Array(width * height) };
    const bridged = bridgeContrasts(plan, terrain, [set]);
    const nameAt = (at: number) => bridged.names[bridged.types[at]];
    const widths = new Set<number>();

    for (let y = 0; y < height; y++) {
      let cells = 0;

      for (let x = 1; x < width; x++) {
        const [a, b] = [nameAt(y * width + x - 1), nameAt(y * width + x)];

        assert.ok(a === b || measureContrast(colours.get(a)!, colours.get(b)!) < measureContrast(colours.get('green')!, colours.get('pale')!), `${a} meets ${b}`);
        cells += b === 'between' ? 1 : 0;
      }
      assert.strictEqual(nameAt(y * width + Math.ceil(width / 2)), 'pale');
      widths.add(cells);
    }
    assert.ok(measureContrast(colours.get('green')!, colours.get('pale')!) > BRIDGED_CONTRAST);
    assert.ok(widths.size >= 3 && Math.min(...widths) >= 1, `the band's width varies: ${[...widths].join()}`);
  });

  test('each water has one bed along its whole length, whatever biomes and fords it crosses, with only a close tone along its banks (key test)', function () {
    this.timeout(60_000);
    const cases: [ShapedTerrain, string[]][] = [
      [river.terrain, ['temperate', 'woodland']],
      [getShaped({ archetype: 'coastAndIsles', players: 3, width: 450, height: 450, seed: 3 }), ['belfalas', 'temperate']],
    ];
    let crossed = 0;

    for (const [shaped, biomes] of cases) {
      const terrain = { ...shaped, settings: { ...shaped.settings, biomes } };
      const sets = resolveGroundSets(biomes, undefined, getColouredCatalogue());
      const { width, height, names, types, parts, biomes: laid } = planGroundTypes(terrain, sets);
      const { colours } = sets[0];
      const isWater = Uint8Array.from(parts, (part) => (['bed', 'ford'].includes(GROUND_PARTS[part]) ? 1 : 0));
      const toLand = measureChamfer(isWater, width, height, 0);
      const seen = new Uint8Array(types.length);

      for (let first = 0; first < types.length; first++) {
        if (!isWater[first] || seen[first]) {
          continue;
        }
        const body = [first];
        const middle = new Set<number>();
        const under = new Set<number>();

        seen[first] = 1;
        for (const at of body) {
          const x = at % width;

          (!terrain.sea?.[at] && toLand[at] > 12 ? middle : under).add(types[at]);
          for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
            if (next >= 0 && next < types.length && isWater[next] && !seen[next]) {
              seen[next] = 1;
              body.push(next);
            }
          }
        }
        crossed += new Set(body.map((at) => laid[at])).size > 1 ? 1 : 0;
        assert.ok(middle.size <= 1, `the middle holds ${[...middle].map((type) => names[type]).join()}`);
        assert.ok(under.size <= 3, `${under.size} types under one water`);
        if (!terrain.sea) {
          const tones = [...under, ...middle].map((type) => colours!.get(names[type].toLowerCase())!);

          assert.ok(tones.every((tone) => measureContrast(tones[0], tone) <= BRIDGED_CONTRAST));
        }
      }
    }
    assert.ok(crossed > 0, 'a water runs through two biomes');
  });

  test('a low step in a bank or a bed is no cliff; a wall is, and its foot under water where it rises out of a sea (key test)', () => {
    const width = 40;
    const height = 20;
    const read = (rise: number, shore: number, isRun = (_row: number) => true) => {
      const cells = Array.from({ length: width * height }, (_, at) => ({ x: at % width, y: Math.floor(at / width) }));
      const heights = Float32Array.from(cells, ({ x }) => (x < 20 ? 0 : x === 20 ? rise / 3 : x === 21 ? (rise * 2) / 3 : rise));
      const steep = Uint8Array.from(cells, ({ x, y }) => ((x === 20 || x === 21) && isRun(y) ? 1 : 0));

      return findWalls({ width, height, heights, steep, wet: Uint8Array.from(cells, ({ x }) => (x < shore ? 1 : 0)) }).reduce((sum, value) => sum + value, 0);
    };

    assert.strictEqual(read(12, 0), 40, 'a stepped rim on dry land');
    assert.strictEqual(read(12, 19), 0, 'a river\'s bank');
    assert.strictEqual(read(12, 30), 0, 'a step in the bed');
    assert.strictEqual(read(40, 21), 40, 'a sea cliff, its foot in the water');
    assert.strictEqual(read(40, 0, (y) => y < 4), 0, 'a run of eight cells');
  });

  test('no generated map draws a hard texture cut, dressed and coloured as the panel builds it, over map types and biomes (key test)', function () {
    this.timeout(120_000);
    const catalogue = getColouredCatalogue();
    const cases: [Partial<GenerationSettings>, string[]][] = [
      [{}, ['shire', 'temperate']],
      [{ archetype: 'coastAndIsles', players: 3, width: 450, height: 450, seed: 3 }, ['belfalas']],
      [{ archetype: 'mountainPass', seed: 2 }, ['alpine', 'mistyMountains']],
      [{ archetype: 'lakeBasin' }, ['woodland']],
      [{ archetype: 'openSteppe', seed: 2 }, ['wasteland', 'dry']],
      [{ archetype: 'highlandPlateaus' }, ['snow']],
    ];

    for (const [given, biomes] of cases) {
      const terrain = getShaped(given, { biomes });
      const { map, world } = buildGeneratedMap(terrain, {
        mapName: 'Map:Generated',
        factions: [],
        factionSides: new Map(),
        catalogue,
        world: { objects: getShippedObjectSets(biomes), budget: getWorldBudget(DEFAULT_OBJECT_LIMITS) },
      });

      assert.ok(world!.objects.length > 100);
      assert.strictEqual(countCutEdges(map.heights!.width, map.heights!.height, map.blendTiles!), 0, `${given.archetype ?? 'riverValley'} ${biomes.join('+')}`);
    }
  });

  test('a part the load order holds no type of takes its kin\'s before the grass: a bed the shore\'s, never grass (key test)', () => {
    const [full] = resolveGroundSets(['dry']);
    const lacking = new Set([...full.bed, ...full.seabed, ...full.ford].map((name) => name.toLowerCase()));
    const [set] = resolveGroundSets(['dry'], (name) => !lacking.has(name.toLowerCase()));

    assert.deepStrictEqual(set.bed, full.shore.filter((name) => !lacking.has(name.toLowerCase())));
    assert.ok(set.seabed.every((name) => set.bed.includes(name) || full.beach.includes(name)));
    assert.ok(!set.grass.some(([name]) => set.bed.includes(name) || set.ford.includes(name)));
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
