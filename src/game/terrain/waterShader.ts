import type { PcaMaterial } from './pcaWater';

export type WaterLook = 'game' | 'viewer';

export interface WaterShaderParams {
  windAngle: number;
  waveAngle: number;
  windSpeed: number;
  waveSpeed: number;
  bumpSpeed: number;
  bumpScale: number;
  bumpUvScale: [number, number];
  waveUvScale: [number, number];
  envUvScale: [number, number];
  dimmingFactor: number;
  reflectionStrength: number;
  reflectionPerturbation: number;
  specularColor: [number, number, number];
  specularExponent: number;
}

export interface WaterMaterial {
  params: WaterShaderParams | undefined;
  envTexture: string | undefined;
  bumpTexture: string | undefined;
  waveTexture: string | undefined;
  diffuse: [number, number, number, number] | undefined;
  pca?: PcaMaterial;
}

export interface WaterTransparency {
  depth: number;
  minOpacity: number;
  mapDepth: number | undefined;
  mapAlpha: number | undefined;
}

export interface WaterSkySet {
  name: string;
  texture: string | undefined;
  tint: number;
  travel: number;
  repeat: number;
  diffuse: [number, number, number, number];
}

export const WATER_UV_BASE = 600;
export const WATER_TINT: readonly [number, number, number, number] = [0.24, 0.42, 0.52, 0.66];
const FRESNEL_F0 = 0.02;
const UNIT_SLOPE = 0.05;
const BUMP_SLOPE = 0.6;
const DRIFT_SPEED_CAP = 40;
const DRIFT_RATE_CAP = 0.02;
const REFLECTION_FLOOR = 0.5;
const PLANAR_PERTURBATION = 0.06;
const REFRACTION_SCALE = 8;
const REFRACTION_FALLOFF = 400;
const SPECULAR_GAIN = 8;
const FOAM_BAND = 4;
const CREST_THRESHOLD = 0.15;
const FOAM_GAIN = 3;
const RIPPLE_DETAIL = 1;
const RIPPLE_REPEAT = 140;
const RIPPLE_LOD_BIAS = -1;
const REFLECTION_BLUR = 0.012;
const RIPPLE_LIGHT = 0.2;
const TRANSPARENT_DEPTH = 3;
const SKY_PLANE_TINT = 200 / 255;
const SKY_CLOUD_TRAVEL = 2;
const SKY_CLOUD_REPEAT = 320;

const finite = (value: number | undefined, fallback: number): number =>
  value !== undefined && Number.isFinite(value) ? value : fallback;

export const getDefaultWaterParams = (): WaterShaderParams => ({
  windAngle: 0,
  waveAngle: 0,
  windSpeed: 0,
  waveSpeed: 0,
  bumpSpeed: 0,
  bumpScale: 1,
  bumpUvScale: [1, 1],
  waveUvScale: [1, 1],
  envUvScale: [1, 1],
  dimmingFactor: 1,
  reflectionStrength: 0,
  reflectionPerturbation: 0.02,
  specularColor: [1, 1, 1],
  specularExponent: 50,
});

const FLOAT_PROPERTIES: Record<string, keyof WaterShaderParams> = {
  windangle: 'windAngle',
  waveangle: 'waveAngle',
  windspeed: 'windSpeed',
  wavespeed: 'waveSpeed',
  bumpspeed: 'bumpSpeed',
  bumpscale: 'bumpScale',
  dimmingfactor: 'dimmingFactor',
  reflectionstrength: 'reflectionStrength',
  reflectionperturbation: 'reflectionPerturbation',
  specularexponent: 'specularExponent',
};

const UV_PROPERTIES: Record<string, 'bumpUvScale' | 'waveUvScale' | 'envUvScale'> = {
  bumpuvscale: 'bumpUvScale',
  waveuvscale: 'waveUvScale',
  envuvscale: 'envUvScale',
};

const TEXTURE_PROPERTIES: Record<string, 'envTexture' | 'bumpTexture' | 'waveTexture'> = {
  waterenvtexture: 'envTexture',
  waterbumptexture: 'bumpTexture',
  wavetexture: 'waveTexture',
};

