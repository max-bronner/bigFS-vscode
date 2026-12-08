import { BONE_FLOATS, MAX_POSED_BONES } from '../../game/terrain/ambientMotion';
import { FRAME_BLOCK, SHADOW_SAMPLING } from './terrainShaders';

export const OBJECT_ATTRIBUTES = {
  position: 0,
  normal: 1,
  uv: 2,
  detailUv: 3,
  color: 4,
  transform: 5,
  houseColour: 9,
  sway: 10,
  bone: 11,
} as const;

export const SWAY_SLOTS = 11;

export const OBJECT_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec2 aDetailUv;
layout(location = 4) in vec4 aColor;
layout(location = 5) in vec4 aTransform0;
layout(location = 6) in vec4 aTransform1;
layout(location = 7) in vec4 aTransform2;
layout(location = 8) in vec4 aTransform3;
layout(location = 9) in vec4 aHouseColour;
layout(location = 10) in vec2 aSway;
layout(location = 11) in float aBone;
${FRAME_BLOCK}
uniform vec3 uSwayOffsets[${SWAY_SLOTS}];
uniform bool uPosed;
uniform vec4 uBoneRows[${(MAX_POSED_BONES * BONE_FLOATS) / 4}];
uniform vec4 uUvLinear;
uniform vec2 uUvOffset;
uniform vec4 uDetailUvLinear;
uniform vec2 uDetailUvOffset;
out vec3 vNormal;
out vec2 vUv;
out vec2 vDetailUv;
out vec4 vColor;
out vec3 vWorld;
out vec4 vHouseColour;
void main() {
  mat4 placement = mat4(aTransform0, aTransform1, aTransform2, aTransform3);
  vec3 position = aPosition;
  vec3 normal = aNormal;
  if (uPosed) {
    int slot = clamp(int(aBone + 0.5), 0, ${MAX_POSED_BONES - 1}) * 3;
    vec4 row0 = uBoneRows[slot];
    vec4 row1 = uBoneRows[slot + 1];
    vec4 row2 = uBoneRows[slot + 2];
    position = vec3(dot(row0, vec4(aPosition, 1.0)), dot(row1, vec4(aPosition, 1.0)), dot(row2, vec4(aPosition, 1.0)));
    normal = vec3(dot(row0.xyz, aNormal), dot(row1.xyz, aNormal), dot(row2.xyz, aNormal));
  }
  vec4 world = placement * vec4(position, 1.0);
  int swayType = int(aSway.x + 0.5);
  if (swayType > 0 && swayType < ${SWAY_SLOTS}) {
    world.xyz += (world.z - aSway.y) * uSwayOffsets[swayType];
  }
  vNormal = mat3(placement) * normal;
  vUv = vec2(dot(uUvLinear.xy, aUv), dot(uUvLinear.zw, aUv)) + uUvOffset;
  vDetailUv = vec2(dot(uDetailUvLinear.xy, aDetailUv), dot(uDetailUvLinear.zw, aDetailUv)) + uDetailUvOffset;
  vColor = aColor;
  vWorld = world.xyz;
  vHouseColour = aHouseColour;
  gl_Position = uViewProjection * world;
}`;

export const OBJECT_FRAGMENT = `#version 300 es
precision highp float;
${FRAME_BLOCK}
${SHADOW_SAMPLING}
uniform sampler2D uTexture;
uniform sampler2D uDetail;
uniform sampler2D uHouseMask;
uniform sampler2D uNormalMap;
uniform sampler2D uCloud;
uniform vec4 uCloudLayer;
uniform vec3 uObjectLightDirections[3];
uniform vec3 uObjectLightColors[3];
uniform vec3 uObjectAmbient;
uniform float uLightGain;
uniform bool uHasTexture;
uniform vec4 uUntextured;
uniform bool uHasDetail;
uniform int uDetailColor;
uniform int uDetailAlpha;
uniform bool uHasHouseMask;
uniform bool uHasNormalMap;
uniform bool uHasNormals;
uniform float uAlphaCutoff;
uniform float uMaterialAlpha;
uniform bool uWritesOpaque;
uniform vec3 uMaterialAmbient;
uniform vec3 uMaterialDiffuse;
uniform vec3 uMaterialEmissive;
uniform bool uUnlit;
uniform bool uModulate2x;
uniform bool uAmbientFromVertex;
uniform bool uDiffuseFromVertex;
uniform bool uVertexIsLit;
uniform bool uVertexMultiplies;
uniform vec3 uVertexScale;
uniform float uVertexAlphaScale;
uniform float uHighlight;
in vec3 vNormal;
in vec2 vUv;
in vec2 vDetailUv;
in vec4 vColor;
in vec3 vWorld;
in vec4 vHouseColour;
out vec4 outColor;

