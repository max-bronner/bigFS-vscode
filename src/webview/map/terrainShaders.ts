import { l10n } from '../../core/l10n';

export const FRAME_BLOCK = `
layout(std140) uniform Frame {
  mat4 uViewProjection;
  vec4 uEyeSeconds;
  vec4 uLightDirections[3];
  vec4 uLightColors[3];
  vec4 uAmbientSunGain;
  vec4 uClipPlane;
  vec4 uSceneTerms;
  mat4 uShadowCascades[3];
  vec4 uShadowParams;
  vec4 uShadowBias;
};
#define uEye uEyeSeconds.xyz
#define uAmbient uAmbientSunGain.rgb
#define uSunGain uAmbientSunGain.w
#define uClip uSceneTerms.xy
#define uSceneSize uSceneTerms.zw
#define uSunDirection uLightDirections[0].xyz
#define uSunColor uLightColors[0].rgb
#define uShadowOn (uShadowParams.x > 0.5)
#define uShadowLightness uShadowParams.y
#define uShadowCount uShadowParams.z
#define uTerrainShadowLightness uShadowParams.w
`;

export const SHADOW_SAMPLING = `
uniform highp sampler2DArrayShadow uShadowMap;
vec4 projectShadow(int cascade, vec3 world) {
  vec4 clip = uShadowCascades[cascade] * vec4(world, 1.0);
  if (clip.w <= 0.0) return vec4(0.0, 0.0, 0.0, -1.0);
  vec3 ndc = clip.xyz / clip.w;
  float depth = ndc.z * 0.5 + 0.5;
  if (depth > 1.0) return vec4(0.0, 0.0, 0.0, -1.0);
  return vec4(ndc.xy * 0.5 + 0.5, depth - uShadowBias[cascade], 1.0 - max(abs(ndc.x), abs(ndc.y)));
}
float sampleShadowTent(int cascade, vec2 uv, float reference) {
  vec2 size = vec2(textureSize(uShadowMap, 0).xy);
  vec2 texel = uv * size;
  vec2 base = floor(texel + 0.5);
  vec2 f = texel + 0.5 - base;
  vec2 origin = base - 0.5;
  vec2 w0 = 3.0 - 2.0 * f;
  vec2 w1 = 1.0 + 2.0 * f;
  vec2 o0 = (2.0 - f) / w0 - 1.0;
  vec2 o1 = f / w1 + 1.0;
  float layer = float(cascade);
  float lit = w0.x * w0.y * texture(uShadowMap, vec4((origin + vec2(o0.x, o0.y)) / size, layer, reference));
  lit += w1.x * w0.y * texture(uShadowMap, vec4((origin + vec2(o1.x, o0.y)) / size, layer, reference));
  lit += w0.x * w1.y * texture(uShadowMap, vec4((origin + vec2(o0.x, o1.y)) / size, layer, reference));
  lit += w1.x * w1.y * texture(uShadowMap, vec4((origin + vec2(o1.x, o1.y)) / size, layer, reference));
  return lit / 16.0;
}
float getShadowVisibility(vec3 world) {
  if (!uShadowOn) return 1.0;
  int count = clamp(int(uShadowCount + 0.5), 1, 3);
  float size = float(textureSize(uShadowMap, 0).x);
  float guard = 2.0 * (1.5 + 1.0) / size;
  float band = max(uShadowBias.w, 0.0);
  for (int cascade = 0; cascade < 3; cascade++) {
    if (cascade >= count) break;
    vec4 point = projectShadow(cascade, world);
    bool last = cascade + 1 >= count;
    if (point.w < 0.0 || (point.w < guard && !last)) continue;
    float lit = sampleShadowTent(cascade, point.xy, point.z);
    if (!last && band > 0.0 && point.w < guard + band) {
      vec4 next = projectShadow(cascade + 1, world);
      if (next.w >= 0.0) {
        lit = mix(sampleShadowTent(cascade + 1, next.xy, next.z), lit, (point.w - guard) / band);
      }
    }
    return lit;
  }
  return 1.0;
}
`;

