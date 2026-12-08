import * as assert from 'assert';
import type { MapBlendRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { readGround, type GroundHeights } from '../../formats/map/mapGround';
import { TERRAIN_PLANES } from '../../formats/map/mapTerrain';
import { IMPASSABLE_PATCH_MASK, buildImpassablePatch } from '../../game/mapdebug/buildImpassablePatch';
import { createDebugChecker, getRiverOutline, type DebugMapInput } from '../../game/mapdebug/createDebugChecker';
import { findCrowdedStarts } from '../../game/mapdebug/findCrowdedStarts';
import { findHardSeams } from '../../game/mapdebug/findHardSeams';
import { FLOAT_HEIGHT, findObjectFlaws } from '../../game/mapdebug/findObjectFlaws';
import { findRoadGaps } from '../../game/mapdebug/findRoadGaps';
import { STRETCH_RANGE, findStretchedCliffs } from '../../game/mapdebug/findStretchedCliffs';
import { findUnreachableGround } from '../../game/mapdebug/findUnreachableGround';
import { EDGE_DROP, findWaterEdges } from '../../game/mapdebug/findWaterEdges';
import { groupCells } from '../../game/mapdebug/groupCells';
import { ROAD_END, ROAD_START } from '../../formats/map/mapRoads';

const IMPASSABLE = 1 << TERRAIN_PLANES.impassable;

const flat = (size: number, height = 100): GroundHeights & { samples: number[]; planes: Uint8Array } => ({
  width: size,
  height: size,
  border: 0,
  boundaries: [[size - 1, size - 1]],
  samples: new Array<number>(size * size).fill(height),
  verticalScale: 1,
  planes: new Uint8Array(size * size),
});

const plateau = () => {
  const heights = flat(40);

  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      if (x >= 15 && x < 26 && y >= 15 && y < 26) {
        heights.samples[y * 40 + x] = 180;
      }
      const isRing = x >= 14 && x < 26 && y >= 14 && y < 26 && (x < 16 || x > 23 || y < 16 || y > 23);

      if (isRing) {
        heights.planes[y * 40 + x] = IMPASSABLE;
      }
    }
  }
  return heights;
};

const CLASSES: MapTextureClass[] = [
  { firstTile: 0, tileCount: 16, width: 4, name: 'Grass' },
  { firstTile: 16, tileCount: 16, width: 4, name: 'Rock' },
];

const record = (flags: Partial<MapBlendRecord>): MapBlendRecord => ({
  tile: 16 << 2,
  horizontal: false,
  vertical: false,
  rightDiagonal: false,
  leftDiagonal: false,
  inverted: false,
  longDiagonal: 0,
  customEdgeClass: -1,
  ...flags,
});

const halves = (size: number, split: number) => ({
  tiles: Uint16Array.from({ length: size * size }, (_, at) => (at % size < split ? 0 : 16 << 2)),
  blends: new Uint32Array(size * size),
  extraBlends: new Uint32Array(size * size),
  cliffs: new Uint32Array(size * size),
  textureClasses: CLASSES,
  blendRecords: [] as MapBlendRecord[],
  cliffRecords: [],
});

suite('Map debug: groupCells', () => {
  test('gathers touching cells, diagonals included, the largest group first', () => {
    const mask = new Array<number>(15).fill(0);

    mask[3] = mask[9] = 1;
    mask[10] = mask[11] = mask[12] = 1;
    const groups = groupCells(mask, 5, 3);

    assert.deepStrictEqual(
      groups.map((group) => group.count),
      [3, 2],
    );
    assert.strictEqual(groups[0].centre, 11, 'the middle of the run');
  });
});

