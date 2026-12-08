import * as assert from 'assert';
import { DEFAULT_ANIMAL_WANDER } from '../../game/objects/animalWander';
import type { CritterTemplate } from '../../game/objects/animalWander';
import { getClipRateScale } from '../../game/objects/clipRate';
import type { UnitLocomotion } from '../../game/objects/unitProfile';
import type { ScriptTreeNode } from '../../webview/shared/scriptTreeText';
import type { HeightsView, MapToPage, MapView, ObjectView, TerrainView } from '../../webview/map/protocol';

const loadLiving = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  return {
    /* eslint-disable @typescript-eslint/no-require-imports */
    ...(require('../../webview/map/livingMap') as typeof import('../../webview/map/livingMap')),
    ...(require('../../webview/map/playgroundStore') as typeof import('../../webview/map/playgroundStore')),
    ...(require('../../webview/map/playgroundOrders') as typeof import('../../webview/map/playgroundOrders')),
    /* eslint-enable @typescript-eslint/no-require-imports */
  };
};

const WALK: UnitLocomotion = { speed: 20, turnRate: 4 * Math.PI, turnThreshold: 0.26, arrivalDistance: 1 };
const SIZE = 21;
const groundHeight = (x: number) => x / 10;

const buildGround = (wall?: number): { heights: HeightsView; terrain: TerrainView } => {
  const samples = new Float32Array(SIZE * SIZE).map((_, at) => (at % SIZE) * 1);
  const flags = new Uint8Array(SIZE * SIZE).map((_, at) => (wall !== undefined && at % SIZE === wall ? 1 : 0));

  return {
    heights: { width: SIZE, height: SIZE, border: 0, boundaries: [[SIZE - 1, SIZE - 1]], samples },
    terrain: { verticalScale: 1, passability: { version: 7, planes: 5, flags }, water: [] } as unknown as TerrainView,
  };
};

const placeDeer = (index: number, x: number, y: number, name: string): ObjectView => ({
  index,
  x,
  y,
  z: 0,
  angle: 0,
  flags: 0,
  template: 'TestLivingDeer',
  properties: [{ key: 'objectName', value: { type: 'string', value: name } }],
});

const meadow: ObjectView = {
  index: 1,
  x: 190,
  y: 100,
  z: 0,
  angle: 0,
  flags: 0,
  template: '*Waypoints/Waypoint',
  properties: [{ key: 'waypointName', value: { type: 'string', value: 'Meadow' } }],
};

const moveScript = (name: string): ScriptTreeNode => ({
  kind: 'script',
  name: 'Send the deer',
  comment: '',
  active: true,
  activeAt: 0,
  oneShot: true,
  difficulties: [],
  subroutine: false,
  conditions: [[{ name: 'CONDITION_TRUE', parameters: [] }]],
  actions: [{ name: 'MOVE_NAMED_UNIT_TO', parameters: [name, 'Meadow'] }],
  actionsFalse: [],
});

const DEER: CritterTemplate = {
  template: 'TestLivingDeer',
  radius: 4,
  wander: { ...DEFAULT_ANIMAL_WANDER, wanderPercentage: 0, updateTimer: 0 },
  panicSpeed: 45,
};

const startLiving = (options: { wall?: number; movers?: { x: number; y: number }[]; critter?: CritterTemplate; scripts?: ScriptTreeNode[] }) => {
  const living = loadLiving();
  const ground = buildGround(options.wall);
  const objects = [placeDeer(0, 50, 100, 'Doe'), meadow];
  const map = { objects, scripts: [options.scripts ?? [moveScript('Doe')]], waypointLinks: [] } as unknown as MapView;
  const shown: { objects?: readonly ObjectView[] }[] = [];
  const posted: unknown[] = [];
  const forgotten: number[] = [];
  const empty = { parts: [] };
  const receive = (message: unknown) => living.receivePlayground(message as MapToPage);

  receive({ kind: 'playgroundObject', template: 'TestLivingDeer', scene: {}, unit: { radius: 4, locomotion: WALK } });
  for (const conditions of ['', 'MOVING']) {
    receive({ kind: 'playgroundComposition', template: 'TestLivingDeer', conditions, shared: conditions, composition: empty });
  }

  let map3d: ReturnType<typeof living.createLivingMap>;
  const host = {
    post: (message: unknown) => posted.push(message),
    getMap: () => map,
    getHeights: () => ground.heights,
    getTerrain: () => ground.terrain,
    groundHeight,
    getFocus: () => ({ x: 100, y: 100, distance: 300 }),
    showObjects: () => shown.push({ objects: map3d.getViews() }),
    previewObjects: () => undefined,
    forgetInstance: (id: number) => forgotten.push(id),
    fireEffect: () => undefined,
    listMovers: () => (options.movers ?? []).map((mover) => ({ ...mover, radius: 5, isMoving: false })),
    onStatus: () => undefined,
  };

  map3d = living.createLivingMap(host);
  map3d.start();
  map3d.receive([options.critter ?? DEER]);
  return { ...living, living: map3d, objects, shown, posted, forgotten };
};