vec3 combineColour(vec3 local, vec3 other, float localAlpha, float otherAlpha) {
  if (uDetailColor == 1) return other;
  if (uDetailColor == 2) return local * other;
  if (uDetailColor == 3) return local + (vec3(1.0) - local) * other;
  if (uDetailColor == 4) return local + other;
  if (uDetailColor == 5) return local - other;
  if (uDetailColor == 6) return other - local;
  if (uDetailColor == 7) return mix(other, local, localAlpha);
  if (uDetailColor == 8) return mix(other, local, otherAlpha);
  if (uDetailColor == 9) return clamp(local + other - vec3(0.5), 0.0, 1.0);
  if (uDetailColor == 10) return clamp((local + other - vec3(0.5)) * 2.0, 0.0, 1.0);
  if (uDetailColor == 11) return clamp(2.0 * local * other, 0.0, 1.0);
  if (uDetailColor == 12) return clamp(local + localAlpha * other, 0.0, 1.0);
  return local;
}
float combineAlpha(float local, float other) {
  if (uDetailAlpha == 1) return other;
  if (uDetailAlpha == 2) return local * other;
  if (uDetailAlpha == 3) return local + (1.0 - local) * other;
  return local;
}
vec3 stage0(vec3 texel, vec3 lit) {
  return uModulate2x ? clamp(texel * clamp(lit, 0.0, 1.0) * 2.0, 0.0, 1.0) : texel * lit;
}
vec3 applyNormalMap(vec3 n) {
  vec3 dpx = dFdx(vWorld);
  vec3 dpy = dFdy(vWorld);
  vec2 dux = dFdx(vUv);
  vec2 duy = dFdy(vUv);
  vec3 acrossY = cross(dpy, n);
  vec3 acrossX = cross(n, dpx);
  vec3 tangent = acrossY * dux.x + acrossX * duy.x;
  vec3 bitangent = acrossY * dux.y + acrossX * duy.y;
  float size = max(dot(tangent, tangent), dot(bitangent, bitangent));
  if (size <= 0.0) return n;
  vec3 sampled = texture(uNormalMap, vUv).xyz * 2.0 - 1.0;
  vec3 mapped = (sampled.x * tangent + sampled.y * bitangent) * inversesqrt(size) + sampled.z * n;
  return dot(mapped, mapped) > 1e-12 ? normalize(mapped) : n;
}

void main() {
  if (dot(uClipPlane.xyz, vWorld) + uClipPlane.w < 0.0) {
    discard;
  }
  vec3 vertexColour = vColor.rgb * uVertexScale;
  bool alphaFromVertex = uDiffuseFromVertex || uVertexMultiplies;
  vec4 texel = uHasTexture ? texture(uTexture, vUv) : uUntextured;
  vec4 base = vec4(texel.rgb, texel.a * uMaterialAlpha * (alphaFromVertex ? vColor.a * uVertexAlphaScale : 1.0));
  if (uHasDetail) {
    vec4 detail = texture(uDetail, vDetailUv);
    base = vec4(combineColour(base.rgb, detail.rgb, base.a, detail.a), combineAlpha(base.a, detail.a));
  }
  if (base.a < uAlphaCutoff) {
    discard;
  }
  vec4 mask = uHasHouseMask ? texture(uHouseMask, vUv) : vec4(0.0);
  vec4 houseLayer = vec4(mask.r * vHouseColour.rgb, mask.a * vHouseColour.a);
  vec3 ca = uAmbientFromVertex ? vertexColour : uMaterialAmbient;
  vec3 cd = uDiffuseFromVertex ? vertexColour : uMaterialDiffuse;
  vec3 ce = uMaterialEmissive;
  vec3 cloudSample = texture(uCloud, vWorld.xy * uCloudLayer.x + uCloudLayer.yz).rgb;
  vec3 cookie = mix(vec3(1.0), cloudSample, uCloudLayer.w);
  vec3 lit;
  vec3 n = normalize(vNormal);
  if (!uHasNormals || !(dot(vNormal, vNormal) > 0.0)) {
    lit = uVertexIsLit ? cd : max(uObjectAmbient * uLightGain * ca + ce, vec3(0.0));
  } else {
    if (!gl_FrontFacing) {
      n = -n;
    }
    if (uHasNormalMap) {
      n = applyNormalMap(n);
    }
    vec3 lightsum = vec3(0.0);
    for (int index = 0; index < 3; index++) {
      vec3 travel = uObjectLightDirections[index];
      if (dot(travel, travel) > 0.0) {
        lightsum += uObjectLightColors[index] * max(dot(n, normalize(-travel)), 0.0);
      }
    }
    lightsum *= uLightGain * mix(uShadowLightness, 1.0, getShadowVisibility(vWorld));
    vec3 normalLit = max(lightsum * cd + uObjectAmbient * uLightGain * ca + ce, vec3(0.0));
    lit = uVertexIsLit ? cd : normalLit;
  }
  if (uUnlit) {
    lit = vec3(1.0) + ce;
  }
  vec3 shaded = stage0(base.rgb, lit);
  if (uVertexMultiplies) {
    shaded *= vertexColour;
  }
  shaded = mix(shaded, houseLayer.rgb, houseLayer.a);
  shaded *= cookie;
  shaded = mix(shaded, vec3(1.0, 0.95, 0.45), uHighlight);
  outColor = vec4(shaded, uWritesOpaque ? 1.0 : base.a);
}`;

export const OBJECT_SHADOW_FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D uTexture;
uniform bool uHasTexture;
uniform float uAlphaCutoff;
in vec2 vUv;
out vec4 outColor;
void main() {
  if (uHasTexture && texture(uTexture, vUv).a < uAlphaCutoff) {
    discard;
  }
  outColor = vec4(1.0);
}`;
