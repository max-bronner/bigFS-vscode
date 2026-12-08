import * as assert from 'assert';
import {
  DEFAULT_OBJECT_LIMITS,
  MAX_TEXTURE_TILES,
  checkMap,
  countObjects,
  createMapChecker,
  type CheckedObject,
  type MapCheckFacts,
  type MapCheckInput,
} from '../../formats/map/mapCheck';
import { createSettings } from '../../platform/createSettings';
import { BORDER, CLIFF, DEEP, WET, readGround, type GroundHeights } from '../../formats/map/mapGround';
import {
  classifyTemplates,
  findModuleLines,
  readObjectLimits,
  readRuleFacts,
  type MapCheckFactSources,
} from '../../services/map/mapCheckFacts';

const flat = (size: number, height = 100): GroundHeights => ({
  width: size,
  height: size,
  border: 0,
  boundaries: [[size - 1, size - 1]],
  samples: new Array<number>(size * size).fill(height),
  verticalScale: 1,
});

const walled = (size: number, from: number, to: number): GroundHeights => ({
  ...flat(size),
  samples: Array.from({ length: size * size }, (_, at) => (at % size >= from && at % size <= to ? 150 : 100)),
});

const waypoint = (name: string, x: number, y: number, id?: number): CheckedObject => ({
  x,
  y,
  template: '*Waypoints/Waypoint',
  flags: 0,
  properties: [
    { key: 'waypointName', value: { type: 'string', value: name } },
    ...(id === undefined ? [] : [{ key: 'waypointID', value: { type: 'int' as const, value: id } }]),
  ],
});

const object = (template: string, flags = 0): CheckedObject => ({ x: 0, y: 0, template, flags, properties: [] });

const NO_WATER: never[] = [];

const input = (parts: Partial<MapCheckInput>): MapCheckInput => ({
  objects: [],
  waypointLinks: [],
  triggerAreas: [],
  scriptListCount: 0,
  heights: undefined,
  water: NO_WATER,
  textureTileCount: undefined,
  missingTextures: [],
  ...parts,
});

const FACTS: MapCheckFacts = {
  buffered: [
    { template: 'oak', kind: 'tree', model: 'oak_a' },
    { template: 'oak2', kind: 'tree', model: 'oak_a' },
    { template: 'fern', kind: 'shrub', model: 'fern' },
    { template: 'barrel', kind: 'prop', model: 'barrel' },
  ],
  castleSites: [{ template: 'castleflag', radius: 120 }],
  minEdgeDistance: 30,
  heightVariation: 10,
  claimCellSize: 20,
  maxRoadSegments: undefined,
  castle: { radius: 100, template: 'Keep' },
  farms: [{ side: 'Men', template: 'Farm', radius: 100 }],
};

const messages = (report: ReturnType<typeof checkMap>, severity?: string) =>
  report.findings.filter((finding) => !severity || finding.severity === severity).map((finding) => finding.message);

