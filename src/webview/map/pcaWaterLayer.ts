import { describeError } from '../../core/errors';
import type { MapStandingWave } from '../../formats/map/mapWater';
import {
  PCA_VERTEX_FLOATS,
  buildPcaWaterMesh,
  getGerstnerReach,
  getPcaUniforms,
  listPcaWaveLines,
  type PcaMaterial,
} from '../../game/terrain/pcaWater';
import { WATER_TINT, getDefaultWaterParams, type WaterMaterial } from '../../game/terrain/waterShader';
import type { Box } from './frustum';
import { bindFrameBlock } from './terrainFrame';
import { FRAME_BLOCK, createProgram } from './terrainShaders';
import { l10n } from '../../core/l10n';

const PCA_WATER_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aReference;
layout(location = 2) in vec2 aDirection;
layout(location = 3) in vec2 aGate;
${FRAME_BLOCK}
uniform vec4 uPcaWaves[3];
uniform vec4 uPcaScales;
uniform vec4 uPcaAngles;
uniform vec4 uPcaTerms;
out vec4 vPcaUv;
out vec2 vEnvUv;
out vec4 vFrothUv;
out vec4 vWorld;
out vec4 vNormal;
out float vAlpha;
const float TAU = 6.2831853;
const float FAN = 0.4;
const vec3 JITTER = vec3(0.0005, 0.0003, 0.0003);
float wrapAngle(float a) {
  return fract(a / TAU + 0.5) * TAU - 3.14159265;
}
vec2 rot(float c, float s, vec2 p) {
  return vec2(p.x * c + p.y * s, p.y * c - p.x * s);
}
void main() {
  vec3 still = aPosition;
  float bed = aReference.z;
  float fromReference = length(still.xy - aReference.xy);
  vec3 position = still;
  vec3 normal = vec3(0.0, 0.0, 1.0);
  float crest = 0.0;
  if (uPcaTerms.y > 0.5 && still.z - bed < aGate.x && fromReference < aGate.y) {
    vec2 d1 = aDirection;
    vec2 fan = vec2(-FAN * d1.y, FAN * d1.x);
    vec2 directions[3] = vec2[3](d1, normalize(d1 + fan), normalize(d1 - fan));
    vec3 jitter = fract(still) * JITTER;
    vec3 move = vec3(0.0);
    vec3 slope = vec3(0.0, 0.0, 1.0);
    for (int i = 0; i < 3; i++) {
      vec4 wave = uPcaWaves[i];
      float frequency = wave.y + jitter[i];
      vec2 d = directions[i];
      float theta = wrapAngle(frequency * dot(still.xy, d) + wave.z);
      float c = cos(theta);
      float s = sin(theta);
      move.xy += (wave.w / frequency) * c * d;
      move.z += wave.x * s;
      slope.xy -= wave.x * frequency * c * d;
      slope.z -= wave.w * s;
    }
    position = still + vec3(0.75 * move.xy, move.z);
    normal = normalize(slope);
    float radius = aGate.y;
    float fade = fromReference > 0.5 * radius ? 2.0 * (radius - fromReference) / radius : 0.75;
    float lift = (position.z - (still.z + 0.2)) / 3.8;
    float depthAfter = position.z - bed;
    crest = position.z > still.z + 0.2 ? fade * ((aGate.x - depthAfter) / aGate.x) * lift * lift : 0.0;
  }
  float depth = position.z - bed;
  float shore = 0.125 + (depth < 15.0 ? (15.0 - depth) / 30.0 : 0.0) + crest;
  vec2 p = position.xy / 600.0;
  vPcaUv = vec4(rot(uPcaAngles.x, uPcaAngles.y, p) * uPcaScales.x, rot(uPcaAngles.z, uPcaAngles.w, p) * uPcaScales.y);
  vEnvUv = p;
  vFrothUv = position.xyxy * uPcaScales.zzww;
  vWorld = vec4(position, shore);
  vNormal = vec4(normal, depth);
  vAlpha = clamp(depth * 0.1, 0.0, 1.0) * uPcaTerms.x;
  gl_Position = uViewProjection * vec4(position, 1.0);
}`;

const PCA_WATER_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uPca1;
uniform sampler2D uPca2;
uniform sampler2D uPca3;
uniform sampler2D uNoise;
uniform sampler2D uFroth;
uniform sampler2D uEnv;
uniform sampler2D uReflection;
uniform vec4 uPcaBasis[7];
uniform vec4 uPcaColor;
uniform vec4 uPcaSpecular;
uniform vec4 uPcaEnvScale;
${FRAME_BLOCK}
in vec4 vPcaUv;
in vec2 vEnvUv;
in vec4 vFrothUv;
in vec4 vWorld;
in vec4 vNormal;
in float vAlpha;
out vec4 outColor;
void main() {
  vec4 a = texture(uPca1, vPcaUv.xy) + texture(uPca1, vPcaUv.zw) + texture(uPca3, vPcaUv.xy) - 1.5;
  vec4 c = texture(uPca2, vPcaUv.xy) + texture(uPca2, vPcaUv.zw) + texture(uPca3, vPcaUv.zw) - 1.5;
  vec3 n = uPcaBasis[0].xyz + vec3(dot(uPcaBasis[1], a), dot(uPcaBasis[2], a), dot(uPcaBasis[3], a))
    + vec3(dot(uPcaBasis[4], c), dot(uPcaBasis[5], c), dot(uPcaBasis[6], c));
  n = 4.0 * n + vNormal.xyz - 2.0;
  n *= inversesqrt(dot(n, n) + 1e-10);
  vec4 noise = texture(uNoise, vPcaUv.xy * 0.015 + vec2(0.3, 0.1));
  float calm = clamp(noise.x * noise.w * 0.25, 0.0, 1.0);
  n = mix(n, vec3(0.0, 0.0, 1.0), calm);
  vec3 toEye = normalize(uEye - vWorld.xyz);
  vec3 toSun = -uLightDirections[0].xyz;
  vec3 halfway = normalize(toEye + -uLightDirections[1].xyz);
  float nh = dot(n, halfway);
  float nl = dot(n, toSun);
  float lit = nl > 0.0 ? nl : 0.0;
  vec3 specular = (nh > 0.0 && nl > 0.0 ? pow(nh, uPcaSpecular.w) : 0.0) * uPcaSpecular.rgb;
  vec2 bend = n.xy * uPcaColor.w;
  vec3 env = texture(uEnv, vEnvUv * uPcaEnvScale.xy + bend).rgb * uPcaColor.rgb;
  vec3 surface = (env * lit + specular) * uLightColors[0].rgb;
  float fresnel = (1.0 - dot(toEye, n)) * (1.0 - dot(toEye, n));
  vec3 mirror = vec3(0.0);
  if (uPcaEnvScale.z > 0.5) {
    vec2 uv = clamp(vec2(1.0 - gl_FragCoord.x / uSceneSize.x - bend.x, gl_FragCoord.y / uSceneSize.y + bend.y), vec2(0.0), vec2(1.0));
    mirror = texture(uReflection, uv).rgb;
  }
  vec3 rgb = mix(surface, mirror, fresnel);
  rgb += texture(uFroth, vFrothUv.xy + bend).rgb * vWorld.w * texture(uFroth, vFrothUv.zw + bend).rgb;
  outColor = vec4(rgb, vAlpha);
}`;

