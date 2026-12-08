import * as assert from 'assert';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import { readParticleDef } from '../../formats/particles/particleIni';
import type { ParticleDef } from '../../formats/particles/particleDef';
import { ParticleWorld } from '../../formats/particles/particleSimulation';
import { createParticleRenderer } from '../../webview/shared/createParticleRenderer';
import { createRendererPool } from '../../webview/map/rendererPool';

const createRecordingGl = () => {
  const calls: { name: string; args: unknown[] }[] = [];
  let made = 0;
  const gl = new Proxy(
    {},
    {
      get: (_, name: string) => {
        if (/^[A-Z_0-9]+$/.test(name)) {
          return name.length;
        }
        return (...args: unknown[]) => {
          calls.push({ name, args });
          if (name === 'getShaderParameter' || name === 'getProgramParameter') {
            return true;
          }
          if (name === 'getAttribLocation') {
            return 0;
          }
          return name.startsWith('create') || name === 'getUniformLocation' ? { token: ++made, kind: name } : undefined;
        };
      },
    },
  );

  return { gl: gl as unknown as WebGLRenderingContext, calls, count: (name: string) => calls.filter((call) => call.name === name).length };
};

const SYSTEMS = `
FXParticleSystem TestPuff
  System
    ParticleName = test_puff.tga
    Shader = ALPHA
    Lifetime = 30 30
    BurstCount = 4 4
    BurstDelay = 1 1
    Size = 3 3
  End
End
FXParticleSystem TestHaze
  System
    ParticleName = SMUDGE.tga
    Shader = ALPHA
    Lifetime = 30 30
    BurstCount = 4 4
    BurstDelay = 1 1
    Size = 3 3
  End
End
`;

const DEFS = findParticleDefinitions(SYSTEMS).map(readParticleDef);
const findSystem = (name: string): ParticleDef | undefined => DEFS.find((def) => def.name.toLowerCase() === name.toLowerCase());

const runSystem = (name: string) => {
  const world = new ParticleWorld({ findSystem, findFxList: () => undefined }, 1);

  world.spawn(name, [0, 0, 0]);
  for (let step = 0; step < 4; step++) {
    world.step();
  }
  return world.systems;
};

const CANVAS = { width: 100, height: 100 } as HTMLCanvasElement;
const VIEW = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -10, 10]);
const BASIS = { eye: [0, 0, 10] as [number, number, number], forward: [0, 0, -1] as [number, number, number], right: [1, 0, 0] as [number, number, number], up: [0, 1, 0] as [number, number, number] };

suite('Particle renderer lifecycle', () => {
  test('dispose frees the program, both buffers and both stand-in dots, and nothing draws after', () => {
    const { gl, calls, count } = createRecordingGl();
    const renderer = createParticleRenderer(gl, CANVAS, findSystem)!;
    const made = (kind: string) => calls.filter((call) => call.name === kind).length;

    assert.ok(renderer);
    assert.strictEqual(made('createTexture'), 2);
    renderer.dispose();
    renderer.dispose();

    assert.strictEqual(count('deleteTexture'), 2);
    assert.strictEqual(count('deleteBuffer'), 2);
    assert.strictEqual(count('deleteProgram'), 1);

    renderer.draw(runSystem('TestPuff'), VIEW, BASIS, 1);
    assert.strictEqual(count('drawElements'), 0);
  });
});

const loadPlayground = () => {
  const global = globalThis as { acquireVsCodeApi?: () => unknown };

  global.acquireVsCodeApi ??= () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  return {
    /* eslint-disable @typescript-eslint/no-require-imports */
    ...(require('../../webview/map/playgroundPass') as typeof import('../../webview/map/playgroundPass')),
    ...(require('../../webview/map/playgroundStore') as typeof import('../../webview/map/playgroundStore')),
    /* eslint-enable @typescript-eslint/no-require-imports */
  };
};