export const TERRAIN_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aAlpha;
${FRAME_BLOCK}
out vec3 vNormal;
out vec2 vUv;
out float vAlpha;
out vec3 vWorld;
void main() {
  vNormal = aNormal;
  vUv = aUv;
  vAlpha = aAlpha;
  vWorld = aPosition;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

export const TERRAIN_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uBase;
uniform sampler2D uNormalMap;
uniform sampler2D uCloud;
uniform sampler2D uMacro;
uniform bool uTextured;
uniform vec3 uFallback;
uniform bool uOverlay;
${FRAME_BLOCK}
uniform bool uRelief;
uniform vec4 uCloudLayer;
uniform vec3 uSunFactor;
uniform vec4 uMacroUv;
uniform float uMacroStrength;
uniform sampler2D uGroundOverlay;
uniform vec4 uGroundOverlayUv;
uniform bool uGroundOverlayOn;
${SHADOW_SAMPLING}
in vec3 vNormal;
in vec2 vUv;
in float vAlpha;
in vec3 vWorld;
out vec4 outColor;

const float SPECULAR_EXPONENT = 1200.0;
const float SPECULAR_SCALE = 0.9;

vec3 toTangentFrame(vec3 v, vec3 n) {
  return vec3(dot(v, vec3(n.z, 0.0, -n.x)), dot(v, vec3(0.0, n.z, -n.y)), dot(v, n));
}

vec2 getSunLambert(vec3 n, vec3 toLight, vec3 toEye, vec4 texel) {
  vec2 xy = texel.xy * 2.0 - 1.0;
  vec3 bumped = normalize(vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.0))));
  vec3 light = normalize(toTangentFrame(toLight, n));
  vec3 halfVector = normalize(toTangentFrame(toEye + toLight, n));
  float normalDotLight = dot(bumped, light);
  float normalDotHalf = dot(bumped, halfVector);
  float isLit = (normalDotLight > 0.0 && normalDotHalf > 0.0) ? 1.0 : 0.0;
  float specular = isLit * pow(max(normalDotHalf, 0.0), SPECULAR_EXPONENT) * texel.b * SPECULAR_SCALE;
  return vec2(max(normalDotLight, 0.0), specular);
}

void main() {
  if (dot(uClipPlane.xyz, vWorld) + uClipPlane.w < 0.0) {
    discard;
  }
  vec4 base = uTextured ? texture(uBase, vUv) : vec4(uFallback, 1.0);
  vec4 normalTexel = texture(uNormalMap, vUv);
  float coverage = uOverlay ? clamp(vAlpha, 0.0, 1.0) : 1.0;
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) {
    n = -n;
  }
  vec3 toEye = normalize(uEye - vWorld);
  vec3 sum = vec3(0.0);
  vec3 lobe = vec3(0.0);
  float sunShade = mix(clamp(uTerrainShadowLightness, 0.0, 1.0), 1.0, getShadowVisibility(vWorld));
  for (int index = 0; index < 3; index++) {
    vec3 travel = uLightDirections[index].xyz;
    if (dot(travel, travel) > 0.0) {
      vec3 toLight = normalize(-travel);
      vec3 color = index == 0 ? uLightColors[0].rgb * uSunFactor : uLightColors[index].rgb;
      float lambert = max(dot(n, toLight), 0.0);
      float gain = 1.0;
      if (index == 0) {
        gain = uSunGain * sunShade;
        if (uRelief) {
          vec2 sun = getSunLambert(n, toLight, toEye, normalTexel);
          lambert = sun.x;
          lobe = color * gain * sun.y;
        }
      }
      sum += color * lambert * gain;
    }
  }
  vec3 lit = max(sum + uAmbient, vec3(0.0));
  vec3 cloudSample = texture(uCloud, vWorld.xy * uCloudLayer.x + uCloudLayer.yz).rgb;
  vec3 cloud = mix(vec3(1.0), cloudSample, uCloudLayer.w);
  vec3 macroSample = texture(uMacro, vWorld.xy * uMacroUv.xy + uMacroUv.zw).rgb;
  vec3 macroLayer = mix(vec3(1.0), macroSample, uMacroStrength);
  vec3 shaded = (base.rgb * lit + lobe) * cloud * macroLayer;
  if (uGroundOverlayOn) {
    vec2 overlayUv = vWorld.xy * uGroundOverlayUv.xy + uGroundOverlayUv.zw;
    if (all(greaterThanEqual(overlayUv, vec2(0.0))) && all(lessThanEqual(overlayUv, vec2(1.0)))) {
      vec4 fill = texture(uGroundOverlay, overlayUv);
      // Diagonal hatching in world space, a stripe a quarter of each 24 units, the gaps at 3/8 of the texel's alpha, smoothed to an even tint far off
      float period = (vWorld.x + vWorld.y) / 24.0;
      float blur = max(fwidth(period), 1e-4);
      float stripe = smoothstep(0.375 - blur, 0.375 + blur, abs(fract(period) - 0.5));
      shaded = mix(shaded, fill.rgb, fill.a * mix(0.375, 1.0, stripe));
    }
  }
  outColor = vec4(shaded, uOverlay ? base.a * coverage : 1.0);
}`;

export const SCREEN_VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

export const COMPOSITE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uColor;
uniform highp sampler2D uDepth;
in vec2 vUv;
out vec4 outColor;
void main() {
  outColor = vec4(texture(uColor, vUv).rgb, 1.0);
  gl_FragDepth = texture(uDepth, vUv).r;
}`;

