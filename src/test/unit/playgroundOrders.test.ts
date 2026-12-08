import * as assert from 'assert';
import type { UnitProfile, UnitWeapon } from '../../game/objects/unitProfile';
import type { PlaygroundInstance } from '../../webview/map/playgroundStore';

const loadOrders = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  return {
    /* eslint-disable @typescript-eslint/no-require-imports */
    ...(require('../../webview/map/playgroundOrders') as typeof import('../../webview/map/playgroundOrders')),
    ...(require('../../webview/map/playgroundStore') as typeof import('../../webview/map/playgroundStore')),
    ...(require('../../webview/map/playgroundPass') as typeof import('../../webview/map/playgroundPass')),
    /* eslint-enable @typescript-eslint/no-require-imports */
  };
};

const BOW: UnitWeapon = {
  name: 'TestBow',
  slot: 0,
  range: 102.5,
  minimumRange: 0,
  isMelee: false,
  preAttackDelay: 0,
  preAttackType: 'PER_SHOT',
  delayBetweenShots: 0,
  firingDuration: 0,
  clipSize: 1,
  clipReloadTime: 1,
  aimDelta: Math.PI,
  weaponSpeed: 1000,
  minWeaponSpeed: 0,
  maxWeaponSpeed: 0,
  scalesWeaponSpeed: false,
};
const ARCHER: UnitProfile = {
  radius: 5,
  locomotion: { speed: 50, turnRate: 100, turnThreshold: Math.PI / 12, arrivalDistance: 1 },
  weapon: BOW,
};

const { advanceOrders, getUnitCombat, giveOrder, listActionConditions, playground, receivePlayground, createPlaygroundPass } =
  loadOrders();
const WALKER: UnitProfile = { radius: 5, locomotion: { speed: 50, turnRate: Math.PI, turnThreshold: Math.PI / 12, arrivalDistance: 1 } };

let templateCount = 0;

const answerTemplate = (unit: UnitProfile | undefined) => {
  const template = `TestUnit${++templateCount}`;

  receivePlayground({ kind: 'playgroundObject', template, scene: {} as never, unit });
  return template;
};

const place = (template: string, x: number, changes: Partial<PlaygroundInstance> = {}): PlaygroundInstance => {
  const instance: PlaygroundInstance = {
    id: playground.nextId++,
    template,
    position: [x, 0, 0],
    angle: 0,
    houseColour: null,
    conditions: [],
    ...changes,
  };

  playground.instances.push(instance);
  return instance;
};

const fired: string[] = [];
const HOST = { groundHeight: () => 0, getShooters: () => [], fireEffect: (name: string) => fired.push(name) };

const run = (start: number, end: number) => {
  let isBusy = false;

  for (let now = start + 1 / 30; now <= end + 1e-9; now += 1 / 30) {
    isBusy = advanceOrders(now, 1 / 30, HOST);
  }
  return isBusy;
};