const runFor = (living: { advance(now: number, seconds: number): boolean }, seconds: number, from = 0) => {
  for (let now = from; now <= from + seconds + 1e-9; now += 0.1) {
    living.advance(now, 0.1);
  }
};

suite('Living map', () => {
  test('asks the editor which templates live, once', () => {
    const living = loadLiving();
    const posted: { kind: string; templates?: string[] }[] = [];
    const map = { objects: [placeDeer(0, 50, 100, 'Doe'), meadow], scripts: [], waypointLinks: [] } as unknown as MapView;
    const map3d = living.createLivingMap({
      post: (message) => posted.push(message as { kind: string }),
      getMap: () => map,
      getHeights: () => undefined,
      getTerrain: () => undefined,
      groundHeight: () => 0,
      getFocus: () => undefined,
      showObjects: () => undefined,
      previewObjects: () => undefined,
      forgetInstance: () => undefined,
      fireEffect: () => undefined,
      listMovers: () => [],
      onStatus: () => undefined,
    });

    map3d.start();
    map3d.stop();
    map3d.start();
    assert.deepStrictEqual(posted, [{ kind: 'loadCritters', templates: ['TestLivingDeer'] }]);
  });

  test('a scripted walk goes at the locomotor\'s speed, raising MOVING, the clip fitted to that speed, on the ground', () => {
    const { living, objects } = startLiving({});

    runFor(living, 1);

    const [deer] = living.listDrawn();

    assert.ok(deer, 'the deer near the camera is drawn in full');
    assert.strictEqual(deer.action?.speed, WALK.speed);
    assert.deepStrictEqual(loadLiving().listActionConditions(deer.action), ['MOVING']);
    assert.ok(Math.abs(deer.position[2] - groundHeight(deer.position[0])) < 1e-9, 'it stands on the ground');
    assert.ok(Math.abs(getClipRateScale({ distance: 30 }, { speed: deer.action!.speed!, naturalSeconds: 2, frameSeconds: 2, weaponCycle: 0 }) - 20 / 15) < 1e-9);
    assert.strictEqual(objects[0].x, 50, 'the map\'s own placement stays where it was');
  });

  test('a walk stops where the ground ends rather than crossing a cliff', () => {
    const { living } = startLiving({ wall: 15 });

    runFor(living, 15);

    const x = living.stats.positions[0][0];

    assert.ok(x <= 140 && x > 120, `stopped short of the cliff ring at 140, at ${x}`);
    assert.strictEqual(living.stats.walking, 0);
  });

  test('without a cliff it walks all the way, then stands', () => {
    const { living } = startLiving({});

    runFor(living, 15);
    assert.ok(Math.abs(living.stats.positions[0][0] - 190) <= 1);
    assert.strictEqual(living.listDrawn()[0].action, undefined, 'standing, it shows no motion');
  });

  test('a unit in flee range on a scan frame sends it running, scared, at its panic speed', () => {
    const { living } = startLiving({
      scripts: [],
      movers: [{ x: 40, y: 100 }],
      critter: { ...DEER, wander: { ...DEER.wander!, updateTimer: 1, fleeRange: 50, fleeDistance: 100 } },
    });

    runFor(living, 0.3);

    const [deer] = living.listDrawn();

    assert.deepStrictEqual(deer.conditions, ['PANICKING']);
    assert.strictEqual(deer.action?.speed, 45);
    assert.ok(deer.position[0] > 50, 'it runs away from the unit, east');
  });

  test('stopping puts the map\'s placements back and frees what was drawn', () => {
    const { living, shown, forgotten } = startLiving({});

    runFor(living, 1);
    living.stop();
    assert.strictEqual(living.getViews(), undefined);
    assert.strictEqual(shown.at(-1)?.objects, undefined, 'the last show is of the map\'s own placements');
    assert.deepStrictEqual(forgotten, [loadLiving().LIVING_ID_BASE]);
    assert.deepStrictEqual(living.listDrawn(), []);
  });
});