suite('Map check', () => {
  test('counts objects by draw buffer and distinct model, road segments by a start and its end, waypoints and script lists apart', () => {
    const objects = [
      object('Oak'),
      object('oak2'),
      object('Fern'),
      object('Barrel'),
      object('Rock'),
      object('Lane', 0x2),
      object('Lane', 0x4),
      waypoint('A', 0, 0),
    ];

    assert.deepStrictEqual(countObjects(objects, FACTS, 3), {
      total: 5,
      trees: 2,
      shrubs: 1,
      props: 1,
      treeModels: 1,
      shrubModels: 1,
      propModels: 1,
      roadSegments: 1,
      waypoints: 1,
      scriptLists: 3,
    });
    const unread = countObjects(objects);

    assert.strictEqual(unread.trees, undefined);
    assert.strictEqual(unread.treeModels, undefined);
    assert.strictEqual(unread.total, 5);
  });

  test('a count over its soft limit is a warning, over its hard limit an error, every category', () => {
    const limits = {
      ...DEFAULT_OBJECT_LIMITS,
      total: { soft: 2, hard: 3 },
      trees: { soft: 1, hard: 5 },
      treeModels: { soft: 1, hard: 1 },
      scriptLists: { soft: 20, hard: 20 },
    };
    const report = checkMap(input({ objects: ['Oak', 'Oak', 'Rock', 'Rock'].map((name) => object(name)), scriptListCount: 21 }), FACTS, limits);

    assert.deepStrictEqual(messages(report, 'error'), ['Objects: 4, over the hard limit of 3', 'Script lists: 21, over the hard limit of 20']);
    assert.ok(messages(report, 'note').includes('No start: not skirmish-playable yet, as skirmish needs Player_1_Start and Player_2_Start'));
    assert.deepStrictEqual(messages(report, 'warning'), ['Trees: 2, over the soft limit of 1']);
  });

  test('a skirmish map without a Gollum spawn point is noted, as Gollum never appears on it', () => {
    const starts = [waypoint('Player_1_Start', 100, 100), waypoint('Player_2_Start', 900, 900)];
    const message = 'No SpawnPoint_SkirmishGollum_ waypoints, so Gollum never appears in skirmish; every shipped skirmish map holds 2 to 8';
    const without = checkMap(input({ objects: starts }), FACTS, DEFAULT_OBJECT_LIMITS);
    const withSpawn = checkMap(input({ objects: [...starts, waypoint('SpawnPoint_SkirmishGollum_1', 500, 500)] }), FACTS, DEFAULT_OBJECT_LIMITS);
    const campaign = checkMap(input({ objects: starts.slice(0, 1) }), FACTS, DEFAULT_OBJECT_LIMITS);

    assert.ok(messages(without, 'note').includes(message));
    assert.ok(!messages(withSpawn, 'note').includes(message));
    assert.ok(!messages(campaign, 'note').includes(message));
  });

  test("GameData's MaxRoadSegments is the road segments' hard limit, and the report says the limits it held", () => {
    const road = [object('Lane', 0x2), object('Lane', 0x4), object('Lane', 0x2), object('Lane', 0x4)];
    const report = checkMap(input({ objects: road }), { ...FACTS, maxRoadSegments: 1 }, DEFAULT_OBJECT_LIMITS);

    assert.deepStrictEqual(report.limits.roadSegments, { soft: 1, hard: 1 });
    assert.ok(messages(report, 'error').includes('Road segments: 2, over the hard limit of 1'));
  });

  test('the defaults are the engine limits found in game.dat and WorldBuilder', () => {
    assert.deepStrictEqual(DEFAULT_OBJECT_LIMITS.trees, { soft: 1000, hard: 1200 });
    assert.deepStrictEqual(DEFAULT_OBJECT_LIMITS.shrubs, { soft: 1800, hard: 2000 });
    assert.deepStrictEqual(DEFAULT_OBJECT_LIMITS.props, { soft: 3500, hard: 4000 });
    assert.deepStrictEqual(DEFAULT_OBJECT_LIMITS.total, { soft: 4000, hard: 5000 });
    assert.deepStrictEqual(
      [DEFAULT_OBJECT_LIMITS.treeModels.hard, DEFAULT_OBJECT_LIMITS.shrubModels.hard, DEFAULT_OBJECT_LIMITS.propModels.hard],
      [64, 64, 96],
    );
    assert.deepStrictEqual(createSettings((() => ({ get: (_: string, value: unknown) => value })) as never).mapObjectLimits.defaultValue, DEFAULT_OBJECT_LIMITS);
  });

  test('starts run from Player_1_Start without a gap, and one placed twice is found', () => {
    const report = checkMap(
      input({ objects: [waypoint('Player_1_Start', 0, 0), waypoint('player_3_start', 0, 0), waypoint('Player_1_Start', 5, 5)] }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );

    assert.deepStrictEqual(messages(report, 'error'), ['Player_2_Start is missing: the starts must run from Player_1_Start without a gap']);
    assert.deepStrictEqual(messages(report, 'warning'), ['Player_1_Start is placed twice; the game uses one']);
    assert.deepStrictEqual(report.findings.find((finding) => finding.message.includes('twice'))?.at, [5, 5]);
  });

  test('each start has its Player_<n> and each Player_<n> its start, the creeps a player, and the positions all 8 records', () => {
    const starts = [waypoint('Player_1_Start', 0, 0), waypoint('Player_2_Start', 5, 5), waypoint('Player_3_Start', 9, 9)];
    const report = checkMap(
      input({ objects: starts, players: ['', 'PlyrCivilian', 'player_1', 'Player_2', 'Player_4'], mpPositionCount: 3 }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );

    assert.deepStrictEqual(messages(report, 'note').filter((message) => /Player_|PlyrCreeps/.test(message)), [
      'Player_3_Start has no player Player_3: Add skirmish players adds it',
      'Player_4 has no start: place Player_4_Start',
      'No player PlyrCreeps, which the creeps belong to: Add skirmish players adds it',
    ]);
    assert.deepStrictEqual(messages(report, 'warning'), ['MPPositionList holds 3 records; every shipped map holds 8: Add skirmish players fills it']);
    assert.deepStrictEqual(report.findings.find((finding) => finding.message.startsWith('Player_3_Start has'))?.at, [9, 9]);

    const full = checkMap(
      input({ objects: starts, players: ['', 'PlyrCreeps', 'Player_1', 'Player_2', 'Player_3'], mpPositionCount: 8 }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );

    assert.deepStrictEqual(full.findings.filter((finding) => /Player_|PlyrCreeps|MPPosition/.test(finding.message)), []);
    assert.deepStrictEqual(
      messages(checkMap(input({ players: Array.from({ length: 21 }, (_, at) => `P${at}`) }), FACTS, DEFAULT_OBJECT_LIMITS), 'error').filter((message) => message.includes('players')),
      ['21 players: the game reads up to 20'],
    );
  });

  test('a start outside the playable area or within MinDistFromEdgeOfMapForBuild of its edge is an error', () => {
    const heights = { ...flat(60), boundaries: [[50, 50]] as [number, number][] };
    const report = checkMap(
      input({ heights, objects: [waypoint('Player_1_Start', 250, 250), waypoint('Player_2_Start', 20, 250), waypoint('Player_3_Start', 550, 250)] }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );
    const errors = messages(report, 'error');

    assert.ok(errors.includes('Player_2_Start is 20 from the playable edge; nothing is built within 30'), errors.join('\n'));
    assert.ok(errors.includes('Player_3_Start is outside the playable area'), errors.join('\n'));
    assert.ok(!errors.some((error) => error.startsWith('Player_1_Start is')));
  });

  test("the castle's ground is sampled every 10 units with the building rule: flat ground passes, a cliff fails", () => {
    const starts = [waypoint('Player_1_Start', 300, 500), waypoint('Player_2_Start', 700, 500)];
    const rough = { ...flat(100), samples: Array.from({ length: 100 * 100 }, (_, at) => (at % 100 >= 50 && at % 2 ? 109.81 : 100)) };
    const report = checkMap(input({ heights: rough, objects: starts }), FACTS, DEFAULT_OBJECT_LIMITS);
    const castles = report.findings.filter((finding) => finding.message.includes('castle'));

    assert.deepStrictEqual(
      castles.map(({ severity, message }) => [severity, message]),
      [
        ['error', "Player_2_Start: 0% of the castle's ground is buildable (radius 100, Keep)"],
        ['note', "Player_1_Start: 100% of the castle's ground is buildable (radius 100, Keep)"],
      ],
    );
  });

  test('a castle radius no INI gives is 280 and said to be unverified', () => {
    const report = checkMap(
      input({ heights: flat(150), objects: [waypoint('Player_1_Start', 400, 700), waypoint('Player_2_Start', 1100, 700)] }),
      { ...FACTS, castle: undefined },
      DEFAULT_OBJECT_LIMITS,
    );

    assert.ok(messages(report).some((message) => message.endsWith('(radius 280, unverified)')));
  });

  test('farms pack on the start’s own side at over 90% share: open ground holds three or more, a cramped corner warns', () => {
    const roomy = checkMap(
      input({ heights: flat(200), objects: [waypoint('Player_1_Start', 500, 1000), waypoint('Player_2_Start', 1500, 1000)] }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );
    const farmLines = roomy.findings.filter((finding) => finding.message.includes('farm'));

    assert.strictEqual(farmLines.length, 2);
    for (const line of farmLines) {
      const count = Number(/~(\d+) farms over 90%/.exec(line.message)?.[1]);

      assert.ok(count >= 3, line.message);
      assert.strictEqual(line.severity, 'note');
    }

    const cramped = checkMap(
      input({ heights: flat(40), objects: [waypoint('Player_1_Start', 100, 200), waypoint('Player_2_Start', 300, 200)] }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );

    assert.deepStrictEqual(messages(cramped, 'warning').filter((message) => message.includes('farm')), [
      'Player_1_Start: ~0 farms over 90% (radius 100)',
      'Player_2_Start: ~0 farms over 90% (radius 100)',
    ]);
  });

  test('every start must reach every other by ground: a pair a cliff wall parts is an error each', () => {
    const report = checkMap(
      input({
        heights: walled(100, 48, 52),
        objects: [waypoint('Player_1_Start', 200, 300), waypoint('Player_2_Start', 800, 300), waypoint('Player_3_Start', 200, 700)],
      }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );
    const unreachable = messages(report, 'error').filter((message) => message.includes('cannot be reached'));

    assert.deepStrictEqual(unreachable, [
      'Player_2_Start cannot be reached by ground from Player_1_Start',
      'Player_3_Start cannot be reached by ground from Player_2_Start',
    ]);
    const open = checkMap(
      input({ heights: flat(100), objects: [waypoint('Player_1_Start', 200, 300), waypoint('Player_2_Start', 800, 300)] }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );

    assert.ok(!messages(open, 'error').length, messages(open, 'error').join('\n'));
  });

  test('a waypoint name used twice, a link to a missing waypoint and an area of two points are warnings', () => {
    const report = checkMap(
      input({
        objects: [waypoint('Rally', 10, 20, 1), waypoint('rally', 30, 40, 2)],
        waypointLinks: [{ from: 1, to: 9 }],
        triggerAreas: [{ name: 'Gate', points: [[1, 2], [3, 4]] }],
      }),
      FACTS,
      DEFAULT_OBJECT_LIMITS,
    );

    assert.deepStrictEqual(
      report.findings.filter((finding) => finding.severity === 'warning').map(({ message, at }) => [message, at]),
      [
        ['Waypoint name rally is used twice; scripts find only one', [30, 40]],
        ['A waypoint link names waypoint 9, which the map lacks', [10, 20]],
        ['Area Gate has 2 points; an area needs 3', [1, 2]],
      ],
    );
  });

  test('texture tiles past 3095 are an error and a missing texture file a warning', () => {
    const report = checkMap(input({ textureTileCount: MAX_TEXTURE_TILES + 1, missingTextures: ['Grass'] }), FACTS, DEFAULT_OBJECT_LIMITS);

    assert.ok(messages(report, 'error').includes('Texture tiles: 3,096, over the 3,095 the game loads'));
    assert.deepStrictEqual(messages(report, 'warning'), ['Texture Grass has no file in the load order']);
    assert.ok(!messages(checkMap(input({ textureTileCount: MAX_TEXTURE_TILES }), FACTS, DEFAULT_OBJECT_LIMITS), 'error').some((message) => message.startsWith('Texture')));
  });

  test("a map over 1500 cells a side is an error; over WorldBuilder's 600, or a border over 80, a warning", () => {
    const sized = (width: number, border: number) => checkMap(input({ heights: { ...flat(2), width, border, samples: [] } }), FACTS, DEFAULT_OBJECT_LIMITS);

    assert.ok(messages(sized(1501, 0), 'error').includes('Size 1501 × 2 cells, over 1500 a side'));
    assert.ok(!messages(sized(1000, 0), 'error').some((message) => message.startsWith('Size')));
    assert.ok(messages(sized(650, 0), 'warning').includes('Size 650 × 2 cells, over the 600 a side WorldBuilder makes: the game may have trouble with it'));
    assert.ok(messages(sized(600, 81), 'warning').includes('Border 81 cells, over the 80 WorldBuilder makes: the game may have trouble with it'));
    assert.ok(!messages(sized(600, 80)).some((message) => /^(Size|Border)/.test(message)));
  });

  test("a castle flag's MaxCastleRadius disc must be buildable: a flag against a cliff is found, one on flat ground is not", () => {
    const heights = { ...flat(100), samples: Array.from({ length: 100 * 100 }, (_, at) => (at % 100 >= 50 && at % 2 ? 120 : 100)) };
    const flag = (x: number): CheckedObject => ({ ...object('CastleFlag'), x, y: 500 });
    const report = checkMap(input({ heights, objects: [flag(250), flag(700)] }), FACTS, DEFAULT_OBJECT_LIMITS);

    assert.deepStrictEqual(
      report.findings.filter((finding) => finding.message.startsWith('CastleFlag')).map(({ severity, message, at }) => [severity, message, at]),
      [['error', "CastleFlag: 0% of its castle's ground is buildable (radius 120)", [700, 500]]],
    );
  });

  test('findings come worst first, and without facts a note says what is not counted', () => {
    const report = checkMap(input({ objects: [waypoint('Rally', 0, 0), waypoint('Rally', 0, 0)] }), undefined, DEFAULT_OBJECT_LIMITS);
    const order = report.findings.map((finding) => finding.severity);

    assert.deepStrictEqual(order, [...order].sort((a, b) => ['error', 'warning', 'note'].indexOf(a) - ['error', 'warning', 'note'].indexOf(b)));
    assert.ok(messages(report, 'note').includes('The INI files are not read yet: trees, shrubs, props, castle flags and farms are not counted'));
  });

  test('a checker reads the ground once and checks the starts again only when they move', () => {
    const checker = createMapChecker();
    const heights = flat(100);
    const starts = [waypoint('Player_1_Start', 200, 300), waypoint('Player_2_Start', 800, 300)];
    const first = checker.check(input({ heights, objects: starts }), FACTS, DEFAULT_OBJECT_LIMITS);
    const second = checker.check(input({ heights, objects: [...starts, object('Rock')] }), FACTS, DEFAULT_OBJECT_LIMITS);
    const castle = (report: typeof first) => report.findings.find((finding) => finding.message.includes('castle'));

    assert.strictEqual(castle(second), castle(first));
    assert.strictEqual(second.counts.total, 1);
    const moved = checker.check(input({ heights, objects: [waypoint('Player_1_Start', 210, 300), starts[1]] }), FACTS, DEFAULT_OBJECT_LIMITS);

    assert.notStrictEqual(castle(moved), castle(first));
  });
});

suite('Map ground', () => {
  test('a cell is a cliff above a 9.8 corner range, not at 9.79, and one ring round it is a cliff too', () => {
    const ground = (step: number) => readGround({ ...flat(10), samples: Array.from({ length: 100 }, (_, at) => (at === 55 ? 100 + step : 100)) });
    const steep = ground(9.81);

    assert.ok(steep.flags[4 * 9 + 4] & CLIFF);
    assert.ok(steep.flags[3 * 9 + 3] & CLIFF, 'the dilated ring');
    assert.ok(!(steep.flags[1 * 9 + 1] & CLIFF));
    assert.ok(ground(9.79).flags.every((flags) => !(flags & CLIFF)));
  });

  test("a lake wets the cells whose centre it holds above the ground, deep past the wading depth; cells outside the playable boundary are border", () => {
    const heights = { ...flat(20), boundaries: [[15, 15]] as [number, number][] };
    const ground = readGround(heights, [{ height: 104, points: [[0, 0], [50, 0], [50, 50], [0, 50]] }]);
    const deep = readGround(heights, [{ height: 110, points: [[0, 0], [50, 0], [50, 50], [0, 50]] }]);

    assert.strictEqual(ground.flags[0] & (WET | DEEP), WET);
    assert.strictEqual(deep.flags[0] & (WET | DEEP), WET | DEEP);
    assert.strictEqual(ground.flags[10 * 19 + 10] & WET, 0);
    assert.ok(ground.flags[18 * 19 + 18] & BORDER);
    assert.strictEqual(ground.flags[14 * 19 + 14] & BORDER, 0);
  });

  test('samples past the end of a short height map read as 0 and never out of bounds', () => {
    const ground = readGround({ ...flat(10), samples: [1, 2, 3] });

    assert.strictEqual(ground.flags.length, 81);
    assert.strictEqual(ground.getCell(-5, 0), -1);
    assert.strictEqual(ground.getHeight(5000, 5000), 0);
  });
});

suite('Map check facts', () => {
  const OBJECTS: Record<string, string[]> = {
    Oak: ['Object Oak', '  KindOf = TREE IMMOBILE', '  Draw = W3DTreeDraw ModuleTag_Draw', '    ModelName = PTOak01', '  End', 'End'],
    Fern: ['Object Fern', '  KindOf = SHRUB', '  Draw = W3DTreeDraw ModuleTag_Draw', '    ModelName = PTFern', '  End', 'End'],
    CastleFlag: ['Object CastleFlag', '  Behavior = CastleBehavior Tag', '    MaxCastleRadius = 420.0', '  End', 'End'],
    Barrel: ['Object Barrel', '  Draw = W3DPropDraw ModuleTag_Draw', '    ModelName = PBBarrel', '  End', 'End'],
    Keep: ['Object Keep', '  Behavior = CastleBehavior Tag', '    MaxCastleRadius = 180.0', '  End', 'End'],
    GondorFarm: [
      'ChildObject GondorFarm FarmInterface',
      '  Side = Men',
      '  Behavior = TerrainResourceBehavior ModuleTag_NewMoney',
      '    Radius = FARM_RANGE ; how far we claim',
      '    MaxIncome = 25',
      '  End',
      'End',
    ],
    GondorForge: [
      'Object GondorForge',
      '  Side = Men',
      '  Behavior = TerrainResourceBehavior Tag',
      '    Radius = 50',
      '    MaxIncome = 0',
      '  End',
      'End',
    ],
  };
  const sources: MapCheckFactSources = {
    readObject: async (name) => OBJECTS[name],
    readPlayerTemplate: async (name) =>
      ({
        FactionMen: ['PlayerTemplate FactionMen', '  Side = Men', '  PlayableSide = Yes', '  StartingBuilding = Keep', 'End'],
        FactionCivilian: ['PlayerTemplate FactionCivilian', '  Side = Civilian', '  PlayableSide = No', 'End'],
        FactionArnor: ['PlayerTemplate FactionArnor', '  Side = Arnor', '  PlayableSide = No', '  StartingBuilding = ArnorFort', 'End'],
        FactionTutorial: ['PlayerTemplate FactionTutorial', '  Side = Men', '  PlayableSide = No', '  StartingBuilding = Keep', 'End'],
        FactionObserver: ['PlayerTemplate FactionObserver', '  Side = Observer', '  PlayableSide = No', 'End'],
      })[name],
    listPlayerTemplates: () => ['FactionMen', 'FactionCivilian', 'FactionArnor', 'FactionTutorial', 'FactionObserver'],
    listObjectNames: () => Object.keys(OBJECTS),
    readGameData: async () =>
      ['GameData', '  MaxRoadSegments = 4000', '  MinDistFromEdgeOfMapForBuild = 30.0', '  AllowedHeightVariationForBuilding = 10.0 ; as shipped', '  TerrainResourceCellSize = 20.0', 'End'].join('\n'),
    findMacro: (name) => (name.toUpperCase() === 'FARM_RANGE' ? '300' : undefined),
  };

  test('templates sort into the tree, shrub and prop buffers with their models, and a CastleBehavior gives a castle site', async () => {
    assert.deepStrictEqual(await classifyTemplates(['Oak', 'Fern', 'Barrel', 'CastleFlag', 'Missing'], sources), {
      buffered: [
        { template: 'oak', kind: 'tree', model: 'ptoak01' },
        { template: 'fern', kind: 'shrub', model: 'ptfern' },
        { template: 'barrel', kind: 'prop', model: 'pbbarrel' },
      ],
      castleSites: [{ template: 'castleflag', radius: 420 }],
    });
  });

  test("the rules come from GameData, the playable factions' starting castles and their paying farms, macros resolved", async () => {
    assert.deepStrictEqual(await readRuleFacts(sources), {
      minEdgeDistance: 30,
      heightVariation: 10,
      claimCellSize: 20,
      maxRoadSegments: 4000,
      castle: { radius: 180, template: 'Keep' },
      farms: [{ side: 'Men', template: 'GondorFarm', radius: 300 }],
      skirmishFactions: [
        { faction: 'FactionMen', side: 'Men' },
        { faction: 'FactionArnor', side: 'Arnor' },
        { faction: 'FactionTutorial', side: 'Men' },
      ],
    });
  });

  test("a module's lines run from its header to its own End", () => {
    assert.deepStrictEqual(findModuleLines(OBJECTS.Keep, 'CastleBehavior'), ['    MaxCastleRadius = 180.0']);
    assert.strictEqual(findModuleLines(OBJECTS.Oak, 'CastleBehavior'), undefined);
  });

  test('object limits take each number set and the default for one missing or not positive', () => {
    assert.deepStrictEqual(readObjectLimits(undefined), DEFAULT_OBJECT_LIMITS);
    assert.deepStrictEqual(readObjectLimits({ total: { soft: 10, hard: -1 }, trees: 'many', shrubs: null }), {
      ...DEFAULT_OBJECT_LIMITS,
      total: { soft: 10, hard: DEFAULT_OBJECT_LIMITS.total.hard },
    });
  });
});