suite('Playground orders', () => {
  teardown(() => {
    playground.instances = [];
    playground.projectiles = [];
    fired.length = 0;
  });

  test('a move goes to its point at the unit speed, ends there and the frames stop', () => {
    const archer = place(answerTemplate(ARCHER), 0);

    giveOrder(archer, { kind: 'move', x: 50, y: 0 });
    assert.strictEqual(run(0, 0.5), true);
    assert.ok(Math.abs(archer.position[0] - 25) < 1e-6);
    assert.strictEqual(archer.action?.isMoving, true);

    run(0.5, 1.1);
    assert.ok(Math.abs(archer.position[0] - 50) <= 1, `stopped at ${archer.position[0]}`);
    assert.strictEqual(archer.order, undefined);
    assert.strictEqual(advanceOrders(1.2, 1 / 30, HOST), false, 'nothing ordered, flying or hit asks for a frame');
  });

  test('an attack closes to the reach, then fires on the weapon timing', () => {
    const archer = place(answerTemplate(ARCHER), 0);
    const dummy = place('Target dummy', 200, { isDummy: true });

    giveOrder(archer, { kind: 'attack', target: dummy.id });
    run(0, 0.5);
    assert.strictEqual(archer.action?.isMoving, true);
    assert.strictEqual(archer.shots ?? 0, 0);

    run(0.5, 2);
    assert.ok(archer.position[0] > 200 - 108 && archer.position[0] < 200 - 98, `stopped at ${archer.position[0]}`);
    assert.ok((archer.shots ?? 0) >= 1);
    assert.strictEqual(archer.action?.isAttacking, true);
  });

  test('an attack on an object removed ends', () => {
    const archer = place(answerTemplate(ARCHER), 0);
    const dummy = place('Target dummy', 50, { isDummy: true });

    giveOrder(archer, { kind: 'attack', target: dummy.id });
    run(0, 0.1);
    playground.instances = playground.instances.filter((each) => each !== dummy);
    run(0.1, 0.2);

    assert.strictEqual(archer.order, undefined);
  });

  test('an order to a unit whose template came without a profile ends rather than waiting', () => {
    const statue = place(answerTemplate(undefined), 0);
    const waiting = place('TestNotYetAnswered', 10);

    giveOrder(statue, { kind: 'move', x: 50, y: 0 });
    giveOrder(waiting, { kind: 'move', x: 50, y: 0 });
    run(0, 0.1);

    assert.strictEqual(statue.order, undefined);
    assert.deepStrictEqual(waiting.order, { kind: 'move', x: 50, y: 0 }, 'one still coming waits');
    assert.strictEqual(getUnitCombat(waiting), undefined);
    assert.deepStrictEqual(getUnitCombat(statue), { locomotion: undefined, rangeWeapon: undefined, firingWeapon: undefined, radius: 0 });
  });

  test('a new order keeps the reload in progress, and a stop ends it', () => {
    const archer = place(answerTemplate(ARCHER), 0);
    const dummy = place('Target dummy', 50, { isDummy: true });

    giveOrder(archer, { kind: 'attack', target: dummy.id });
    run(0, 0.1);
    assert.strictEqual(archer.shots, 1);

    giveOrder(archer, { kind: 'attack', target: dummy.id });
    run(0.1, 0.5);
    assert.strictEqual(archer.shots, 1, 'still reloading after the order given again');
    run(0.5, 1.1);
    assert.strictEqual(archer.shots, 2);

    giveOrder(archer, undefined);
    assert.strictEqual(archer.weaponClock, undefined);
  });

  test('a turn order turns at the unit turn rate, showing its turn past the threshold, and ends facing its angle', () => {
    const walker = place(answerTemplate(WALKER), 0);

    giveOrder(walker, { kind: 'turn', angle: Math.PI / 2 });
    run(0, 1 / 30);
    assert.ok(Math.abs(walker.angle - Math.PI / 30) < 1e-6, `turned to ${walker.angle}`);
    assert.deepStrictEqual(listActionConditions(walker.action), ['TURN_LEFT']);

    run(1 / 30, 0.6);
    assert.ok(Math.abs(walker.angle - Math.PI / 2) < 1e-6, `stopped at ${walker.angle}`);
    assert.strictEqual(walker.order, undefined);
  });

  test('a turn above half speed shows as a high-speed turn only for a locomotor with high-speed turns', () => {
    const turnAtSpeed = (unit: UnitProfile) => {
      const walker = place(answerTemplate(unit), 0);

      giveOrder(walker, { kind: 'move', x: 1000, y: 0 });
      run(0, 0.5);
      giveOrder(walker, { kind: 'move', x: walker.position[0], y: 1000 });
      run(0.5, 0.5 + 1 / 30);
      return listActionConditions(walker.action);
    };

    assert.deepStrictEqual(
      turnAtSpeed({ ...WALKER, locomotion: { ...WALKER.locomotion!, hasHighSpeedTurns: true } }),
      ['MOVING', 'TURN_LEFT', 'TURN_LEFT_HIGH_SPEED'],
    );
    assert.deepStrictEqual(turnAtSpeed(WALKER), ['MOVING']);
  });

  test('the pass draws its objects in a mirror, clipped at the water, and into the shadow map', () => {
    const drawn: number[] = [];
    const clips: [string, unknown][] = [];
    const known: Record<string, unknown> = {
      getUniformLocation: (_program: unknown, name: string) => name,
      getAttribLocation: () => 0,
      drawElements: (_mode: number, count: number) => drawn.push(count),
      uniform4fv: (name: string, value: number[]) => name === 'heightPlane' && clips.push([name, [...value]]),
      uniform1i: (name: string, value: number) => name === 'clipsBelowGround' && clips.push([name, value]),
    };
    const gl = new Proxy(known, {
      get: (target, name: string) => target[name] ?? (/^[A-Z_0-9]+$/.test(name) ? 1 : () => ({})),
    }) as unknown as WebGL2RenderingContext;
    const pass = createPlaygroundPass({ gl, canvas: { width: 1, height: 1 } as HTMLCanvasElement, onChange: () => undefined, groundHeight: () => 0 });
    const template = answerTemplate({ radius: 5 });
    const model = `TestModel${templateCount}`;

    receivePlayground({ kind: 'playgroundObject', template, scene: { name: template, states: [], fx: [] } as never });
    receivePlayground({
      kind: 'playgroundComposition',
      template,
      conditions: '',
      shared: '',
      composition: {
        parts: [{ id: 'body', source: { owner: template, field: 'Draw' }, model, placement: { kind: 'origin' }, subObjectRules: [], isShown: true }],
        notes: [],
      } as never,
    });
    receivePlayground({
      kind: 'playgroundModel',
      name: model,
      scene: {
        meshes: [{ name: 'M', container: 'UNIT', positions: new Float32Array(9), indices: new Uint32Array(3), alphaTest: false, blend: 'opaque', hidden: false }],
        boxes: [],
        textures: [],
        missing: [],
        bounds: { min: [0, 0, 0], max: [0, 0, 0] },
      } as never,
    });
    place(template, 10, { position: [10, 0, 2] });

    const frame = {
      gl,
      viewProjection: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
      eye: [0, 0, -100] as [number, number, number],
      rig: { lights: [{ direction: [0, 0, -1], color: [1, 1, 1] }], ambient: [0, 0, 0], sunGain: 1 } as never,
      clipPlane: [0, 0, 1, -4] as const,
      isMirror: true,
      seconds: 0,
      near: 1,
      far: 1000,
      width: 1,
      height: 1,
    };

    pass.update?.(0);
    pass.drawOpaque?.(frame);
    assert.ok(drawn.length > 0, 'drawn in the mirror');
    assert.deepStrictEqual(clips.slice(0, 2), [
      ['heightPlane', [0, 0, 1, -2]],
      ['clipsBelowGround', 1],
    ]);

    drawn.length = 0;
    clips.length = 0;
    assert.ok(pass.drawShadowCasters, 'the pass casts shadows');
    pass.drawShadowCasters({ ...frame, isMirror: false, clipPlane: [0, 0, 0, 1] });
    assert.ok(drawn.length > 0, 'drawn into the shadow map');
    assert.deepStrictEqual(clips[1], ['clipsBelowGround', 0]);
  });

  test('the playground asks for no frame while the view stands still, though orders are under way', () => {
    const create = (isFrozen: boolean) =>
      createPlaygroundPass({
        gl: new Proxy({}, { get: (_, name: string) => (/^[A-Z_0-9]+$/.test(name) ? 1 : () => ({})) }) as WebGL2RenderingContext,
        canvas: { width: 1, height: 1 } as HTMLCanvasElement,
        onChange: () => undefined,
        groundHeight: () => 0,
        isFrozen: () => isFrozen,
      });
    const moving = create(false);
    const frozen = create(true);
    const waiting = place('TestNotYetAnswered', 0);

    giveOrder(waiting, { kind: 'move', x: 50, y: 0 });

    assert.strictEqual(moving.update?.(1), true);
    assert.strictEqual(frozen.update?.(1), false);
  });
});
