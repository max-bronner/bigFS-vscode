import * as assert from 'assert';
import * as path from 'path';
import * as vm from 'vm';
import { buildSync } from 'esbuild';

interface MarkerModule {
  createMarkerLayer(gl: unknown): {
    readonly groups: readonly { lines: unknown; points: unknown }[];
    update(key: string, build: () => unknown[]): boolean;
    invalidate(): void;
    dispose(): void;
  };
}

const loadMarkers = (): MarkerModule => {
  const [bundle] = buildSync({
    entryPoints: [path.join(__dirname, '../../../src/webview/map/markerLayer.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    write: false,
  }).outputFiles;
  const module = { exports: {} };

  vm.runInNewContext(bundle.text, { module, exports: module.exports, Float32Array });
  return module.exports as MarkerModule;
};

const createCountingContext = () => {
  const alive = { vaos: new Set<object>(), buffers: new Set<object>() };
  const created = { vaos: 0, buffers: 0 };
  const known: Record<string, unknown> = {
    createVertexArray: () => {
      const vao = {};

      created.vaos++;
      alive.vaos.add(vao);
      return vao;
    },
    createBuffer: () => {
      const buffer = {};

      created.buffers++;
      alive.buffers.add(buffer);
      return buffer;
    },
    deleteVertexArray: (vao: object) => alive.vaos.delete(vao),
    deleteBuffer: (buffer: object) => alive.buffers.delete(buffer),
    isContextLost: () => false,
  };
  const gl = new Proxy(known, { get: (target, name: string) => target[name] ?? (() => undefined) });

  return { gl, alive, created };
};

const SPECS = [
  { layer: 'objects', color: [1, 0, 0, 1], pointSize: 5, lines: [0, 0, 0, 0, 0, 30], points: [0, 0, 30] },
  { layer: 'waypoints', color: [0, 0, 1, 1], pointSize: 5, lines: [1, 1, 0, 1, 1, 30], points: [1, 1, 30] },
  { layer: 'selected', color: [1, 1, 1, 1], pointSize: 9, lines: [], points: [0, 0, 30] },
];

suite('Map 3D markers', () => {
  const { createMarkerLayer } = loadMarkers();

  test('building the markers again frees the vertex arrays and buffers of the last build', () => {
    const { gl, alive } = createCountingContext();
    const layer = createMarkerLayer(gl);

    layer.update('first', () => SPECS);
    assert.strictEqual(alive.vaos.size, 5, 'a batch for each non-empty list');
    assert.strictEqual(alive.buffers.size, 5);
    for (let build = 0; build < 20; build++) {
      layer.update(`build ${build}`, () => SPECS);
    }
    assert.strictEqual(alive.vaos.size, 5);
    assert.strictEqual(alive.buffers.size, 5, 'no buffer outlives its build');
    layer.dispose();
    assert.strictEqual(alive.vaos.size, 0);
    assert.strictEqual(alive.buffers.size, 0);
  });

  test('the markers are built only when their key changes or they are invalidated', () => {
    const { gl, created } = createCountingContext();
    const layer = createMarkerLayer(gl);
    let builds = 0;
    const build = () => {
      builds++;
      return SPECS;
    };

    assert.strictEqual(layer.update('models 0101', build), true);
    assert.strictEqual(layer.update('models 0101', build), false);
    assert.strictEqual(layer.update('models 0101', build), false);
    assert.strictEqual(builds, 1);
    assert.strictEqual(created.buffers, 5);
    assert.strictEqual(layer.update('models 0111', build), true);
    layer.invalidate();
    assert.strictEqual(layer.update('models 0111', build), true);
    assert.strictEqual(builds, 3);
  });
});