suite('Map debug: unreachable ground', () => {
  test('finds an enclosed plateau and says cliffs cut it off', () => {
    const ground = readGround(plateau());
    const found = findUnreachableGround(ground, [[50, 50]]);

    assert.strictEqual(found.seed, 'starts');
    assert.strictEqual(found.findings.length, 1);
    assert.match(found.findings[0].message, /enclosed by cliffs; not marked impassable/);
    assert.ok(found.cellCount > 20, `${found.cellCount} cells`);
    assert.strictEqual(found.cells[20 * 39 + 20], 1);
    assert.strictEqual(found.cells[5 * 39 + 5], 0);
    const [x, y] = found.findings[0].at;

    assert.ok(x > 160 && x < 240 && y > 160 && y < 240, `at ${x}, ${y}`);
  });

  test('a map without starts walks from its middle, so ground cut off from the middle is found', () => {
    const heights = flat(40);

    for (let y = 0; y < 40; y++) {
      heights.planes[y * 40 + 30] = IMPASSABLE;
    }
    const found = findUnreachableGround(readGround(heights), []);

    assert.strictEqual(found.seed, 'middle');
    assert.strictEqual(found.cells[10 * 39 + 35], 1, 'east of the wall');
    assert.strictEqual(found.cells[10 * 39 + 10], 0, 'the middle side');
  });

  test('ground walled in by deep water is said to be cut off by water', () => {
    const heights = flat(40);
    const lake = { height: 120, points: [[50, 50], [350, 50], [350, 350], [50, 350]] as [number, number][] };
    const island = flat(40);

    for (let y = 15; y < 26; y++) {
      for (let x = 15; x < 26; x++) {
        island.samples[y * 40 + x] = 160;
      }
    }
    const found = findUnreachableGround(readGround({ ...heights, samples: island.samples }, [lake]), [[10, 10]]);

    assert.strictEqual(found.findings.length, 1);
    assert.match(found.findings[0].message, /cut off by deep water/);
  });

  test('a map every start reaches finds nothing', () => {
    assert.strictEqual(findUnreachableGround(readGround(flat(20)), [[50, 50]]).findings.length, 0);
  });
});

suite('Map debug: Mark unreachable as impassable', () => {
  test('the patch sets the impassable plane on the unreachable cells only, and the check then finds none', () => {
    const heights = plateau();
    const found = findUnreachableGround(readGround(heights), [[50, 50]]);
    const patch = buildImpassablePatch(found.cells, heights.width, heights.height, heights.planes)!;

    assert.strictEqual(patch.planeMask, IMPASSABLE_PATCH_MASK);
    const planes = heights.planes.slice();

    for (let row = 0; row < patch.rect.height; row++) {
      for (let column = 0; column < patch.rect.width; column++) {
        const at = (patch.rect.y + row) * heights.width + patch.rect.x + column;

        planes[at] = (planes[at] & ~IMPASSABLE_PATCH_MASK) | (patch.planes![row * patch.rect.width + column] & IMPASSABLE_PATCH_MASK);
      }
    }
    assert.strictEqual(planes[20 * 40 + 20], IMPASSABLE, 'the top is marked');
    assert.strictEqual(planes[5 * 40 + 5], 0, 'ground outside the rectangle is untouched');
    assert.strictEqual(findUnreachableGround(readGround({ ...heights, planes }), [[50, 50]]).cellCount, 0);
  });

  test('extra passable is cleared on a marked cell, or units would walk it regardless', () => {
    const mask = new Uint8Array(9);

    mask[4] = 1;
    const flags = new Uint8Array(16).fill(1 << TERRAIN_PLANES.extraPassable);
    const patch = buildImpassablePatch(mask, 4, 4, flags)!;

    assert.deepStrictEqual(patch.rect, { x: 1, y: 1, width: 1, height: 1 });
    assert.deepStrictEqual(Array.from(patch.planes!), [IMPASSABLE]);
  });

  test('nothing to mark gives no patch', () => {
    assert.strictEqual(buildImpassablePatch(new Uint8Array(9), 4, 4, new Uint8Array(16)), undefined);
  });
});