suite('Playground pass lifecycle', () => {
  test('an ability left playing when the 3D view closed does not play on in the next one', () => {
    const { createPlaygroundPass, playground } = loadPlayground();
    const { gl } = createRecordingGl();

    playground.instances = [
      {
        id: 1,
        template: 'TestKnight',
        position: [0, 0, 0],
        angle: 0,
        houseColour: null,
        conditions: [],
        playing: {
          ability: { id: 'test', title: 'Test', trigger: '', effects: [] } as never,
          picked: [],
          plan: { phases: [], effects: [], end: 5, settled: 5 } as never,
          start: 100,
          started: new Set(),
        },
      },
    ];

    const pass = createPlaygroundPass({ gl: gl as unknown as WebGL2RenderingContext, canvas: CANVAS, onChange: () => undefined, groundHeight: () => 0 });

    try {
      assert.strictEqual(pass.update?.(0), false);
      assert.strictEqual(playground.instances[0].playing, undefined);
    } finally {
      playground.instances = [];
    }
  });

  test('an effect playing asks for the next frame unless the view stands still', () => {
    const { createPlaygroundPass, playground } = loadPlayground();
    const create = (isFrozen: boolean) =>
      createPlaygroundPass({
        gl: createRecordingGl().gl as unknown as WebGL2RenderingContext,
        canvas: CANVAS,
        onChange: () => undefined,
        groundHeight: () => 0,
        isFrozen: () => isFrozen,
      });

    playground.library.systems.set('testpuff', findSystem('TestPuff')!);
    try {
      const moving = create(false);
      const frozen = create(true);

      moving.fireEffect('TestPuff', false, [0, 0, 0]);
      frozen.fireEffect('TestPuff', false, [0, 0, 0]);

      assert.strictEqual(moving.update?.(0), true);
      assert.strictEqual(frozen.update?.(0), false);
    } finally {
      playground.library.systems.clear();
    }
  });

  test('the page forgets the effects and the generation moves on as the editor says the files changed', () => {
    const { playground, receivePlayground } = loadPlayground();
    const before = playground.generation;

    receivePlayground({ kind: 'playgroundEffects', systems: { TestPuff: findSystem('TestPuff')! }, fxLists: {}, textures: { 'test_puff.tga': null } });
    receivePlayground({ kind: 'forgetPlayground' });

    assert.strictEqual(playground.library.systems.size, 0);
    assert.deepStrictEqual(playground.textures, {});
    assert.strictEqual(playground.generation, before + 1);
  });

  test('two shots under one look start its clips again at each shot, and they play on between shots', () => {
    const { getPartStarts } = loadPlayground();
    const parts = [
      { id: 'body', animation: 'TESTARCHER_ATTACK' },
      { id: 'bow', animation: undefined },
    ];
    const firstShot = { composition: { parts }, since: getPartStarts(parts, undefined, 1, 10), shots: 1 };
    const later = getPartStarts(parts, firstShot, 1, 10.5);
    const secondShot = getPartStarts(parts, firstShot, 2, 12);

    assert.deepStrictEqual([...later], [['body', 10], ['bow', 10]]);
    assert.deepStrictEqual([...secondShot], [['body', 12], ['bow', 12]]);
  });

  test('dispose frees the particle renderer and the shapes the pass draws itself', () => {
    const { createPlaygroundPass } = loadPlayground();
    const { gl, count } = createRecordingGl();
    const pass = createPlaygroundPass({ gl: gl as unknown as WebGL2RenderingContext, canvas: CANVAS, onChange: () => undefined, groundHeight: () => 0 });

    pass.dispose?.(gl as unknown as WebGL2RenderingContext);

    assert.strictEqual(count('deleteProgram'), 2);
    assert.strictEqual(count('deleteTexture'), 2);
    assert.strictEqual(count('deleteVertexArray'), 1);
  });
});

suite('Playground model renderers', () => {
  const createPool = () => {
    const freed: string[] = [];
    const pool = createRendererPool<{ dispose(): void; scene: string }, string, number>((scene) => ({
      scene,
      dispose: () => freed.push(scene),
    }));

    return { pool, freed };
  };

  test('a renderer two objects draw with is freed once neither does', () => {
    const { pool, freed } = createPool();

    assert.strictEqual(pool.take(1, 'knight', 'knight scene'), pool.take(2, 'knight', 'knight scene'));
    pool.release(1);
    pool.sweep();
    assert.deepStrictEqual(freed, []);

    pool.release(2);
    pool.sweep();
    assert.deepStrictEqual(freed, ['knight scene']);
    assert.strictEqual(pool.size, 0);
  });

  test('a look that changes frees the models only its last look drew with', () => {
    const { pool, freed } = createPool();

    pool.take(1, 'body', 'body scene');
    pool.take(1, 'banner', 'banner scene');
    pool.release(1);
    pool.take(1, 'body', 'body scene');
    pool.sweep();

    assert.deepStrictEqual(freed, ['banner scene']);
    assert.strictEqual(pool.size, 1);
  });

  test('a model read again replaces its renderer', () => {
    const { pool, freed } = createPool();

    pool.take(1, 'body', 'first read');
    pool.take(1, 'body', 'second read');

    assert.deepStrictEqual(freed, ['first read']);
  });
});
