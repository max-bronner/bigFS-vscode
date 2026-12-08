import { STRIP_VERTEX_FLOATS, buildStripMesh } from '../../game/terrain/drapedLines';
import type { StripLine } from '../../game/terrain/drapedLines';
import type { Vec3 } from '../../game/terrain/terrainLighting';
import { FRAME_BLOCK, createProgram } from './terrainShaders';
import { bindFrameBlock } from './terrainFrame';
import type { SceneFrame, TerrainScenePass } from './terrainFrame';

const PULL_UNITS = 1.0;

const HALO_WIDTH_ADD = 2;

export const BEHIND_ALPHA = 0.25;

export interface OverlayShape {
  points: readonly Vec3[];
  colour: readonly [number, number, number, number];
}

export interface OverlayLine extends StripLine {
  halo?: { widthAdd: number; colour: readonly [number, number, number, number] };
}

export interface OverlayPicture {
  lines: OverlayLine[];
  shapes: OverlayShape[];
  halo: readonly [number, number, number, number];
}

export interface OverlayPass extends TerrainScenePass {
  setPicture(key: string, build: () => OverlayPicture): boolean;
  drawTransparent(frame: SceneFrame): void;
  dispose(gl: WebGL2RenderingContext): void;
}

const STRIP_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPrevious;
layout(location = 1) in vec3 aPosition;
layout(location = 2) in vec3 aNext;
layout(location = 3) in vec2 aSideWidth;
layout(location = 4) in vec4 aColor;
${FRAME_BLOCK}
uniform float uWidthAdd;
out vec4 vColor;
vec2 toScreen(vec4 clip) {
  return clip.xy / clip.w * uSceneSize * 0.5;
}
vec4 project(vec3 point) {
  return uViewProjection * vec4(point + normalize(uEye - point) * ${PULL_UNITS.toFixed(1)}, 1.0);
}
void main() {
  vColor = aColor;
  vec4 here = project(aPosition);
  vec4 before = project(aPrevious);
  vec4 after = project(aNext);
  // Behind the eye the point keeps its place and the clipper cuts the strip there
  if (here.w <= 0.001) {
    gl_Position = here;
    return;
  }
  vec2 middle = toScreen(here);
  vec2 into = before.w > 0.001 ? middle - toScreen(before) : vec2(0.0);
  vec2 outOf = after.w > 0.001 ? toScreen(after) - middle : vec2(0.0);
  if (dot(into, into) < 1e-6) into = outOf;
  if (dot(outOf, outOf) < 1e-6) outOf = into;
  if (dot(into, into) < 1e-6) {
    gl_Position = here;
    return;
  }
  into = normalize(into);
  outOf = normalize(outOf);
  vec2 normal = vec2(-into.y, into.x);
  vec2 tangent = into + outOf;
  vec2 miter = dot(tangent, tangent) < 1e-6 ? normal : normalize(vec2(-tangent.y, tangent.x));
  float halfWidth = (aSideWidth.y + uWidthAdd) * 0.5;
  // A sharp corner's mitre is held to twice the width
  float reach = halfWidth / max(dot(miter, normal), 0.5);
  here.xy += miter * reach * aSideWidth.x / (uSceneSize * 0.5) * here.w;
  gl_Position = here;
}`;

const SHAPE_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 4) in vec4 aColor;
${FRAME_BLOCK}
out vec4 vColor;
void main() {
  vColor = aColor;
  gl_Position = uViewProjection * vec4(aPosition + normalize(uEye - aPosition) * ${PULL_UNITS.toFixed(1)}, 1.0);
}`;

const OVERLAY_FRAGMENT = `#version 300 es
precision mediump float;
uniform vec4 uTint;
uniform float uAlpha;
in vec4 vColor;
out vec4 outColor;
void main() {
  vec4 color = uTint.a > 0.0 ? uTint : vColor;
  outColor = vec4(color.rgb, color.a * uAlpha);
}`;

const SHAPE_VERTEX_FLOATS = 7;