suite('Map debug: hard texture edges', () => {
  const grid = (size: number) => ({ width: size, height: size, border: 0, boundaries: [[size - 1, size - 1]] as [number, number][] });

  test('two classes meeting with no blend are a seam along the whole edge', () => {
    const seams = findHardSeams(grid(10), halves(10, 5));

    assert.strictEqual(seams.edgeCount, 9, 'one edge per row of cells');
    assert.strictEqual(seams.findings.length, 1);
    assert.match(seams.findings[0].message, /Grass against Rock with no blend/);
    assert.strictEqual(seams.cells[3 * 9 + 4], 1);
    assert.strictEqual(seams.cells[3 * 9 + 5], 1);
    assert.strictEqual(seams.cells[3 * 9 + 2], 0);
  });

  test('a blend fading the neighbour in across the edge removes the seam; one facing away does not', () => {
    const blended = halves(10, 5);

    blended.blendRecords = [record({ horizontal: true }), record({ horizontal: true, inverted: true })];
    for (let row = 0; row < 10; row++) {
      blended.blends[row * 10 + 4] = 1;
    }
    assert.strictEqual(findHardSeams(grid(10), blended).edgeCount, 0);

    for (let row = 0; row < 10; row++) {
      blended.blends[row * 10 + 4] = 2;
    }
    assert.strictEqual(findHardSeams(grid(10), blended).edgeCount, 9, 'a blend toward -x leaves the east edge hard');
  });

  test('the rock cell fading the grass in from the west, as an extra blend, also blends', () => {
    const blended = halves(10, 5);

    blended.blendRecords = [{ ...record({ horizontal: true, inverted: true }), tile: 0 }];
    for (let row = 0; row < 10; row++) {
      blended.extraBlends[row * 10 + 5] = 1;
    }
    assert.strictEqual(findHardSeams(grid(10), blended).edgeCount, 0);
  });

  test('cliff cells and the border are left out, and two classes of one terrain type never seam', () => {
    const cliffs = halves(10, 5);

    cliffs.cliffs.fill(1);
    assert.strictEqual(findHardSeams(grid(10), cliffs).edgeCount, 0);
    assert.strictEqual(findHardSeams({ ...grid(10), border: 1, boundaries: [[3, 8]] }, halves(10, 5)).edgeCount, 0, 'the seam lies past the playable area');
    const same = { ...halves(10, 5), textureClasses: [CLASSES[0], { ...CLASSES[1], name: 'grass' }] };

    assert.strictEqual(findHardSeams(grid(10), same).edgeCount, 0);
  });
});

suite('Map debug: visible water edges', () => {
  const lake = (height: number, points: [number, number][], name = 'Pond') => ({ name, height, points });
  const square: [number, number][] = [[50, 50], [150, 50], [150, 150], [50, 150]];

  test('a lake standing above flat ground shows its whole edge', () => {
    const edges = findWaterEdges([lake(100 + EDGE_DROP + 4, square)], flat(30));

    assert.strictEqual(edges.findings.length, 1);
    assert.match(edges.findings[0].message, /Pond: 400 units of its edge stand over lower ground/);
    assert.ok(edges.lines.length >= 16, 'every side drawn');
  });

  test('a lake whose edge meets a rim at its height shows nothing', () => {
    const heights = flat(30);

    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 30; x++) {
        const isInside = x > 5 && x < 15 && y > 5 && y < 15;

        heights.samples[y * 30 + x] = isInside ? 100 : 120;
      }
    }
    assert.strictEqual(findWaterEdges([lake(115, square)], heights).findings.length, 0);
  });

  test('a lake under the ground is listed as such', () => {
    const edges = findWaterEdges([lake(50, square)], flat(30));

    assert.match(edges.findings[0].message, /lies wholly under the ground/);
    assert.strictEqual(edges.lines.length, 0);
  });

  test("an edge another lake's surface goes on past, at the same height, is hidden", () => {
    const east: [number, number][] = [[150, 50], [250, 50], [250, 150], [150, 150]];
    const edges = findWaterEdges([lake(110, square, 'West'), lake(110, east, 'East')], flat(30));
    let shared = 0;

    for (let at = 0; at < edges.lines.length; at += 4) {
      if (edges.lines[at] === 150 && edges.lines[at + 2] === 150) {
        shared += Math.abs(edges.lines[at + 3] - edges.lines[at + 1]);
      }
    }
    assert.ok(shared <= 5, `${shared} units drawn along x = 150`);
  });
});

suite('Map debug: stretched cliffs', () => {
  test('a steep cell with no cliff record is found; one with a record is not', () => {
    const heights = flat(10);

    heights.samples[5 * 10 + 5] = 100 + STRETCH_RANGE + 10;
    const textures = halves(10, 10);
    const stretched = findStretchedCliffs({ ...heights, textures });

    assert.strictEqual(stretched.cells[4 * 9 + 4], 1, 'the four cells round the raised corner');
    assert.strictEqual(stretched.findings.length, 1);
    textures.cliffs.fill(1);
    assert.strictEqual(findStretchedCliffs({ ...heights, textures }).findings.length, 0);
  });
});