const isFiniteList = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length >= length && value.slice(0, length).every(Number.isFinite);

export const readWaterMaterial = (
  materials: readonly ReadonlyMap<string, string | number | boolean | number[]>[],
): WaterMaterial => {
  const params = getDefaultWaterParams();
  const out: WaterMaterial = {
    params: undefined,
    envTexture: undefined,
    bumpTexture: undefined,
    waveTexture: undefined,
    diffuse: undefined,
  };
  let isSeen = false;

  for (const properties of materials) {
    for (const [rawName, value] of properties) {
      const name = rawName.toLowerCase();
      const float = FLOAT_PROPERTIES[name];
      const uv = UV_PROPERTIES[name];
      const texture = TEXTURE_PROPERTIES[name];

      if (float && typeof value === 'number' && Number.isFinite(value)) {
        (params[float] as number) = value;
        isSeen = true;
      } else if (uv && isFiniteList(value, 2)) {
        params[uv] = [value[0], value[1]];
        isSeen = true;
      } else if (name === 'materialcolordiffuse' && isFiniteList(value, 4)) {
        out.diffuse ??= [value[0], value[1], value[2], value[3]];
      } else if (name === 'specularcolor' && isFiniteList(value, 3)) {
        params.specularColor = [value[0], value[1], value[2]];
        isSeen = true;
      } else if (texture && typeof value === 'string' && value && value.toLowerCase() !== 'none') {
        out[texture] ??= value;
      }
    }
  }
  out.params = isSeen ? params : undefined;
  return out;
};

export interface WaterMotion {
  rotations: [number, number, number, number];
  bumpOffsets: [number, number, number, number];
  waveOffsets: [number, number, number, number];
}

const wrapAngle = (angle: number): number => {
  if (!Number.isFinite(angle)) {
    return 0;
  }

  const turns = angle / (2 * Math.PI) + 0.5;

  return (turns - Math.floor(turns)) * 2 * Math.PI - Math.PI;
};

export const getWaterMotion = (params: WaterShaderParams, seconds: number, isCapped = true): WaterMotion => {
  const scale = Math.abs(finite(params.bumpUvScale[0] * params.bumpScale, 1));
  const rate = Math.abs(finite((params.windSpeed + params.bumpSpeed) * scale, 0));
  const time = !isCapped || rate <= DRIFT_RATE_CAP ? seconds : finite(seconds * (DRIFT_RATE_CAP / rate), seconds);
  const half = Number.isFinite(params.waveAngle) ? params.waveAngle / 2 : 0;
  const a1 = wrapAngle(params.windAngle - half);
  const a2 = wrapAngle(params.windAngle + half);
  const travel = (layer: number) => {
    const distance = finite((params.windSpeed + layer) * time, 0);
    const limit = (DRIFT_SPEED_CAP / WATER_UV_BASE) * Math.abs(time);

    return !isCapped || time === 0 || !Number.isFinite(time) ? distance : Math.min(Math.max(distance, -limit), limit);
  };
  const bump = travel(params.bumpSpeed);
  const wave = travel(params.waveSpeed);
  const [c1, s1, c2, s2] = [Math.cos(a1), Math.sin(a1), Math.cos(a2), Math.sin(a2)];

  return {
    rotations: [c1, s1, c2, s2],
    bumpOffsets: [bump * c1, bump * s1, bump * c2, bump * s2],
    waveOffsets: [wave * c1, wave * s1, wave * c2, wave * s2],
  };
};

export const getDefaultWaterTransparency = (): WaterTransparency => ({
  depth: TRANSPARENT_DEPTH,
  minOpacity: 1,
  mapDepth: undefined,
  mapAlpha: undefined,
});

export const getTransparentDepth = (transparency: WaterTransparency): number => {
  const product = transparency.mapDepth ?? transparency.depth * transparency.minOpacity;

  return Number.isFinite(product) && product > 0 ? product : 0;
};

