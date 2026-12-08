import type { TerrainRig, Vec3 } from '../../game/terrain/terrainLighting';

export const FRAME_BINDING = 0;

const FRAME_FLOATS = 16 + 4 * 10 + 16 * 3 + 4 * 2;

export const SHADOW_UNIT = 7;

export interface FrameShadow {
  cascades: Float32Array[];
  biases: number[];
  lightness: number;
  terrainLightness: number;
  blend: number;
}

export type AmbientMotion = 'still' | 'surface' | 'casters';

export interface SceneFrame {
  gl: WebGL2RenderingContext;
  viewProjection: Float32Array;
  eye: Vec3;
  rig: TerrainRig;
  clipPlane: readonly [number, number, number, number];
  isMirror: boolean;
  seconds: number;
  near: number;
  far: number;
  width: number;
  height: number;
  shadow?: FrameShadow;
}

export interface TerrainScenePass {
  update?(seconds: number): boolean;
  getAmbientMotion?(): AmbientMotion;
  drawOpaque?(frame: SceneFrame): void;
  drawTransparent?(frame: SceneFrame): void;
  drawShadowCasters?(frame: SceneFrame): void;
  dispose?(gl: WebGL2RenderingContext): void;
}

export const bindFrameBlock = (gl: WebGL2RenderingContext, program: WebGLProgram): void => {
  const index = gl.getUniformBlockIndex(program, 'Frame');

  if (index !== gl.INVALID_INDEX) {
    gl.uniformBlockBinding(program, index, FRAME_BINDING);
  }
};

export const createFrameBuffer = (gl: WebGL2RenderingContext): WebGLBuffer => {
  const buffer = gl.createBuffer()!;

  gl.bindBuffer(gl.UNIFORM_BUFFER, buffer);
  gl.bufferData(gl.UNIFORM_BUFFER, FRAME_FLOATS * 4, gl.DYNAMIC_DRAW);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, FRAME_BINDING, buffer);
  return buffer;
};

export const writeFrameBlock = (gl: WebGL2RenderingContext, buffer: WebGLBuffer, frame: SceneFrame): void => {
  const data = new Float32Array(FRAME_FLOATS);
  const { rig } = frame;

  data.set(frame.viewProjection, 0);
  data.set([...frame.eye, frame.seconds], 16);
  rig.lights.forEach((light, index) => {
    data.set([...light.direction, 0], 20 + index * 4);
    data.set([...light.color, 0], 32 + index * 4);
  });
  data.set([...rig.ambient, rig.sunGain], 44);
  data.set(frame.clipPlane, 48);
  data.set([frame.near, frame.far, frame.width, frame.height], 52);

  const { shadow } = frame;

  if (shadow?.cascades.length) {
    shadow.cascades.slice(0, 3).forEach((matrix, index) => data.set(matrix, 56 + index * 16));
    data.set([1, shadow.lightness, Math.min(shadow.cascades.length, 3), shadow.terrainLightness], 104);
    data.set([shadow.biases[0] ?? 0, shadow.biases[1] ?? 0, shadow.biases[2] ?? 0, shadow.blend], 108);
  }
  gl.bindBuffer(gl.UNIFORM_BUFFER, buffer);
  gl.bufferSubData(gl.UNIFORM_BUFFER, 0, data);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, FRAME_BINDING, buffer);
};
