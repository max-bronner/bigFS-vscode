import * as assert from 'assert';
import * as path from 'path';
import * as vm from 'vm';
import { buildSync } from 'esbuild';

interface SceneModule {
  createTerrainScene(container: unknown, heights: unknown, terrain: unknown, time: unknown, onStatus: (text: string) => void): unknown;
}

class FakeElement {
  public children: FakeElement[] = [];
  public parent: FakeElement | undefined;
  public style: Record<string, string> = {};
  public dataset: Record<string, string> = {};
  public hidden = false;
  public className = '';
  public textContent = '';
  public title = '';
  public value = '';
  public classList = { add() {}, remove() {}, toggle() {} };

  public constructor(public readonly tagName: string) {}

  public append(...items: (FakeElement | string)[]) {
    for (const item of items) {
      if (typeof item !== 'string') {
        item.parent = this;
        this.children.push(item);
      }
    }
  }

  public remove() {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = undefined;
    }
  }

  public setAttribute() {}
  public addEventListener() {}
  public removeEventListener() {}
}

const createContext = (failing: string) => {
  const lost = { count: 0 };
  const known: Record<string, unknown> = {
    createProgram: () => ({}),
    createShader: () => ({ source: '' }),
    shaderSource: (shader: { source: string }, source: string) => {
      shader.source = source;
    },
    getShaderParameter: (shader: { source: string }) => !shader.source.includes(failing),
    getShaderInfoLog: () => `${failing} did not compile`,
    getProgramParameter: () => true,
    isContextLost: () => false,
    getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => lost.count++ } : null),
    createTexture: () => ({}),
    createBuffer: () => ({}),
    createVertexArray: () => ({}),
    createFramebuffer: () => ({}),
    getUniformLocation: () => ({}),
    getUniformBlockIndex: () => 0,
    getParameter: () => 16,
  };

  return { gl: new Proxy(known, { get: (target, name: string) => target[name] ?? (() => undefined) }), lost };
};

const loadScene = (gl: unknown): SceneModule => {
  const [bundle] = buildSync({
    entryPoints: [path.join(__dirname, '../../../src/webview/map/terrainScene.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    write: false,
  }).outputFiles;
  const module = { exports: {} };

  class FakeCanvas extends FakeElement {
    public width = 300;
    public height = 150;

    public getContext() {
      return gl;
    }
  }
  vm.runInNewContext(bundle.text, {
    module,
    exports: module.exports,
    Float32Array,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Math,
    HTMLCanvasElement: FakeCanvas,
    document: { createElement: (tag: string) => (tag === 'canvas' ? new FakeCanvas(tag) : new FakeElement(tag)) },
    window: {},
  });
  return module.exports as SceneModule;
};

const HEIGHTS = { width: 3, height: 3, border: 0, samples: new Array(9).fill(0), boundaries: [] };

suite('Map 3D view failing to start', () => {
  for (const [failing, what] of [
    ['uMacroStrength', "the terrain's shader"],
    ['uObjectLightDirections', "the placed objects' shader"],
    ['uShadowLightness, 1.0, getShadowVisibility(vWorld));\n  vec3 lit = max(lightsum + uAmbient', "the roads' shader"],
  ] as const) {
    test(`when ${what} does not compile, the canvas and its controls are removed and the context given back`, () => {
      const { gl, lost } = createContext(failing);
      const { createTerrainScene } = loadScene(gl);
      const stage = new FakeElement('div');
      const map = new FakeElement('canvas');

      stage.append(map);
      assert.throws(() => createTerrainScene(stage, HEIGHTS, undefined, undefined, () => {}), /did not compile/);
      assert.deepStrictEqual(stage.children, [map], 'only what was there before stays');
      assert.strictEqual(lost.count, 1);
    });
  }
});