export const getMaxWaterAlpha = (transparency: WaterTransparency, materialAlpha: number): number => {
  const material = finite(materialAlpha, 1);

  return transparency.mapAlpha !== undefined && Number.isFinite(transparency.mapAlpha)
    ? Math.min(material, transparency.mapAlpha)
    : material;
};

const readColor = (text: string, fallback: [number, number, number, number]): [number, number, number, number] => {
  const out = [...fallback] as [number, number, number, number];

  for (const part of text.split(/\s+/)) {
    const match = /^([rgba]):(\S+)$/i.exec(part);
    const value = match ? Number(match[2]) : Number.NaN;

    if (match && Number.isFinite(value)) {
      out['rgba'.indexOf(match[1].toLowerCase())] = Math.min(Math.max(value / 255, 0), 1);
    }
  }
  return out;
};

export interface WaterIni {
  sets: Map<string, WaterSkySet>;
  transparency: WaterTransparency;
}

export const parseWaterIni = (text: string): WaterIni => {
  const sets = new Map<string, WaterSkySet>();
  const transparency = getDefaultWaterTransparency();
  let set: WaterSkySet | undefined;
  let isInTransparency = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim();

    if (!line) {
      continue;
    }
    if (!set && !isInTransparency) {
      const header = /^WaterSet\s+(\S+)/i.exec(line);

      if (header) {
        set = {
          name: header[1],
          texture: undefined,
          tint: SKY_PLANE_TINT,
          travel: SKY_CLOUD_TRAVEL,
          repeat: SKY_CLOUD_REPEAT,
          diffuse: [1, 1, 1, 1],
        };
      } else if (/^WaterTransparency$/i.test(line)) {
        isInTransparency = true;
      }
      continue;
    }
    if (/^End$/i.test(line)) {
      if (set && !sets.has(set.name.toUpperCase())) {
        sets.set(set.name.toUpperCase(), set);
      }
      set = undefined;
      isInTransparency = false;
      continue;
    }

    const equals = line.indexOf('=');

    if (equals < 0) {
      continue;
    }

    const key = line.slice(0, equals).trim().toLowerCase();
    const value = line.slice(equals + 1).trim();
    const number = Number(value.split(/\s+/)[0]);

    if (isInTransparency) {
      if (Number.isFinite(number) && key === 'transparentwaterdepth') {
        transparency.depth = number;
      } else if (Number.isFinite(number) && key === 'transparentwaterminopacity') {
        transparency.minOpacity = number;
      }
    } else if (set) {
      if (key === 'skytexture' && value) {
        set.texture = value;
      } else if (key === 'vertex00color') {
        set.tint = readColor(value, [set.tint, set.tint, set.tint, 1])[0];
      } else if (key === 'diffusecolor') {
        set.diffuse = readColor(value, set.diffuse);
      } else if (key === 'uscrollperms' && Number.isFinite(number)) {
        set.travel = number * 1000;
      } else if (key === 'skytexelsperunit' && Number.isFinite(number) && number > 0) {
        set.repeat = 256 / number;
      }
    }
  }
  return { sets, transparency };
};

export const getWaterSkySet = (water: WaterIni | undefined, name: string): WaterSkySet =>
  water?.sets.get(name.toUpperCase()) ?? {
    name,
    texture: undefined,
    tint: SKY_PLANE_TINT,
    travel: SKY_CLOUD_TRAVEL,
    repeat: SKY_CLOUD_REPEAT,
    diffuse: [1, 1, 1, 1],
  };

export interface WaterBodyLook {
  look: WaterLook;
  hasEnvironment: boolean;
  hasMirror: boolean;
  additive: boolean;
  isFromMaterial: boolean;
  color: readonly [number, number, number, number];
  transparency: WaterTransparency;
}

export const WATER_UNIFORM_ROWS = [
  'rotations',
  'bumpOffsets',
  'waveOffsets',
  'uvScales',
  'env',
  'terms',
  'reflection',
  'depthTerms',
  'body',
  'refraction',
  'surface',
  'planar',
  'specular',
  'highlights',
  'ripple',
  'rippleOffsets',
  'rippleLight',
] as const;

