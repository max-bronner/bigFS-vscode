import type { W3dBlend } from '../../formats/w3d/w3dMaterialTypes';
import { applyBlend } from '../shared/applyBlend';

export interface DrawStateCache {
  depthFunc(func: number): void;
  cullBackFaces(isOn: boolean): void;
  bindTexture(unit: number, texture: WebGLTexture | null): void;
  blend(blend: W3dBlend, writesDepth: boolean): void;
}

export const createDrawStateCache = (gl: WebGL2RenderingContext): DrawStateCache => {
  let depthFunc: number | undefined;
  let isCulling: boolean | undefined;
  let isWindingSet = false;
  let activeUnit: number | undefined;
  const bound = new Map<number, WebGLTexture | null>();
  let blend: W3dBlend | undefined;
  let writesDepth: boolean | undefined;

  return {
    depthFunc(func) {
      if (func !== depthFunc) {
        depthFunc = func;
        gl.depthFunc(func);
      }
    },
    cullBackFaces(isOn) {
      if (isOn === isCulling) {
        return;
      }
      isCulling = isOn;
      if (!isOn) {
        gl.disable(gl.CULL_FACE);
        return;
      }
      gl.enable(gl.CULL_FACE);
      if (!isWindingSet) {
        isWindingSet = true;
        gl.frontFace(gl.CCW);
        gl.cullFace(gl.BACK);
      }
    },
    bindTexture(unit, texture) {
      if (bound.has(unit) && bound.get(unit) === texture) {
        return;
      }
      if (unit !== activeUnit) {
        activeUnit = unit;
        gl.activeTexture(gl.TEXTURE0 + unit);
      }
      bound.set(unit, texture);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    },
    blend(nextBlend, nextWritesDepth) {
      if (nextBlend !== blend || nextWritesDepth !== writesDepth) {
        blend = nextBlend;
        writesDepth = nextWritesDepth;
        applyBlend(gl as unknown as WebGLRenderingContext, nextBlend, nextWritesDepth);
      }
    },
  };
};
