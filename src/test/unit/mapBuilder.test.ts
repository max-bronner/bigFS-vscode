import * as assert from 'assert';
import { decompressEar } from '../../formats/refpack/refpack';
import {
  DEFAULT_BASE_HEIGHT,
  DEFAULT_BORDER,
  buildNewMap,
  buildNewMapBody,
  checkMapName,
  checkMapSize,
  GOLLUM_LIBRARY,
  getGollumSpawnName,
  getNewMapPath,
  isGollumSpawnName,
  planGollumSpawns,
  planStarts,
  readNewMapTemplate,
  type NewMapOptions,
} from '../../formats/map/mapBuilder';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { findChunk, parseMap, parseMapBody, writeDict, writeMap, type MapFile } from '../../formats/map/mapFile';
import { countMapPositions } from '../../formats/map/mapPositions';
import { getPlayerName } from '../../formats/map/mapSides';
import { readMapTerrain, writeBlendTileData, writeHeightMapData } from '../../formats/map/mapTerrain';
import { writeRivers, writeStandingWater, writeStandingWaves } from '../../formats/map/mapWater';
import { getStampedTile } from '../../game/terrain/tileLayout';

const RETAIL_CHUNKS = [
  'HeightMapData 5',
  'BlendTileData 18',
  'WorldInfo 1',
  'MPPositionList 0',
  'SidesList 6',
  'LibraryMapLists 1',
  'Teams 1',
  'PlayerScriptsList 1',
  'BuildLists 1',
  'ObjectsList 3',
  'TriggerAreas 1',
  'StandingWaterAreas 2',
  'RiverAreas 2',
  'StandingWaveAreas 2',
  'GlobalLighting 8',
  'PostEffectsChunk 1',
  'EnvironmentData 3',
  'NamedCameras 2',
  'CameraAnimationList 3',
  'WaypointsList 1',
];

const FACTIONS = [
  { faction: 'FactionMen', side: 'Men' },
  { faction: 'FactionElves', side: 'Elves' },
];

const buildOptions = (overrides: Partial<NewMapOptions> = {}): NewMapOptions => ({
  width: 120,
  height: 100,
  border: DEFAULT_BORDER,
  baseTexture: { name: 'GrassTest01', width: 4 },
  baseHeight: DEFAULT_BASE_HEIGHT,
  players: 2,
  weather: 0,
  mapName: 'Map:Test',
  factions: FACTIONS,
  factionSides: new Map([
    ['factionmen', 'Men'],
    ['factionelves', 'Elves'],
    ['factioncivilian', 'Civilian'],
  ]),
  ...overrides,
});

const build = (overrides: Partial<NewMapOptions> = {}): MapFile => parseMap(buildNewMap(buildOptions(overrides)));

const payload = (map: MapFile, name: string) => {
  const chunk = findChunk(map.chunks, name)!;

  return map.body.subarray(chunk.start, chunk.end);
};

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

const listWaypoints = (map: MapFile) =>
  map.objects.map((object) => String(object.properties.entries.find((entry) => entry.key === 'waypointName')?.value.value));

const listStarts = (map: MapFile) => listWaypoints(map).filter((name) => /^Player_\d+_Start$/.test(name));

const listLibraries = (map: MapFile) => {
  const chunk = findChunk(map.chunks, 'LibraryMapLists')!;
  const view = new DataView(map.body.buffer, map.body.byteOffset);
  const lists: string[][] = [];

  for (let at = chunk.start; at < chunk.end; at += 10 + view.getUint32(at + 6, true)) {
    const list: string[] = [];
    let read = at + 14;

    for (let count = view.getUint32(at + 10, true); count > 0; count--) {
      const length = view.getUint16(read, true);

      list.push(String.fromCharCode(...map.body.subarray(read + 2, read + 2 + length)));
      read += 2 + length;
    }
    lists.push(list);
  }
  return lists;
};

const listSideNames = (map: MapFile) =>
  map.sides.map((side) => getPlayerName(side.entries.map(({ key, value }) => ({ key, value }))));

