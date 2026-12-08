import * as assert from 'assert';
import { createDrawStateCache } from '../../webview/map/drawStateCache';
import { createUniformCache } from '../../webview/map/uniformCache';

const createRecordingGl = () => {
  const calls: string[] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      calls.push(`${name}(${args.map((arg) => (ArrayBuffer.isView(arg) ? `[${Array.from(arg as Float32Array).join(',')}]` : String(arg))).join(',')})`);
  const gl = new Proxy(
    { TEXTURE0: 0x84c0, CULL_FACE: 'CULL', CCW: 'CCW', BACK: 'BACK', BLEND: 'BLEND', TEXTURE_2D: '2D', ONE: 1, ZERO: 0 } as Record<string, unknown>,
    { get: (target, name: string) => (name in target ? target[name] : record(name)) },
  );

  return { gl: gl as unknown as WebGL2RenderingContext, calls };
};

suite('map draw caches', () => {
  test('a uniform reaches GL only when the program does not hold its value', () => {
    const { gl, calls } = createRecordingGl();
    const set = createUniformCache(gl);
    const at = {} as WebGLUniformLocation;
    const other = {} as WebGLUniformLocation;

    set.setInt(at, 1);
    set.setInt(at, 1);
    set.setInt(other, 1);
    set.setVec(at, [0.1, 0.2, 0.3]);
    set.setVec(at, new Float32Array([0.1, 0.2, 0.3]));
    set.setVec(at, [0.1, 0.2, 0.4]);
    set.setFloat(other, 0.5);
    set.setFloat(other, 0.5);
    set.setVec(null, [1, 2]);

    assert.deepStrictEqual(calls, [
      'uniform1i([object Object],1)',
      'uniform1i([object Object],1)',
      `uniform3fv([object Object],[${Array.from(new Float32Array([0.1, 0.2, 0.3])).join(',')}])`,
      `uniform3fv([object Object],[${Array.from(new Float32Array([0.1, 0.2, 0.4])).join(',')}])`,
      'uniform1f([object Object],0.5)',
    ]);
  });

  test('state set already is not set again, a texture by its unit', () => {
    const { gl, calls } = createRecordingGl();
    const state = createDrawStateCache(gl);
    const grass = {} as WebGLTexture;
    const rock = {} as WebGLTexture;

    state.depthFunc(515);
    state.depthFunc(515);
    state.cullBackFaces(true);
    state.cullBackFaces(true);
    state.cullBackFaces(false);
    state.cullBackFaces(true);
    state.bindTexture(0, grass);
    state.bindTexture(1, grass);
    state.bindTexture(0, grass);
    state.bindTexture(1, rock);
    state.blend('opaque', true);
    state.blend('opaque', true);
    state.blend('opaque', false);

    assert.deepStrictEqual(calls, [
      'depthFunc(515)',
      'enable(CULL)',
      'frontFace(CCW)',
      'cullFace(BACK)',
      'disable(CULL)',
      'enable(CULL)',
      `activeTexture(${0x84c0})`,
      'bindTexture(2D,[object Object])',
      `activeTexture(${0x84c1})`,
      'bindTexture(2D,[object Object])',
      'bindTexture(2D,[object Object])',
      'depthMask(true)',
      'disable(BLEND)',
      'depthMask(false)',
      'disable(BLEND)',
    ]);
  });
});
