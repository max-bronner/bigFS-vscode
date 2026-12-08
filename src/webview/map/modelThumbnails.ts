import type { StaticModel } from '../../formats/w3d/bakeStaticModel';
import { createSceneReceiver } from '../../formats/w3d/w3dSceneTransfer';
import type { ObjectModelMessage } from './protocol';

export interface ModelThumbnailsHost {
  request(templates: string[]): void;
  onReady(template: string): void;
}

export interface ModelThumbnails {
  receive(message: ObjectModelMessage | { kind: 'forgetObjectTextures' }): void;
  get(template: string): string | null | undefined;
  request(template: string): void;
}

export const THUMBNAIL_PIXELS = 128;
const MAX_BATCH = 8;

const VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec2 aUv;
uniform mat4 uMatrix;
varying vec3 vNormal;
varying vec2 vUv;
void main() {
  vNormal = aNormal;
  vUv = aUv;
  gl_Position = uMatrix * vec4(aPosition, 1.0);
}`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D uTexture;
uniform bool uTextured;
uniform bool uAlphaTest;
uniform vec3 uColour;
varying vec3 vNormal;
varying vec2 vUv;
void main() {
  vec4 colour = uTextured ? texture2D(uTexture, vUv) : vec4(uColour, 1.0);
  if (uAlphaTest && colour.a < 0.5) discard;
  float light = 0.5 + 0.6 * max(dot(normalize(vNormal), normalize(vec3(0.5, -0.4, 0.8))), 0.0);
  gl_FragColor = vec4(colour.rgb * light, 1.0);
}`;

const multiply = (a: readonly number[], b: readonly number[]): number[] => {
  const out = new Array<number>(16).fill(0);

  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) {
        out[column * 4 + row] += a[k * 4 + row] * b[column * 4 + k];
      }
    }
  }
  return out;
};

export const getThumbnailMatrix = (bounds: StaticModel['bounds']): number[] => {
  const centre = bounds.min.map((value, axis) => (value + bounds.max[axis]) / 2);
  const radius = Math.max(Math.hypot(...bounds.max.map((value, axis) => value - bounds.min[axis])) / 2, 0.01);
  const look = [-1, 1, -0.8];
  const length = Math.hypot(...look);
  const forward = look.map((value) => value / length);
  const right = [forward[1], -forward[0], 0].map((value, _, all) => value / Math.hypot(...all));
  const up = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
  const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const view = [right[0], up[0], -forward[0], 0, right[1], up[1], -forward[1], 0, right[2], up[2], -forward[2], 0, -dot(right, centre), -dot(up, centre), dot(forward, centre), 1];
  const scale = 1 / (radius * 1.05);
  const projection = [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, -scale, 0, 0, 0, 0, 1];

  return multiply(projection, view);
};

export const createModelThumbnails = (host: ModelThumbnailsHost): ModelThumbnails => {
  const receiver = createSceneReceiver();
  const drawn = new Map<string, string | null>();
  const pending = new Set<string>();
  const queued: string[] = [];
  let isFlushQueued = false;
  let context: { gl: WebGLRenderingContext; program: WebGLProgram; canvas: HTMLCanvasElement } | undefined | null;

  const getContext = () => {
    if (context !== undefined) {
      return context;
    }

    const canvas = document.createElement('canvas');

    canvas.width = canvas.height = THUMBNAIL_PIXELS;

    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, alpha: true, antialias: true });

    if (!gl) {
      context = null;
      return context;
    }
    gl.getExtension('OES_element_index_uint');

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;

      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const program = gl.createProgram()!;

    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    context = gl.getProgramParameter(program, gl.LINK_STATUS) ? { gl, program, canvas } : null;
    return context;
  };

  const draw = (model: StaticModel): string | null => {
    const found = getContext();

    if (!found) {
      return null;
    }

    const { gl, program, canvas } = found;
    const buffers: WebGLBuffer[] = [];
    const textures = new Map<number, WebGLTexture>();
    const bind = (name: string, data: Float32Array, size: number) => {
      const location = gl.getAttribLocation(program, name);
      const buffer = gl.createBuffer()!;

      buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    };
    const getTexture = (index: number): WebGLTexture | undefined => {
      const image = model.textures[index];

      if (!image || image.pixels.length < image.width * image.height * 4) {
        return undefined;
      }
      if (!textures.has(index)) {
        const texture = gl.createTexture()!;
        const isPowerOfTwo = (image.width & (image.width - 1)) === 0 && (image.height & (image.height - 1)) === 0;

        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.pixels.subarray(0, image.width * image.height * 4));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, isPowerOfTwo ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, isPowerOfTwo ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        textures.set(index, texture);
      }
      return textures.get(index);
    };

    gl.viewport(0, 0, THUMBNAIL_PIXELS, THUMBNAIL_PIXELS);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(program);
    gl.uniformMatrix4fv(gl.getUniformLocation(program, 'uMatrix'), false, getThumbnailMatrix(model.bounds));
    gl.uniform1i(gl.getUniformLocation(program, 'uTexture'), 0);

    for (const mesh of model.meshes) {
      const count = mesh.positions.length / 3;

      bind('aPosition', mesh.positions, 3);
      bind('aNormal', mesh.normals && mesh.normals.length === count * 3 ? mesh.normals : new Float32Array(count * 3).fill(0.577), 3);
      for (const part of mesh.draws) {
        if (part.surface.blend !== 'opaque' && !part.surface.alphaTest) {
          continue;
        }

        const texture = part.texture === undefined ? undefined : getTexture(part.texture);

        bind('aUv', part.uvs && part.uvs.length === count * 2 ? part.uvs : new Float32Array(count * 2), 2);
        gl.bindTexture(gl.TEXTURE_2D, texture ?? null);
        gl.uniform1i(gl.getUniformLocation(program, 'uTextured'), texture ? 1 : 0);
        gl.uniform1i(gl.getUniformLocation(program, 'uAlphaTest'), part.surface.alphaTest ? 1 : 0);
        gl.uniform3f(gl.getUniformLocation(program, 'uColour'), ...part.surface.diffuse);

        const indices = gl.createBuffer()!;

        buffers.push(indices);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.indices, gl.STATIC_DRAW);
        gl.drawElements(gl.TRIANGLES, part.indices.length, gl.UNSIGNED_INT, 0);
      }
    }

    const url = canvas.toDataURL();

    buffers.forEach((buffer) => gl.deleteBuffer(buffer));
    textures.forEach((texture) => gl.deleteTexture(texture));
    return url;
  };

  const flush = () => {
    isFlushQueued = false;
    while (queued.length) {
      host.request(queued.splice(0, MAX_BATCH));
    }
  };

  return {
    receive(message) {
      if (message.kind === 'forgetObjectTextures') {
        receiver.reset();
        return;
      }

      const key = message.template.toLowerCase();
      const model = message.model ? receiver.receive(message.model) : undefined;

      if (!pending.delete(key)) {
        return;
      }
      try {
        drawn.set(key, model && model.meshes.length ? draw(model) : null);
      } catch {
        drawn.set(key, null);
      }
      host.onReady(message.template);
    },
    get: (template) => drawn.get(template.toLowerCase()),
    request(template) {
      const key = template.toLowerCase();

      if (drawn.has(key) || pending.has(key)) {
        return;
      }
      pending.add(key);
      queued.push(template);
      if (!isFlushQueued) {
        isFlushQueued = true;
        queueMicrotask(flush);
      }
    },
  };
};