suite('New map builder', () => {
  test('a new map parses with no problems and holds the 20 shipped chunks in their order and versions', () => {
    const map = build();

    assert.deepStrictEqual(map.problems, []);
    assert.deepStrictEqual(
      map.chunks.map((chunk) => `${chunk.name} ${chunk.version}`),
      RETAIL_CHUNKS,
    );
    assert.strictEqual(map.compression, 'ear');
    assert.strictEqual(map.heights!.width, 120);
    assert.strictEqual(map.heights!.border, DEFAULT_BORDER);
    assert.deepStrictEqual(map.heights!.boundaries, [[60, 40]]);
    assert.ok(map.heights!.samples.every((sample) => sample === 4096), 'every sample stands at 160 world units');
  });

  test('every chunk writes back byte for byte through the writers', () => {
    const map = build();
    const heightMap = findChunk(map.chunks, 'HeightMapData')!;
    const blendTiles = findChunk(map.chunks, 'BlendTileData')!;
    const terrain = readMapTerrain(map.body, heightMap, blendTiles);

    assert.ok(same(writeHeightMapData(terrain), payload(map, 'HeightMapData')));
    assert.ok(same(writeBlendTileData(terrain), payload(map, 'BlendTileData')));
    assert.ok(same(writeDict(map.worldInfo!.entries), payload(map, 'WorldInfo')));
    assert.ok(same(writeStandingWater(map.standingWater!), payload(map, 'StandingWaterAreas')));
    assert.ok(same(writeRivers(map.rivers!), payload(map, 'RiverAreas')));
    assert.ok(same(writeStandingWaves(map.waves!, 2), payload(map, 'StandingWaveAreas')));

    const sides = payload(map, 'SidesList');
    const written = Buffer.concat([
      Buffer.of(1, map.sides.length, 0, 0, 0),
      ...map.sides.map((side) => Buffer.concat([writeDict(side.entries), Buffer.alloc(4)])),
    ]);

    assert.ok(same(written, sides));
    assert.ok(same(Buffer.concat([Buffer.of(map.teams.length, 0, 0, 0), ...map.teams.map((team) => writeDict(team.entries))]), payload(map, 'Teams')));
    for (const object of map.objects) {
      assert.ok(same(writeDict(object.properties.entries), map.body.subarray(object.properties.start, object.properties.end)));
    }
    const bytes = buildNewMap(buildOptions());

    assert.ok(same(writeMap(parseMap(bytes)), bytes));
    assert.ok(same(writeMap({ ...parseMapBody(decompressEar(bytes), 'none') }), decompressEar(bytes)));
  });

  test('an edit of a new map changes only the chunk it touches', () => {
    const map = build();
    const edited = applyMapEdit(map, { kind: 'timeOfDay', value: 4 });

    assert.strictEqual(edited.lighting!.timeOfDay, 4);
    assert.deepStrictEqual(
      edited.chunks.map((chunk) => chunk.name),
      map.chunks.map((chunk) => chunk.name),
    );
    for (const chunk of map.chunks.filter((each) => each.name !== 'GlobalLighting')) {
      assert.ok(same(payload(edited, chunk.name), payload(map, chunk.name)), chunk.name);
    }
  });

  test('the name table numbers names in the order the chunks first use them and lists them highest first', () => {
    const map = build();
    const indexes = [...map.names.keys()];

    assert.deepStrictEqual(indexes, [...indexes].sort((a, b) => b - a));
    assert.strictEqual(map.names.get(1), 'HeightMapData');
    assert.strictEqual(map.names.get(2), 'BlendTileData');
    assert.strictEqual(map.names.get(3), 'WorldInfo');
    assert.strictEqual(map.names.get(4), 'cameraMaxHeight');
    assert.strictEqual(Math.max(...indexes), indexes.length);
  });

  test('the ground is the base class stamped on every cell, the visibility plane set and the rest clear', () => {
    const map = build();
    const tiles = map.blendTiles!;
    const textureClass = tiles.textureClasses[0];

    assert.deepStrictEqual(tiles.textureClasses, [{ firstTile: 0, tileCount: 16, width: 4, name: 'GrassTest01' }]);
    assert.strictEqual(tiles.bitmapTileCount, 16);
    assert.deepStrictEqual([tiles.blendRecords.length, tiles.cliffRecords.length, tiles.edgeTextureClasses.length], [0, 0, 0]);
    for (const [x, y] of [[0, 0], [1, 0], [7, 3], [119, 99]]) {
      assert.strictEqual(tiles.tiles[y * 120 + x], getStampedTile(textureClass, x, y));
    }

    const terrain = readMapTerrain(map.body, findChunk(map.chunks, 'HeightMapData')!, findChunk(map.chunks, 'BlendTileData')!);
    const block = terrain.blocks[0];

    assert.strictEqual(block.flags![0], 1 << 5, 'only the visibility plane is set');
    assert.strictEqual(block.flammability![0], 0);
  });

  test('two players give the skirmish players, their teams, two starts and eight positions', () => {
    const map = build({ players: 2 });

    assert.deepStrictEqual(listSideNames(map), ['', 'PlyrCivilian', 'PlyrCreeps', 'SkirmishMen', 'SkirmishElves', 'Player_1', 'Player_2']);
    assert.strictEqual(map.teams.length, 7);
    assert.deepStrictEqual(listStarts(map), ['Player_1_Start', 'Player_2_Start']);
    assert.strictEqual(countMapPositions(map), 8);
    assert.strictEqual(findChunk(map.chunks, 'PlayerScriptsList')!.children!.length, 7);
    assert.deepStrictEqual(listLibraries(map), [[], [], [GOLLUM_LIBRARY], [], [], [], []]);

    const buildLists = payload(map, 'BuildLists');
    const view = new DataView(buildLists.buffer, buildLists.byteOffset, buildLists.byteLength);
    const sideNames = Array.from({ length: 7 }, (_, at) => map.names.get(view.getUint32(4 + at * 8, true) >>> 8));

    assert.deepStrictEqual(sideNames, ['UNKNOWN', 'Civilian', 'Civilian', 'Men', 'Elves', 'Civilian', 'Civilian']);
  });

  test('eight players give eight starts on a ring inside the playable area', () => {
    const map = build({ players: 8, width: 450, height: 450 });
    const size = (450 - 2 * DEFAULT_BORDER) * 10;

    assert.deepStrictEqual(listStarts(map), Array.from({ length: 8 }, (_, at) => `Player_${at + 1}_Start`));
    assert.strictEqual(listSideNames(map).filter((name) => /^Player_\d$/.test(name ?? '')).length, 8);
    assert.strictEqual(countMapPositions(map), 8);
    const starts = map.objects.slice(0, 8);

    for (const object of starts) {
      assert.ok(object.x >= 450 && object.x <= size - 450 && object.y >= 450 && object.y <= size - 450, `${object.x}, ${object.y}`);
    }

    const distances = starts.map((object) => Math.hypot(object.x - size / 2, object.y - size / 2));

    assert.ok(Math.max(...distances) - Math.min(...distances) < 2, 'the starts stand on one ring');
  });

  test("a skirmish map gets Gollum's spawn points spread as the shipped maps spread theirs, a map of one player none", () => {
    const small = build({ players: 2, width: 260, height: 260 });
    const large = build({ players: 4, width: 560, height: 560 });

    for (const [map, width] of [[small, 260], [large, 560]] as const) {
      const size = (width - 2 * DEFAULT_BORDER) * 10;
      const diagonal = Math.hypot(size, size);
      const starts = map.objects.filter((object) => /_Start$/.test(listWaypoints(map)[object.index]));
      const spawns = map.objects.filter((object) => isGollumSpawnName(listWaypoints(map)[object.index]));

      assert.ok(spawns.length >= 2 && spawns.length <= 8, `${spawns.length} spawns`);
      assert.deepStrictEqual(
        spawns.map((spawn) => listWaypoints(map)[spawn.index]),
        spawns.map((_, at) => getGollumSpawnName(at + 1)),
      );
      assert.deepStrictEqual(
        map.objects.map((object) => object.properties.entries.find((entry) => entry.key === 'waypointID')?.value.value),
        map.objects.map((_, at) => at + 1),
      );
      for (const spawn of spawns) {
        const nearest = Math.min(...starts.map((start) => Math.hypot(start.x - spawn.x, start.y - spawn.y)));

        assert.ok(nearest >= diagonal / 12, `${spawn.x}, ${spawn.y} is ${Math.round(nearest)} from a start`);
        assert.ok(spawn.x > 0 && spawn.y > 0 && spawn.x < size && spawn.y < size);
      }
    }
    assert.ok(large.objects.length - 4 > small.objects.length - 2, 'a larger map holds more');
    assert.deepStrictEqual(listWaypoints(build({ players: 1 })), ['Player_1_Start']);
    assert.ok(listLibraries(build({ players: 1 })).every((list) => !list.length));
  });

  test('the spawn points keep off ground Gollum cannot stand on', () => {
    const isUsable = (x: number) => x > 1500;
    const spawns = planGollumSpawns(400, 400, DEFAULT_BORDER, [{ name: 'Player_1_Start', x: 500, y: 500 }], isUsable);

    assert.ok(spawns.length >= 2);
    assert.ok(spawns.every((spawn) => isUsable(spawn.x)));
  });

  test('no players give no starts and the two players the smallest shipped maps hold', () => {
    const map = build({ players: 0 });

    assert.deepStrictEqual(listSideNames(map), ['', 'PlyrCivilian']);
    assert.deepStrictEqual(
      map.teams.map((team) => team.entries.find((entry) => entry.key === 'teamName')?.value.value),
      ['team', 'teamPlyrCivilian'],
    );
    assert.deepStrictEqual(map.objects, []);
    assert.strictEqual(countMapPositions(map), 8);
  });

  test('one player gives one start in the middle and no skirmish players', () => {
    const map = build({ players: 1 });

    assert.deepStrictEqual(listSideNames(map), ['', 'PlyrCivilian']);
    assert.deepStrictEqual(listStarts(map), ['Player_1_Start']);
    assert.deepStrictEqual([map.objects[0].x, map.objects[0].y], [300, 200]);
  });

  test('sizes past 1500 a side, and borders leaving too little, are refused; past 600 or a border past 80 warned of', () => {
    assert.match(checkMapSize(1501, 300, 30).refusal ?? '', /1500/);
    assert.match(checkMapSize(300, 300, 140).refusal ?? '', /playable/);
    assert.match(checkMapSize(300.5, 300, 30).refusal ?? '', /whole/);
    assert.deepStrictEqual(checkMapSize(600, 600, 30), { warnings: [] });
    assert.strictEqual(checkMapSize(650, 300, 30).warnings.length, 1);
    assert.strictEqual(checkMapSize(300, 300, 81).warnings.length, 1);
    assert.strictEqual(checkMapSize(1500, 1500, 90).refusal, undefined);
    assert.throws(() => buildNewMapBody(buildOptions({ width: 1501 })), /1500/);
    assert.throws(() => buildNewMapBody(buildOptions({ players: 9 })), /0 to 8/);
  });

  test('a name must name a folder and a file', () => {
    assert.strictEqual(checkMapName('My Map 2'), undefined);
    assert.ok(checkMapName(''));
    assert.ok(checkMapName('a/b'));
    assert.ok(checkMapName('dot.'));
    assert.ok(checkMapName('x'.repeat(65)));
  });

  test('a template gives its lighting, environment and players, and the skirmish players it lacks are added', () => {
    const source = build({ players: 2 });
    const darker = applyMapEdit(source, { kind: 'timeOfDay', value: 3 });
    const template = readNewMapTemplate(darker);
    const map = build({ players: 4, template });

    assert.strictEqual(map.lighting!.timeOfDay, 3);
    assert.ok(same(payload(map, 'EnvironmentData'), payload(source, 'EnvironmentData')));
    assert.deepStrictEqual(listSideNames(map), [...listSideNames(source), 'Player_3', 'Player_4']);
    assert.strictEqual(map.teams.length, 9);
    assert.deepStrictEqual(map.problems, []);
  });

  test('planned starts of two players sit opposite each other across the middle', () => {
    const [first, second] = planStarts(300, 300, 30, 2);

    assert.strictEqual(first.x + second.x, 2400);
    assert.strictEqual(first.y + second.y, 2400);
    assert.ok(first.x < second.x && first.y < second.y, 'the first stands south-west');
  });

  test('a new map goes into maps/<name>/<name>.map, or below a maps folder picked itself', () => {
    assert.strictEqual(getNewMapPath('My Mods', 'Green Hills'), 'maps/Green Hills/Green Hills.map');
    assert.strictEqual(getNewMapPath('Maps', 'Green Hills'), 'Green Hills/Green Hills.map');
  });
});