suite('Map debug: misplaced objects', () => {
  const ground = readGround(flat(30));
  const placed = (template: string, x: number, y: number, z = 0, flags = 0) => ({ template, x, y, z, flags });

  test('finds objects off the map, floating and placed twice; waypoints only off the map; road points never', () => {
    const found = findObjectFlaws(
      [
        placed('Rock', 500, 500),
        placed('Barrel', 100, 100, FLOAT_HEIGHT + 30),
        placed('Tree', 120, 120),
        placed('tree', 120.2, 119.9),
        placed('*Waypoints/Waypoint', -50, 20),
        placed('*Waypoints/Waypoint', 30, 30, 90),
        placed('Road', 40, 40, 90, ROAD_START),
      ],
      ground,
    );

    assert.deepStrictEqual(
      found.findings.map((finding) => finding.message),
      [
        'Rock stands off the map, at 500, 500',
        `Barrel floats ${FLOAT_HEIGHT + 30} above the ground`,
        'tree is placed twice on one spot (objects 3 and 4)',
        'A waypoint stands off the map, at -50, 20',
      ],
    );
    assert.strictEqual(found.points.length, 4);
  });

  test("an object lifted onto a lake's surface, or standing in a river, does not float", () => {
    const lake = { height: 140, points: [[50, 50], [150, 50], [150, 150], [50, 150]] as [number, number][] };
    const river = getRiverOutline([
      { a: [200, 50], b: [240, 50] },
      { a: [200, 250], b: [240, 250] },
    ]);
    const found = findObjectFlaws([placed('Ripple', 100, 100, 40), placed('Ripple', 220, 100, 40)], ground, [lake], [river]);

    assert.strictEqual(found.findings.length, 0);
  });
});

suite('Map debug: roads that miss', () => {
  const road = (type: string, from: [number, number], to: [number, number]) => [
    { template: type, x: from[0], y: from[1], flags: ROAD_START },
    { template: type, x: to[0], y: to[1], flags: ROAD_END },
  ];

  test('two free ends of one type a few units apart are found once', () => {
    const gaps = findRoadGaps([...road('Dirt', [0, 0], [100, 0]), ...road('Dirt', [104, 3], [200, 0])]);

    assert.strictEqual(gaps.findings.length, 1);
    assert.match(gaps.findings[0].message, /Two dirt road ends lie 5\.0 apart/);
    assert.deepStrictEqual(gaps.lines, [100, 0, 104, 3]);
  });

  test('joined ends, ends of two types and ends far apart are left alone', () => {
    assert.strictEqual(findRoadGaps([...road('Dirt', [0, 0], [100, 0]), ...road('Dirt', [100, 0], [200, 0])]).findings.length, 0);
    assert.strictEqual(findRoadGaps([...road('Dirt', [0, 0], [100, 0]), ...road('Stone', [104, 0], [200, 0])]).findings.length, 0);
    assert.strictEqual(findRoadGaps([...road('Dirt', [0, 0], [100, 0]), ...road('Dirt', [130, 0], [200, 0])]).findings.length, 0);
  });
});

suite('Map debug: crowded starts', () => {
  test('starts nearer than two castle radii are found', () => {
    const starts = [
      { name: 'Player_1_Start', x: 0, y: 0 },
      { name: 'Player_2_Start', x: 300, y: 0 },
      { name: 'Player_3_Start', x: 2000, y: 0 },
    ];
    const crowded = findCrowdedStarts(starts, 200);

    assert.strictEqual(crowded.findings.length, 1);
    assert.match(crowded.findings[0].message, /Player_1_Start and Player_2_Start stand 300 apart/);
  });
});

suite('Map debug: createDebugChecker', () => {
  const input = (parts: Partial<DebugMapInput> = {}): DebugMapInput => ({
    heights: plateau(),
    terrainVersion: 0,
    textures: undefined,
    water: [],
    rivers: [],
    objects: [],
    starts: [{ name: 'Player_1_Start', x: 50, y: 50 }],
    castleRadius: 100,
    ...parts,
  });

  test('a check runs again only when what it reads changed', () => {
    const checker = createDebugChecker();
    const ids = new Set(['unreachable', 'objects'] as const);
    const first = input();
    const [unreachable, objects] = checker.run(first, ids);

    assert.strictEqual(unreachable.findings.length, 1);
    const again = checker.run({ ...first, objects: [] }, ids);

    assert.strictEqual(again[0], unreachable, 'the ground check kept its result');
    assert.notStrictEqual(again[1], objects, 'new objects ran the object check');
    assert.notStrictEqual(checker.run({ ...first, terrainVersion: 1 }, ids)[0], unreachable, 'a terrain change ran the ground check');
  });

  test('only the checks asked for run, in the listed order', () => {
    const results = createDebugChecker().run(input(), new Set(['starts', 'seams'] as const));

    assert.deepStrictEqual(
      results.map((result) => result.id),
      ['seams', 'starts'],
    );
  });
});
