import * as assert from 'assert';
import * as path from 'path';
import * as vm from 'vm';
import { buildSync } from 'esbuild';

const createUploadContext = () => {
  const uploads: Float32Array[] = [];
  const known: Record<string, unknown> = {
    createProgram: () => ({}),
    createShader: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    isContextLost: () => false,
    getExtension: () => null,
    createTexture: () => ({}),
    createBuffer: () => ({}),
    createVertexArray: () => ({}),
    createFramebuffer: () => ({}),
    getUniformLocation: () => ({}),
    getUniformBlockIndex: () => 0,
    getParameter: () => 16,
    bufferData: (_target: number, data: unknown) => {
      if (data instanceof Float32Array) {
        uploads.push(data);
      }
    },
  };

  return { gl: new Proxy(known, { get: (target, name: string) => target[name] ?? (() => undefined) }), uploads };
};

const loadPageModule = <T>(file: string, globals: Record<string, unknown> = {}): T => {
  const [bundle] = buildSync({
    entryPoints: [path.join(__dirname, '../../../src/webview/map', file)],
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    write: false,
  }).outputFiles;
  const module = { exports: {} };

  vm.runInNewContext(bundle.text, { module, exports: module.exports, Float32Array, Uint8Array, Uint16Array, Uint32Array, Math, ...globals });
  return module.exports as T;
};

const ROAD_VERTEX_FLOATS = 8;

const getTopZ = (vertices: Float32Array): number => {
  let top = -Infinity;

  for (let at = 2; at < vertices.length; at += ROAD_VERTEX_FLOATS) {
    top = Math.max(top, vertices[at]);
  }
  return top;
};

const point = (index: number, x: number, flags: number) => ({ index, x, y: 50, z: 0, angle: 0, flags, template: 'Lane', properties: [] });
const ROAD = [point(0, 20, 0x2), point(1, 90, 0x4)];
const LANE_STYLES = { kind: 'roadStyles', roads: [{ name: 'Lane', width: 20, widthInTexture: 0.9, texture: undefined }] };
const createFlatGround = () => ({ width: 12, height: 12, border: 0, samples: new Array<number>(144).fill(100), verticalScale: 0.04, boundaries: [] });

suite('Map 3D roads on edited ground', () => {
  test('the road pass builds its roads again over ground raised under them, and not for ground elsewhere', () => {
    const { createRoadPass } = loadPageModule<{
      createRoadPass(host: unknown): {
        setObjects(objects: unknown[]): void;
        receiveStyles(message: unknown): void;
        refreshGround(area: readonly number[]): void;
      };
    }>('roadPass.ts');
    const { gl, uploads } = createUploadContext();
    const ground = createFlatGround();
    const pass = createRoadPass({ gl, source: ground, requestRoads: () => {}, requestAssets: () => {}, getAsset: () => undefined, onChange: () => {}, whiteTexel: {} });

    pass.setObjects(ROAD);
    pass.receiveStyles(LANE_STYLES);
    assert.ok(Math.abs(getTopZ(uploads[uploads.length - 1]) - 4) < 0.5, 'the road lies on the flat ground');

    ground.samples.fill(200);
    const built = uploads.length;

    pass.refreshGround([500, 500, 600, 600]);
    assert.strictEqual(uploads.length, built, 'ground away from the road builds nothing');

    pass.refreshGround([0, 0, 110, 110]);
    assert.ok(uploads.length > built, 'ground under the road builds it again');
    assert.ok(Math.abs(getTopZ(uploads[uploads.length - 1]) - 8) < 0.5, 'the road lies on the raised ground');
  });

  test('the 3D view lifts a road with the ground a terrain edit raised under it', () => {
    const { gl, uploads } = createUploadContext();
    const { createTerrainScene } = loadPageModule<{
      createTerrainScene(container: unknown, heights: unknown, terrain: unknown, time: unknown, onStatus: () => void): {
        setObjects(objects: unknown[], selected: undefined, owners: unknown, hidden: ReadonlySet<number>): void;
        receiveRoadStyles(message: unknown): void;
        refreshTerrain(rect: unknown): void;
      };
    }>('terrainScene.ts', {
      document: {
        createElement: (tag: string) => ({
          tagName: tag,
          style: {},
          dataset: {},
          classList: { add() {}, remove() {}, toggle() {} },
          append() {},
          remove() {},
          setAttribute() {},
          addEventListener() {},
          removeEventListener() {},
          getContext: () => gl,
          width: 300,
          height: 150,
        }),
      },
      window: {},
      performance: { now: () => 0 },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
      ResizeObserver: class {
        public observe() {}
        public disconnect() {}
      },
    });
    const ground = createFlatGround();
    const stage = { children: [] as unknown[], append: (...items: unknown[]) => stage.children.push(...items), clientWidth: 300, clientHeight: 150 };
    const scene = createTerrainScene(stage, ground, undefined, undefined, () => {});

    scene.setObjects(ROAD, undefined, {}, new Set());
    scene.receiveRoadStyles(LANE_STYLES);
    const roadUploads = () => uploads.filter((vertices) => vertices.length % ROAD_VERTEX_FLOATS === 0 && vertices.length <= 64 * ROAD_VERTEX_FLOATS);
    const before = roadUploads().length;

    assert.ok(before > 0, 'the road was built');
    assert.ok(Math.abs(getTopZ(roadUploads()[before - 1]) - 4) < 0.5);

    ground.samples.fill(200);
    scene.refreshTerrain({ x: 0, y: 0, width: 12, height: 12 });

    assert.ok(roadUploads().length > before, 'the road was built again');
    assert.ok(Math.abs(getTopZ(roadUploads()[roadUploads().length - 1]) - 8) < 0.5, 'the road lies on the raised ground');
  });
});