export type WaterUniforms = Record<(typeof WATER_UNIFORM_ROWS)[number], [number, number, number, number]>;

const getRippleOffsets = (params: WaterShaderParams, seconds: number): [number, number, number, number] => {
  const half = Number.isFinite(params.waveAngle) ? params.waveAngle / 2 : 0;
  const a1 = wrapAngle(params.windAngle - half);
  const a2 = wrapAngle(params.windAngle + half);
  const scale = Math.abs(finite(params.bumpUvScale[0] * params.bumpScale, 1));
  const rate = Math.min(Math.abs(finite((params.windSpeed + params.bumpSpeed) * scale, 0)), DRIFT_RATE_CAP);
  const coarse = finite(rate * RIPPLE_REPEAT * seconds, 0);
  const fine = finite(rate * (RIPPLE_REPEAT / 3.17) * seconds, 0);

  return [coarse * Math.cos(a1), coarse * Math.sin(a1), fine * Math.cos(a2), fine * Math.sin(a2)];
};

export const getWaterUniforms = (
  params: WaterShaderParams,
  body: WaterBodyLook,
  seconds: number,
): WaterUniforms => {
  const isGame = body.look === 'game';
  const motion = getWaterMotion(params, seconds, !isGame);
  const reflects = body.hasEnvironment;
  const reflection = !reflects ? 0 : isGame ? 2 : 1;
  const deepAlpha = getMaxWaterAlpha(body.transparency, 1);
  const maxAlpha = isGame && body.isFromMaterial
    ? Math.min(Math.max(finite(deepAlpha, 1), 0), 1)
    : getMaxWaterAlpha(body.transparency, body.color[3]);
  const isUniformColour = isGame && body.isFromMaterial;
  const specularGain = SPECULAR_GAIN;

  return {
    rotations: motion.rotations,
    bumpOffsets: motion.bumpOffsets,
    waveOffsets: motion.waveOffsets,
    uvScales: [
      params.bumpUvScale[0] * params.bumpScale,
      params.bumpUvScale[1] * params.bumpScale,
      params.waveUvScale[0],
      params.waveUvScale[1],
    ],
    env: [params.envUvScale[0], params.envUvScale[1], 0, 0],
    terms: [params.dimmingFactor, 2, UNIT_SLOPE, 0],
    reflection: [
      finite(params.reflectionStrength, 0),
      FRESNEL_F0,
      reflection,
      REFLECTION_FLOOR,
    ],
    depthTerms: [1, getTransparentDepth(body.transparency), maxAlpha, body.additive && !isUniformColour ? 1 : 0],
    body: [body.color[0], body.color[1], body.color[2], isUniformColour ? 1 : 0],
    refraction: [
      isGame || body.additive ? 0 : 1,
      finite(params.reflectionPerturbation, 0.02) * REFRACTION_SCALE,
      REFRACTION_FALLOFF,
      0,
    ],
    surface: [isGame ? 0 : 1, BUMP_SLOPE, 0, 0],
    planar: [reflects && body.hasMirror ? 1 : 0, PLANAR_PERTURBATION, isGame ? 0 : 1, 0],
    specular: [
      finite(params.specularColor[0], 1) * specularGain,
      finite(params.specularColor[1], 1) * specularGain,
      finite(params.specularColor[2], 1) * specularGain,
      finite(params.specularExponent, 50),
    ],
    highlights: [isGame ? 0 : 4, FOAM_BAND, CREST_THRESHOLD, FOAM_GAIN],
    ripple: isGame ? [0, RIPPLE_REPEAT, 0, 0] : [RIPPLE_DETAIL, RIPPLE_REPEAT, RIPPLE_LOD_BIAS, REFLECTION_BLUR],
    rippleOffsets: getRippleOffsets(params, seconds),
    rippleLight: [isGame ? 0 : RIPPLE_LIGHT, 0, 0, 0],
  };
};
