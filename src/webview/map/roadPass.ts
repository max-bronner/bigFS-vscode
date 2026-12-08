import { ROAD_START_FLAG, ROAD_VERTEX_FLOATS, buildRoads, type RoadStats, type RoadStyle } from '../../game/terrain/roadMesh';
import type { TerrainSource } from '../../game/terrain/terrainChunk';
import { getFrustumPlanes, isBoxVisible, type Box } from './frustum';
import type { ObjectView, RoadStylesMessage } from './protocol';
import { SHADOW_UNIT, bindFrameBlock, type SceneFrame, type TerrainScenePass } from './terrainFrame';
import { FRAME_BLOCK, SHADOW_SAMPLING, createProgram } from './terrainShaders';
import { l10n } from '../../core/l10n';

export const ROAD_DEPTH_OFFSET: readonly [number, number] = [-1, -4];

const ROAD_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
${FRAME_BLOCK}
out vec3 vNormal;
out vec2 vUv;
out vec3 vWorld;
void main() {
  vNormal = aNormal;
  vUv = aUv;
  vWorld = aPosition;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

const ROAD_FRAGMENT = `#version 300 es
precision highp float;
${FRAME_BLOCK}
${SHADOW_SAMPLING}
uniform sampler2D uTexture;
in vec3 vNormal;
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
void main() {
  if (dot(uClipPlane.xyz, vWorld) + uClipPlane.w < 0.0) {
    discard;
  }
  vec4 sampled = texture(uTexture, vUv);
  if (sampled.a < 0.0) {
    discard;
  }
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) {
    n = -n;
  }
  vec3 lightsum = vec3(0.0);
  for (int index = 0; index < 3; index++) {
    vec3 travel = uLightDirections[index].xyz;
    if (dot(travel, travel) > 0.0) {
      lightsum += uLightColors[index].rgb * max(dot(n, normalize(-travel)), 0.0);
    }
  }
  lightsum *= mix(uShadowLightness, 1.0, getShadowVisibility(vWorld));
  vec3 lit = max(lightsum + uAmbient, vec3(0.0));
  outColor = vec4(sampled.rgb * lit, sampled.a);
}`;

export interface RoadPassHost {
  gl: WebGL2RenderingContext;
  source: TerrainSource;
  requestRoads(names: string[]): void;
  requestAssets(names: string[]): void;
  getAsset(name: string | undefined): WebGLTexture | undefined;
  onChange(): void;
  whiteTexel: WebGLTexture;
}

export interface RoadPass extends TerrainScenePass {
  setObjects(objects: readonly ObjectView[]): void;
  refreshGround(area: readonly [number, number, number, number]): void;
  receiveStyles(message: RoadStylesMessage): void;
  setShown(isShown: boolean): void;
  describe(): string;
  readonly stats: RoadStats | undefined;
}

interface UploadedRoad {
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  count: number;
  box: Box;
  texture: string | undefined;
}

export const createRoadPass = (host: RoadPassHost): RoadPass => {
  const { gl } = host;
  const program = createProgram(gl, ROAD_VERTEX, ROAD_FRAGMENT);

  bindFrameBlock(gl, program);

  const textureLocation = gl.getUniformLocation(program, 'uTexture');
  const shadowLocation = gl.getUniformLocation(program, 'uShadowMap');
  const styles = new Map<string, { style: RoadStyle; texture: string | undefined }>();
  const asked = new Set<string>();
  const askedTextures = new Set<string>();
  let objects: readonly ObjectView[] = [];
  let roads: UploadedRoad[] = [];
  let stats: RoadStats | undefined;
  let isShown = true;
  let isWaiting = false;

  const free = () => {
    if (!gl.isContextLost()) {
      roads.forEach((road) => {
        gl.deleteVertexArray(road.vao);
        road.buffers.forEach((buffer) => gl.deleteBuffer(buffer));
      });
    }
    roads = [];
  };

  const rebuild = () => {
    free();

    const built = buildRoads(host.source, objects, (name) => styles.get(name)?.style);

    stats = built.stats;
    roads = built.meshes.map((mesh) => {
      const vao = gl.createVertexArray()!;
      const vertices = gl.createBuffer()!;
      const indices = gl.createBuffer()!;
      const box: Box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];

      for (let at = 0; at < mesh.vertices.length; at += ROAD_VERTEX_FLOATS) {
        for (let axis = 0; axis < 3; axis++) {
          box[axis] = Math.min(box[axis], mesh.vertices[at + axis]);
          box[axis + 3] = Math.max(box[axis + 3], mesh.vertices[at + axis]);
        }
      }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
      [3, 3, 2].reduce((offset, size, location) => {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, ROAD_VERTEX_FLOATS * 4, offset * 4);
        return offset + size;
      }, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao, buffers: [vertices, indices], count: mesh.indices.length, box, texture: styles.get(mesh.name.toLowerCase())?.texture };
    });

    const textures = [...new Set(roads.map((road) => road.texture).filter((name): name is string => !!name && !askedTextures.has(name)))];

    if (textures.length) {
      textures.forEach((name) => askedTextures.add(name));
      host.requestAssets(textures);
    }
    host.onChange();
  };

  return {
    get stats() {
      return stats;
    },
    setObjects(next) {
      if (next === objects) {
        return;
      }
      objects = next;

      const names = [
        ...new Set(objects.filter((object) => (object.flags & ROAD_START_FLAG) !== 0).map((object) => object.template.toLowerCase())),
      ];
      const unasked = names.filter((name) => !asked.has(name));

      if (unasked.length) {
        unasked.forEach((name) => asked.add(name));
        isWaiting = true;
        host.requestRoads(unasked);
      } else if (names.length || roads.length) {
        rebuild();
      }
    },
    refreshGround([minX, minY, maxX, maxY]) {
      if (roads.some(({ box }) => box[0] <= maxX && box[3] >= minX && box[1] <= maxY && box[4] >= minY)) {
        rebuild();
      }
    },
    receiveStyles(message) {
      for (const road of message.roads) {
        styles.set(road.name.toLowerCase(), {
          style: { width: road.width ?? 0, widthInTexture: road.widthInTexture ?? 0 },
          texture: road.texture,
        });
      }
      isWaiting = false;
      rebuild();
    },
    setShown(next) {
      isShown = next;
      host.onChange();
    },
    describe() {
      if (isWaiting) {
        return l10n.t('Roads: loading their declarations');
      }
      if (!stats || !stats.segments) {
        return '';
      }

      const square = stats.junctionsLeftSquare + stats.fiveOrMore;

      return [
        l10n.t('Roads: {0} of {1} segments drawn', stats.drawn, stats.segments),
        l10n.t('{0} joins mitred, {1} tees, {2} crossroads, {3} end caps', stats.mitred, stats.tees, stats.crossroads, stats.endCaps),
        square ? l10n.t('{0} junctions left square (Y, slanted H or five ends: unbuilt, as in mint2)', square) : '',
        stats.undeclared.length ? l10n.t('not declared as a Road: {0}', stats.undeclared.join(', ')) : '',
        stats.unusableWidth ? l10n.t('{0} segments of a road without a usable width', stats.unusableWidth) : '',
      ]
        .filter(Boolean)
        .join('; ');
    },
    drawOpaque(frame: SceneFrame) {
      if (!isShown || !roads.length) {
        return;
      }

      const planes = getFrustumPlanes(frame.viewProjection);

      gl.useProgram(program);
      gl.uniform1i(textureLocation, 0);
      gl.uniform1i(shadowLocation, SHADOW_UNIT);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(ROAD_DEPTH_OFFSET[0], ROAD_DEPTH_OFFSET[1]);
      gl.enable(gl.CULL_FACE);
      gl.frontFace(gl.CCW);
      gl.cullFace(gl.BACK);
      gl.activeTexture(gl.TEXTURE0);
      for (const road of roads) {
        if (!isBoxVisible(planes, road.box)) {
          continue;
        }
        gl.bindTexture(gl.TEXTURE_2D, host.getAsset(road.texture) ?? host.whiteTexel);
        gl.bindVertexArray(road.vao);
        gl.drawElements(gl.TRIANGLES, road.count, gl.UNSIGNED_INT, 0);
      }
      gl.bindVertexArray(null);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(0, 0);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    },
    dispose() {
      free();
      if (!gl.isContextLost()) {
        gl.deleteProgram(program);
      }
    },
  };
};
