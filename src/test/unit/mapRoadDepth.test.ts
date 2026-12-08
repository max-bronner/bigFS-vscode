import * as assert from 'assert';
import * as path from 'path';
import * as vm from 'vm';
import { buildSync } from 'esbuild';

interface RoadModule {
  createRoadPass(host: unknown): {
    setObjects(objects: unknown[]): void;
    setShown(isShown: boolean): void;
    receiveStyles(message: unknown): void;
    drawOpaque(frame: unknown): void;
  };
}

const loadRoads = (): RoadModule => {
  const [bundle] = buildSync({
    entryPoints: [path.join(__dirname, '../../../src/webview/map/roadPass.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    write: false,
  }).outputFiles;
  const module = { exports: {} };

  vm.runInNewContext(bundle.text, { module, exports: module.exports, Float32Array, Uint16Array, Uint32Array, Math });
  return module.exports as RoadModule;
};

const POLYGON_OFFSET_FILL = 0x8037;

const createRecordingContext = () => {
  const state = { offsetOn: false, offset: [0, 0] };
  const draws: { offsetOn: boolean; offset: number[] }[] = [];
  const known: Record<string, unknown> = {
    POLYGON_OFFSET_FILL,
    createProgram: () => ({}),
    createShader: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    isContextLost: () => false,
    createVertexArray: () => ({}),
    createBuffer: () => ({}),
    getUniformLocation: () => ({}),
    getUniformBlockIndex: () => 0,
    enable: (cap: number) => {
      if (cap === POLYGON_OFFSET_FILL) {
        state.offsetOn = true;
      }
    },
    disable: (cap: number) => {
      if (cap === POLYGON_OFFSET_FILL) {
        state.offsetOn = false;
      }
    },
    polygonOffset: (factor: number, units: number) => {
      state.offset = [factor, units];
    },
    drawElements: () => draws.push({ offsetOn: state.offsetOn, offset: [...state.offset] }),
  };

  return { gl: new Proxy(known, { get: (target, name: string) => target[name] ?? (() => undefined) }), state, draws };
};

const FLAT = { width: 12, height: 12, border: 0, samples: new Array<number>(144).fill(100), verticalScale: 0.04 };
const point = (index: number, x: number, flags: number) => ({ index, x, y: 50, z: 0, angle: 0, flags, template: 'Lane', properties: [] });
const WIDE_VIEW = Float32Array.from([0.001, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 1]);

suite('Map 3D roads', () => {
  test('roads are drawn pulled towards the eye by a polygon offset, which is off again after them', () => {
    const { createRoadPass } = loadRoads();
    const { gl, state, draws } = createRecordingContext();
    const pass = createRoadPass({
      gl,
      source: FLAT,
      requestRoads: () => {},
      requestAssets: () => {},
      getAsset: () => undefined,
      onChange: () => {},
      whiteTexel: {},
    });

    pass.setObjects([point(0, 20, 0x2), point(1, 90, 0x4)]);
    pass.receiveStyles({ kind: 'roadStyles', roads: [{ name: 'Lane', width: 20, widthInTexture: 0.9, texture: undefined }] });
    pass.drawOpaque({ gl, viewProjection: WIDE_VIEW, isMirror: false });

    assert.ok(draws.length > 0, 'the road was drawn');
    for (const draw of draws) {
      assert.strictEqual(draw.offsetOn, true);
      assert.ok(draw.offset[0] < 0 && draw.offset[1] < 0, `offset ${draw.offset} pulls towards the eye`);
    }
    assert.strictEqual(state.offsetOn, false, 'what draws next is not offset');

    const drawn = draws.length;

    pass.setShown(false);
    pass.drawOpaque({ gl, viewProjection: WIDE_VIEW, isMirror: false });
    assert.strictEqual(draws.length, drawn);
  });
});