export const SKY_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSky;
uniform mat4 uInverseViewProjection;
uniform vec3 uEye;
uniform vec4 uSkyLayer;
uniform float uTint;
uniform float uPlaneHeight;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec4 far = uInverseViewProjection * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(far.xyz / far.w - uEye);
  vec2 planeXy = dir.xy * (uPlaneHeight / max(abs(dir.z), 1.0e-4));
  vec2 uv = planeXy * uSkyLayer.x + uSkyLayer.yz;
  outColor = vec4(texture(uSky, uv).rgb * uTint, 1.0);
  gl_FragDepth = 1.0;
}`;

export const WATER_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
${FRAME_BLOCK}
uniform vec4 uWater[17];
out vec2 vBump0;
out vec2 vBump1;
out vec2 vEnvUv;
out vec2 vWave0;
out vec2 vWave1;
out vec3 vWorld;
const float UV_BASE = 600.0;
vec2 rot(vec2 a, vec2 p) {
  return vec2(p.x * a.x + p.y * a.y, p.y * a.x - p.x * a.y);
}
void main() {
  vec4 rotations = uWater[0];
  vec4 bumpOffsets = uWater[1];
  vec4 waveOffsets = uWater[2];
  vec4 uvScales = uWater[3];
  vec4 env = uWater[4];
  vec2 p = aPosition.xy / UV_BASE;
  vBump0 = rot(rotations.xy, p + bumpOffsets.xy) * uvScales.xy;
  vBump1 = rot(rotations.zw, p + bumpOffsets.zw) * uvScales.xy;
  vEnvUv = (p + env.zw) * env.xy;
  vWave0 = rot(rotations.xy, p + waveOffsets.xy) * uvScales.zw;
  vWave1 = rot(rotations.zw, p + waveOffsets.zw) * uvScales.zw;
  vWorld = aPosition;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

const SCENE_DEPTH = `
uniform highp sampler2D uSceneDepth;
uniform sampler2D uSceneColor;
float getEyeDepth(vec2 pixel) {
  float stored = texelFetch(uSceneDepth, ivec2(clamp(pixel, vec2(0.0), uSceneSize - 1.0)), 0).r;
  float ndc = stored * 2.0 - 1.0;
  return 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - ndc * (uClip.y - uClip.x));
}
vec2 getWaterDepth(vec2 pixel, vec3 world) {
  float behind = getEyeDepth(pixel);
  float here = 1.0 / max(gl_FragCoord.w, 1e-9);
  vec3 toPixel = world - uEye;
  float span = length(toPixel);
  float path = max(behind - here, 0.0) * (span / max(here, 1e-9));
  float down = max(-toPixel.z / max(span, 1e-9), 0.0);
  return vec2(path * down, path);
}
vec2 refractUv(float mode, float strength, float falloff, vec3 normal, float here) {
  vec2 screenUv = gl_FragCoord.xy / uSceneSize;
  if (mode < 0.5) {
    return screenUv;
  }
  float fade = clamp(falloff / max(here, 1e-3), 0.0, 1.0);
  vec2 uv = clamp(screenUv + normal.xy * strength * fade, vec2(0.0), vec2(1.0));
  if (mode > 1.5) {
    return uv;
  }
  return getEyeDepth(uv * uSceneSize) < here ? screenUv : uv;
}
`;

export const WATER_FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 uWater[17];
uniform sampler2D uBump;
uniform sampler2D uEnv;
uniform sampler2D uWave;
uniform sampler2D uReflection;
${FRAME_BLOCK}
${SCENE_DEPTH}
in vec2 vBump0;
in vec2 vBump1;
in vec2 vEnvUv;
in vec2 vWave0;
in vec2 vWave1;
in vec3 vWorld;
out vec4 outColor;
#define TERMS uWater[5]
#define REFLECTION uWater[6]
#define DEPTH_TERMS uWater[7]
#define BODY uWater[8]
#define REFRACTION uWater[9]
#define SURFACE uWater[10]
#define PLANAR uWater[11]
#define SPECULAR uWater[12]
#define HIGHLIGHTS uWater[13]
#define RIPPLE uWater[14]
#define RIPPLE_OFFSETS uWater[15]
#define RIPPLE_LIGHT uWater[16]
const float RIPPLE_OCTAVE_RATIO = 3.17;

vec3 bumpAt(vec2 uv) {
  return 2.0 * texture(uBump, uv, RIPPLE.z).xyz - vec3(1.0);
}
vec2 bumpSlope(vec3 decoded) {
  return decoded.xy / max(decoded.z, 0.25);
}
vec2 detailBump(vec2 worldXy) {
  if (RIPPLE.x <= 0.0) {
    return vec2(0.0);
  }
  float coarse = max(RIPPLE.y, 1.0);
  float fine = coarse / RIPPLE_OCTAVE_RATIO;
  vec2 a = bumpSlope(2.0 * texture(uBump, (worldXy + RIPPLE_OFFSETS.xy) / coarse).xyz - vec3(1.0));
  vec2 b = bumpSlope(2.0 * texture(uBump, (worldXy + RIPPLE_OFFSETS.zw) / fine).xyz - vec3(1.0));
  return RIPPLE.x * (a + 0.6 * b);
}
vec3 surfaceNormal(vec2 b, vec2 unit) {
  vec2 slope = TERMS.z * unit;
  if (SURFACE.x > 0.5) {
    vec2 direction = b / max(length(b), 1e-6);
    slope = SURFACE.y * mix(b, direction, SURFACE.z);
  }
  return normalize(vec3(0.0, 0.0, 1.0) + vec3(slope, 0.0));
}
vec4 reflectionAt(vec3 normal, float viewDistance) {
  if (REFLECTION.z < 0.5) {
    return vec4(0.0);
  }
  vec3 view = normalize(uEye - vWorld);
  vec3 rgb;
  if (PLANAR.x > 0.5) {
    vec2 offset = normal.xy * PLANAR.y;
    vec2 uv = clamp(vec2(1.0 - gl_FragCoord.x / uSceneSize.x - offset.x, gl_FragCoord.y / uSceneSize.y + offset.y), vec2(0.0), vec2(1.0));
    float blur = RIPPLE.w * clamp(viewDistance / max(REFRACTION.z, 1.0), 0.0, 1.0);
    rgb = texture(uReflection, uv).rgb;
    if (blur > 1e-4) {
      vec2 blurStep = vec2(blur * uSceneSize.y / max(uSceneSize.x, 1.0), blur);
      for (int i = 0; i < 4; i++) {
        float a = 1.5707963 * float(i) + 0.7853982;
        rgb += texture(uReflection, clamp(uv + vec2(cos(a), sin(a)) * blurStep, vec2(0.0), vec2(1.0))).rgb;
      }
      rgb *= 0.2;
    }
  } else {
    vec3 r = reflect(-view, normal);
    float denom = max(1.0 + r.z, 1e-3);
    rgb = texture(uEnv, clamp(r.xy / denom * 0.5 + vec2(0.5), vec2(0.0), vec2(1.0))).rgb;
  }
  float f0 = REFLECTION.y;
  float cosTheta = clamp(dot(normal, view), 0.0, 1.0);
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
  float weight = REFLECTION.z > 1.5 ? 1.0 : max(fresnel, clamp(REFLECTION.w, 0.0, 1.0));
  if (REFLECTION.z > 2.5) {
    return vec4(rgb, 1.0);
  }
  return vec4(rgb, clamp(weight * REFLECTION.x, 0.0, 1.0));
}
float rippleLight(vec2 b) {
  if (RIPPLE_LIGHT.x <= 0.0) {
    return 1.0;
  }
  vec2 sun = -uSunDirection.xy;
  vec2 toward = sun / max(length(sun), 1e-3);
  float facing = dot(b, toward) / max(length(b), 1e-6);
  return clamp(1.0 + RIPPLE_LIGHT.x * facing, 0.0, 2.0);
}
vec3 specularAt(vec3 normal) {
  vec3 toLight = -normalize(uSunDirection);
  vec3 view = normalize(uEye - vWorld);
  float nl = dot(normal, toLight);
  float nv = dot(normal, view);
  if (nl <= 0.0 || nv <= 0.0) {
    return vec3(0.0);
  }
  vec3 h = normalize(toLight + view);
  float nh = max(dot(normal, h), 0.0);
  float a = sqrt(2.0 / max(SPECULAR.w + 2.0, 2.0));
  float a2 = max(a * a, 1e-6);
  float denom = nh * nh * (a2 - 1.0) + 1.0;
  float d = a2 / (3.14159265 * max(denom * denom, 1e-6));
  float k = a2 * 0.5;
  float g = 1.0 / max((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k), 1e-4);
  float f0 = REFLECTION.y;
  float f = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(h, view), 0.0, 1.0), 5.0);
  return SPECULAR.rgb * uSunColor * (d * g * f * nl * 0.25);
}
vec3 whitecap() {
  return texture(uWave, vWave0).rgb * texture(uWave, vWave1).rgb;
}
void main() {
  vec3 layer0 = bumpAt(vBump0);
  vec3 layer1 = bumpAt(vBump1);
  vec2 b = layer0.xy + layer1.xy;
  vec2 unit = normalize(vec3(b, 2e-5)).xy;
  vec2 slopeB = bumpSlope(layer0) + bumpSlope(layer1) + detailBump(vWorld.xy);
  vec3 normal = surfaceNormal(slopeB, unit);
  float here = 1.0 / max(gl_FragCoord.w, 1e-9);
  vec2 refractAt = refractUv(REFRACTION.x, REFRACTION.y, REFRACTION.z, normal, here);
  bool isRefracting = REFRACTION.x >= 0.5;
  float fade = max(DEPTH_TERMS.y, 1e-4);
  float maxAlpha = DEPTH_TERMS.z;
  vec2 measured = getWaterDepth(gl_FragCoord.xy, vWorld);
  float vertical = measured.x;
  float alpha = clamp(vertical / fade, 0.0, 1.0) * maxAlpha;
  vec3 body = BODY.rgb;
  vec3 diffuse = body * TERMS.x;
  vec3 env = texture(uEnv, vEnvUv + TERMS.z * unit).rgb;
  vec3 foam = TERMS.y * whitecap();
  vec4 reflection = reflectionAt(normal, here);
  float rippleL = rippleLight(slopeB);
  vec3 rgb = mix(diffuse * env * rippleL, reflection.rgb * rippleL, reflection.a) + foam;
  if (isRefracting) {
    vec3 behind = texture(uSceneColor, refractAt).rgb;
    vec3 t = vec3(clamp(1.0 - alpha, 0.0, 1.0));
    t = mix(vec3(1.0), t, clamp(maxAlpha, 0.0, 1.0));
    vec3 emitted = body * TERMS.x * env * rippleL;
    vec3 through = behind * t + emitted * (vec3(1.0) - t);
    if (PLANAR.z > 0.5) {
      vec3 surfaceRgb = mix(emitted, reflection.rgb * rippleL, reflection.a);
      rgb = behind * t + surfaceRgb * (vec3(1.0) - t) + foam;
    } else {
      rgb = mix(through, reflection.rgb * rippleL, reflection.a) + foam;
    }
    alpha = 1.0;
  }
  float rung = HIGHLIGHTS.x;
  if (rung >= 0.5) {
    bool isAll = rung > 3.5;
    if (isAll || rung < 1.5) {
      rgb += specularAt(normal);
    }
    if (isAll || (rung > 1.5 && rung < 2.5)) {
      float shore = 1.0 - clamp(vertical / max(HIGHLIGHTS.y, 1e-3), 0.0, 1.0);
      rgb += whitecap() * HIGHLIGHTS.w * shore * shore;
    }
    if (isAll || (rung > 2.5 && rung < 3.5)) {
      // No swells are drawn, so the fold and height terms are flat and only the steep slope foams
      float steep = smoothstep(HIGHLIGHTS.z, HIGHLIGHTS.z + 0.5, length(slopeB));
      rgb += whitecap() * HIGHLIGHTS.w * steep;
    }
  }
  if (DEPTH_TERMS.w > 0.5) {
    rgb *= alpha;
  }
  outColor = vec4(rgb, alpha);
}`;