export const createOverlayPass = (gl: WebGL2RenderingContext): OverlayPass => {
  const strips = createProgram(gl, STRIP_VERTEX, OVERLAY_FRAGMENT);
  const shapes = createProgram(gl, SHAPE_VERTEX, OVERLAY_FRAGMENT);

  bindFrameBlock(gl, strips);
  bindFrameBlock(gl, shapes);

  const stripUniforms = {
    widthAdd: gl.getUniformLocation(strips, 'uWidthAdd'),
    tint: gl.getUniformLocation(strips, 'uTint'),
    alpha: gl.getUniformLocation(strips, 'uAlpha'),
  };
  const shapeUniforms = { tint: gl.getUniformLocation(shapes, 'uTint'), alpha: gl.getUniformLocation(shapes, 'uAlpha') };
  const stripVao = gl.createVertexArray()!;
  const stripBuffer = gl.createBuffer()!;
  const stripIndices = gl.createBuffer()!;
  const shapeVao = gl.createVertexArray()!;
  const shapeBuffer = gl.createBuffer()!;
  let stripRanges: { first: number; count: number; widthAdd: number; halo: readonly number[] }[] = [];
  let shapeCount = 0;
  let builtKey: string | undefined;

  gl.bindVertexArray(stripVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, stripBuffer);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, stripIndices);
  [3, 3, 3, 2, 4].reduce((offset, size, location) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, STRIP_VERTEX_FLOATS * 4, offset * 4);
    return offset + size;
  }, 0);
  gl.bindVertexArray(shapeVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, SHAPE_VERTEX_FLOATS * 4, 0);
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 4, gl.FLOAT, false, SHAPE_VERTEX_FLOATS * 4, 12);
  gl.bindVertexArray(null);

  const upload = (picture: OverlayPicture) => {
    const haloOf = (line: OverlayLine) => line.halo ?? { widthAdd: HALO_WIDTH_ADD, colour: picture.halo };
    const lines = picture.lines
      .filter((line) => line.points.length > 1)
      .map((line, order) => ({ line, order }))
      .sort((a, b) => haloOf(a.line).widthAdd - haloOf(b.line).widthAdd || a.order - b.order)
      .map(({ line }) => line);
    const mesh = buildStripMesh(lines);

    stripRanges = [];
    lines.reduce((first, line) => {
      const count = (line.points.length - 1) * 6;
      const halo = haloOf(line);
      const last = stripRanges[stripRanges.length - 1];

      if (last && last.widthAdd === halo.widthAdd && last.halo.join() === halo.colour.join()) {
        last.count += count;
      } else {
        stripRanges.push({ first, count, widthAdd: halo.widthAdd, halo: halo.colour });
      }
      return first + count;
    }, 0);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, stripBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(stripVao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, stripIndices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);

    const vertexCount = picture.shapes.reduce((sum, shape) => sum + shape.points.length, 0);
    const vertices = new Float32Array(vertexCount * SHAPE_VERTEX_FLOATS);
    let at = 0;

    for (const shape of picture.shapes) {
      for (const point of shape.points) {
        vertices.set([...point, ...shape.colour], at);
        at += SHAPE_VERTEX_FLOATS;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    shapeCount = vertexCount;
  };

  const drawOnce = (alpha: number) => {
    if (shapeCount) {
      gl.useProgram(shapes);
      gl.uniform4fv(shapeUniforms.tint, [0, 0, 0, 0]);
      gl.uniform1f(shapeUniforms.alpha, alpha);
      gl.bindVertexArray(shapeVao);
      gl.drawArrays(gl.TRIANGLES, 0, shapeCount);
    }
    if (stripRanges.length) {
      gl.useProgram(strips);
      gl.bindVertexArray(stripVao);
      gl.uniform1f(stripUniforms.alpha, alpha);
      for (const { first, count, widthAdd, halo } of stripRanges) {
        if (halo[3] > 0) {
          gl.uniform1f(stripUniforms.widthAdd, widthAdd);
          gl.uniform4fv(stripUniforms.tint, halo);
          gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, first * 4);
        }
        gl.uniform1f(stripUniforms.widthAdd, 0);
        gl.uniform4fv(stripUniforms.tint, [0, 0, 0, 0]);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, first * 4);
      }
    }
    gl.bindVertexArray(null);
  };

  return {
    setPicture(key, build) {
      if (key === builtKey || gl.isContextLost()) {
        return false;
      }
      upload(build());
      builtKey = key;
      return true;
    },
    drawTransparent(frame: SceneFrame) {
      if (frame.isMirror || (!stripRanges.length && !shapeCount)) {
        return;
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      drawOnce(1);
      gl.disable(gl.DEPTH_TEST);
      drawOnce(BEHIND_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    },
    dispose() {
      if (gl.isContextLost()) {
        return;
      }
      gl.deleteVertexArray(stripVao);
      gl.deleteVertexArray(shapeVao);
      [stripBuffer, stripIndices, shapeBuffer].forEach((buffer) => gl.deleteBuffer(buffer));
      gl.deleteProgram(strips);
      gl.deleteProgram(shapes);
    },
  };
};