interface PcaBody {
  vao: WebGLVertexArrayObject;
  count: number;
  box: Box;
}

export interface PcaWaterStats {
  bodies: number;
  vertices: number;
  triangles: number;
  openVertices: number;
  cells: number[];
}

export interface PcaWaterHost {
  gl: WebGL2RenderingContext;
  createVao(vertices: Float32Array<ArrayBuffer>, sizes: number[], indices: Uint32Array<ArrayBuffer>): WebGLVertexArrayObject;
  deleteVao(vao: WebGLVertexArrayObject): void;
  getAsset(name: string | undefined): WebGLTexture | undefined;
  createPixel(texel: readonly number[]): WebGLTexture;
}

export interface PcaBodyDraw {
  material: WaterMaterial & { pca: PcaMaterial };
  mirror: WebGLTexture | undefined;
  alpha: number;
  seconds: number;
}

export const createPcaWaterLayer = (host: PcaWaterHost) => {
  const { gl } = host;
  const bodies = new Map<number, PcaBody>();
  const stats: PcaWaterStats = { bodies: 0, vertices: 0, triangles: 0, openVertices: 0, cells: [] };
  let program: WebGLProgram | undefined;
  let problem = '';

  try {
    program = createProgram(gl, PCA_WATER_VERTEX, PCA_WATER_FRAGMENT);
    bindFrameBlock(gl, program);
  } catch (error) {
    problem = l10n.t('3D waves are not drawn on this GPU: {0}', describeError(error));
  }

  const uniforms = program
    ? Object.fromEntries(
        [
          'uPcaWaves', 'uPcaScales', 'uPcaAngles', 'uPcaTerms', 'uPca1', 'uPca2', 'uPca3', 'uNoise', 'uFroth',
          'uEnv', 'uReflection', 'uPcaBasis', 'uPcaColor', 'uPcaSpecular', 'uPcaEnvScale',
        ].map((name) => [name, gl.getUniformLocation(program!, name)]),
      )
    : {};
  const neutral = host.createPixel([128, 128, 128, 128]);
  const black = host.createPixel([0, 0, 0, 255]);

  return {
    stats,
    get problem() {
      return problem;
    },
    has: (index: number) => !!program && bodies.has(index),
    build(
      list: readonly { index: number; points: readonly [number, number][]; height: number }[],
      waves: readonly MapStandingWave[],
      bed: (x: number, y: number) => number | undefined,
    ) {
      if (!program) {
        return;
      }

      const lines = listPcaWaveLines(waves, bed);

      for (const { index, points, height } of list) {
        if (bodies.has(index)) {
          continue;
        }

        const mesh = buildPcaWaterMesh(points, height, lines, bed);

        if (!mesh || !mesh.indices.length) {
          continue;
        }

        const box: Box = [...mesh.box];

        bodies.set(index, {
          vao: host.createVao(mesh.vertices, [3, 3, 2, 2], mesh.indices),
          count: mesh.indices.length,
          box,
        });
        stats.bodies = bodies.size;
        stats.vertices += mesh.vertices.length / PCA_VERTEX_FLOATS;
        stats.triangles += mesh.indices.length / 3;
        stats.openVertices += mesh.openVertices;
        stats.cells.push(mesh.cell);
      }
    },
    getBox(index: number, material: PcaMaterial): Box | undefined {
      const body = bodies.get(index);

      if (!body) {
        return undefined;
      }

      const [across, up] = getGerstnerReach(material);

      return [
        body.box[0] - across, body.box[1] - across, body.box[2] - up,
        body.box[3] + across, body.box[4] + across, body.box[5] + up,
      ];
    },
    draw(index: number, body: PcaBodyDraw, isMoving: boolean) {
      const mesh = bodies.get(index);

      if (!program || !mesh) {
        return;
      }

      const { material } = body;
      const { pca } = material;
      const params = material.params ?? getDefaultWaterParams();
      const frame = getPcaUniforms(pca, params.windAngle, params.waveAngle, body.seconds);
      const diffuse = material.diffuse ?? WATER_TINT;
      const dimming = Number.isFinite(params.dimmingFactor) ? params.dimmingFactor : 1;

      gl.useProgram(program);
      gl.uniform4fv(uniforms.uPcaWaves, frame.waves);
      gl.uniform4fv(uniforms.uPcaScales, frame.scales);
      gl.uniform4fv(uniforms.uPcaAngles, frame.angles);
      gl.uniform4f(uniforms.uPcaTerms, body.alpha, isMoving ? 1 : 0, 0, 0);
      gl.uniform4fv(uniforms.uPcaBasis, frame.basis);
      gl.uniform4f(
        uniforms.uPcaColor,
        2 * dimming * diffuse[0], 2 * dimming * diffuse[1], 2 * dimming * diffuse[2],
        Number.isFinite(params.reflectionPerturbation) ? params.reflectionPerturbation : 0.02,
      );
      gl.uniform4f(uniforms.uPcaSpecular, ...params.specularColor, params.specularExponent);
      gl.uniform4f(uniforms.uPcaEnvScale, params.envUvScale[0], params.envUvScale[1], body.mirror ? 1 : 0, 0);
      [
        ['uPca1', host.getAsset(pca.coefficientTextures[0]) ?? neutral],
        ['uPca2', host.getAsset(pca.coefficientTextures[1]) ?? neutral],
        ['uPca3', host.getAsset(pca.coefficientTextures[2]) ?? neutral],
        ['uNoise', host.getAsset(pca.noiseTexture) ?? black],
        ['uFroth', host.getAsset(pca.frothTexture) ?? black],
        ['uEnv', host.getAsset(material.envTexture) ?? black],
        ['uReflection', body.mirror ?? black],
      ].forEach(([name, texture], unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture as WebGLTexture);
        gl.uniform1i(uniforms[name as string], unit);
      });
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(mesh.vao);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
    },
    clear() {
      bodies.forEach((body) => host.deleteVao(body.vao));
      bodies.clear();
      Object.assign(stats, { bodies: 0, vertices: 0, triangles: 0, openVertices: 0, cells: [] });
    },
    dispose() {
      if (program) {
        gl.deleteProgram(program);
      }
      gl.deleteTexture(neutral);
      gl.deleteTexture(black);
    },
  };
};

export type PcaWaterLayer = ReturnType<typeof createPcaWaterLayer>;