export const RIVER_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec2 aFlow;
layout(location = 3) in float aStation;
${FRAME_BLOCK}
uniform vec4 uRiver[10];
out vec2 vUv;
out vec2 vRiverUv;
out vec2 vSparkleUv;
out vec2 vEdgeUv;
out vec2 vFlow;
out vec3 vWorld;
out vec2 vNoiseUv;
void main() {
  vec4 noise = uRiver[1];
  vec4 phases = uRiver[2];
  vec4 flow = uRiver[3];
  vec4 strip = uRiver[9];
  vUv = aUv;
  if (strip.x > 0.5) {
    float along = strip.y * aStation;
    float v = along - strip.z + sin(6.2831853 * along - strip.w) / 22.0;
    vRiverUv = vec2(0.5 * (1.0 - aUv.x), v);
    vSparkleUv = vRiverUv;
    vEdgeUv = vec2(1.0 - aUv.x, v);
  } else {
    vRiverUv = aUv + vec2(0.0, phases.w);
    vSparkleUv = aUv;
    vEdgeUv = aUv;
  }
  vFlow = aFlow;
  vWorld = aPosition;
  if (flow.x > 0.5) {
    vNoiseUv = aPosition.xy * noise.z + noise.xy;
  } else {
    vNoiseUv = aUv * (flow.w * noise.z) - vec2(0.0, noise.x);
  }
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

export const RIVER_FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 uRiver[10];
uniform sampler2D uSurface;
uniform sampler2D uOpacity;
uniform sampler2D uNoise;
uniform sampler2D uSparkle;
uniform sampler2D uRipple;
uniform sampler2D uReflection;
${FRAME_BLOCK}
${SCENE_DEPTH}
in vec2 vUv;
in vec2 vRiverUv;
in vec2 vSparkleUv;
in vec2 vEdgeUv;
in vec2 vFlow;
in vec3 vWorld;
in vec2 vNoiseUv;
out vec4 outColor;
#define STAGE uRiver[0]
#define PHASES uRiver[2]
#define FLOW uRiver[3]
#define GLINT uRiver[4]
#define EDGE uRiver[5]
#define REFRACTION uRiver[6]
#define REFLECTION uRiver[7]
#define COLOR uRiver[8]

vec2 rippleAt(vec2 uv) {
  vec3 t = texture(uRipple, uv).xyz * 2.0 - vec3(1.0);
  return t.xy / max(t.z, 0.25);
}
vec2 flowSlope(vec2 ribbonUv, vec3 phases) {
  vec2 p = ribbonUv * FLOW.w * FLOW.y;
  vec2 sum = vec2(0.0);
  vec3 layers[3] = vec3[3](vec3(1.0, 1.0, 0.0), vec3(2.7, 0.55, 0.0), vec3(1.6, 0.35, 1.0));
  float rates[3] = float[3](phases.x, phases.y, phases.z);
  for (int i = 0; i < 3; i++) {
    vec3 layer = layers[i];
    vec2 uv = p * layer.x;
    vec2 travel = vec2(0.0, rates[i]);
    if (layer.z > 0.5) {
      uv = uv.yx;
      travel = vec2(rates[i], 0.0);
    }
    vec2 slope = rippleAt(uv - travel) * layer.y;
    if (layer.z > 0.5) {
      slope = slope.yx;
    }
    sum += slope;
  }
  return sum;
}
void main() {
  float stage = STAGE.x;
  vec4 diffuse = COLOR;
  vec2 flow = vFlow;
  float flowLength = length(flow);
  flow = flowLength > 1e-4 ? flow / flowLength : vec2(1.0, 0.0);
  float fromCentre = clamp(abs(vUv.x - 0.5) * 2.0, 0.0, 1.0);
  float gain = 1.0 + GLINT.w * smoothstep(0.55, 1.0, fromCentre);
  float column = getWaterDepth(gl_FragCoord.xy, vWorld).x;
  float band = max(EDGE.x, 1e-4);
  float shallow = 1.0 - clamp(column / band, 0.0, 1.0);
  gain *= 1.0 + EDGE.y * shallow;
  vec2 slope = flowSlope(vUv, PHASES.xyz) * FLOW.z * gain;
  vec2 across = vec2(-flow.y, flow.x);
  vec3 normal = normalize(vec3(across * slope.x + flow * slope.y, 1.0));
  vec4 surface = texture(uSurface, vRiverUv);
  vec4 opacity = texture(uOpacity, vEdgeUv);
  vec4 noise = texture(uNoise, vNoiseUv);
  vec4 sparkle = texture(uSparkle, vSparkleUv + normal.xy * 0.05);
  vec3 rgb = diffuse.rgb * surface.rgb;
  float alpha = diffuse.a * surface.a;
  if (stage >= 1.5) {
    rgb += opacity.rgb;
    alpha *= opacity.a;
  }
  if (stage >= 2.5) {
    rgb += sparkle.rgb * noise.rgb * GLINT.z;
  }
  alpha = clamp(alpha * STAGE.y, 0.0, 1.0);
  if (stage >= 3.5) {
    vec3 view = normalize(uEye - vWorld);
    vec3 toLight = -uSunDirection;
    if (dot(toLight, toLight) > 1e-6) {
      vec3 h = normalize(view + normalize(toLight));
      rgb += uSunColor * pow(max(dot(normal, h), 0.0), max(GLINT.y, 1.0)) * GLINT.x * gain;
    }
    if (FLOW.z > 0.0) {
      alpha *= clamp(column / band, 0.0, 1.0);
    }
  }
  if (REFLECTION.x > 0.5 && stage >= 3.5) {
    vec3 view = normalize(uEye - vWorld);
    vec2 offset = normal.xy * REFLECTION.z;
    vec2 uv = clamp(vec2(1.0 - gl_FragCoord.x / uSceneSize.x - offset.x, gl_FragCoord.y / uSceneSize.y + offset.y), vec2(0.0), vec2(1.0));
    vec3 mirrored = texture(uReflection, uv).rgb;
    float f0 = REFLECTION.w;
    float fresnel = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(normal, view), 0.0, 1.0), 5.0);
    rgb = mix(rgb, mirrored, clamp(fresnel * REFLECTION.y, 0.0, 1.0));
  }
  if (REFRACTION.x >= 0.5) {
    float here = 1.0 / max(gl_FragCoord.w, 1e-9);
    vec3 behind = texture(uSceneColor, refractUv(REFRACTION.x, REFRACTION.y, REFRACTION.z, normal, here)).rgb;
    rgb = mix(behind, rgb, alpha);
    alpha = 1.0;
  }
  if (STAGE.z > 0.5) {
    rgb *= alpha;
  }
  outColor = vec4(rgb, alpha);
}`;

export const SHORE_WAVE_VERTEX = `#version 300 es
layout(location = 0) in vec2 aStart;
layout(location = 1) in vec2 aDirection;
layout(location = 2) in vec2 aCorner;
layout(location = 3) in vec2 aDelayU;
${FRAME_BLOCK}
uniform vec4 uWaveMotion[3];
uniform float uWaveHeight;
out vec2 vUv;
out float vAlpha;
void main() {
  float finalWidth = uWaveMotion[0].x;
  float initialWidth = uWaveMotion[0].y;
  float initialHeight = uWaveMotion[0].z;
  float velocity = uWaveMotion[0].w;
  float timeToReach = uWaveMotion[1].x;
  float frontAcceleration = uWaveMotion[1].y;
  float timeToStop = uWaveMotion[1].z;
  float backAcceleration = uWaveMotion[1].w;
  float timeToCompress = uWaveMotion[2].x;
  float timeToFade = uWaveMotion[2].y;
  float total = uWaveMotion[2].z;
  float elapsed = mod(aDelayU.x + uWaveMotion[2].w, total);
  vec2 side = vec2(aDirection.y, -aDirection.x);
  float frontAt;
  float tailAt;
  float width;
  if (elapsed < timeToReach) {
    float t = elapsed / max(timeToReach, 1.0);
    width = initialWidth + t * (finalWidth - initialWidth);
    frontAt = velocity * elapsed;
    tailAt = frontAt - initialHeight;
    vAlpha = t;
  } else {
    float onBeach = elapsed - timeToReach;
    float beach = velocity * timeToReach;
    float held = timeToStop + timeToCompress;
    width = finalWidth;
    frontAt = beach + velocity * onBeach + 0.5 * frontAcceleration * onBeach * onBeach;
    tailAt = beach - initialHeight + (onBeach > held
      ? 0.5 * backAcceleration * held * held + 0.5 * frontAcceleration * (onBeach - held) * (onBeach - held)
      : 0.5 * backAcceleration * onBeach * onBeach);
    vAlpha = 1.0 - min(max(onBeach - timeToStop, 0.0) / timeToFade, 1.0);
  }
  vec2 xy = aStart + aDirection * mix(tailAt, frontAt, aCorner.y) + side * ((aCorner.x - 0.5) * width);
  vUv = vec2(aDelayU.y, aCorner.y);
  gl_Position = uViewProjection * vec4(xy, uWaveHeight, 1.0);
}`;

export const SHORE_WAVE_FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D uWaveTexture;
in vec2 vUv;
in float vAlpha;
out vec4 outColor;
void main() {
  vec4 texel = texture(uWaveTexture, vUv);
  float alpha = texel.a * clamp(vAlpha, 0.0, 1.0);
  if (alpha <= 0.0) {
    discard;
  }
  outColor = vec4(texel.rgb, alpha);
}`;

export const FLAT_VERTEX = `#version 300 es
layout(location = 0) in vec3 aPosition;
${FRAME_BLOCK}
uniform float uPointSize;
void main() {
  gl_PointSize = uPointSize;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

export const FLAT_FRAGMENT = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
  outColor = uColor;
}`;

export const createProgram = (
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
): WebGLProgram => {
  const program = gl.createProgram();

  if (!program) {
    throw new Error(l10n.t('WebGL could not create a program'));
  }
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(type);

    if (!shader) {
      throw new Error(l10n.t('WebGL could not create a shader'));
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(gl.getShaderInfoLog(shader) ?? l10n.t('A shader did not compile'));
    }
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(program) ?? l10n.t('A program did not link'));
  }
  return program;
};
