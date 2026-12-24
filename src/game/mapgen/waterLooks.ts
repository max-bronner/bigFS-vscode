import type { MapStandingWater } from '../../formats/map/mapWater';
import { hashPoint } from './noise';

export type WaterLook = Pick<MapStandingWater, 'uvScrollSpeed' | 'additiveBlend' | 'bumpTexture' | 'skyTexture' | 'fxShader' | 'depthColors'>;

export type WaterLookKind = 'lake' | 'river' | 'stream' | 'sea';

const look = (fxShader: string, depthColors = 'LUTDepthTint.tga', skyTexture = 'SkyEnv.tga', bumpTexture = 'WaterRippleBump.tga', additiveBlend = false): WaterLook => ({
  uvScrollSpeed: Math.fround(0.06),
  additiveBlend,
  bumpTexture,
  skyTexture,
  fxShader,
  depthColors,
});

export const WATER_LOOKS = {
  pond: look('wtr_Riv_pond.W3D'),
  blueRiver: look('wtr_Riv01.W3D'),
  brook: look('wtr_Riv03.W3D'),
  arnor: look('Wtr_Arnor.W3D'),
  gondor: look('Wtr_Gondor.W3D'),
  celduin: look('Wtr_Celduin.W3D'),
  fangorn: look('WaterPlanePCA.W3D'),
  ironHills: look('Wtr_IronHills.W3D'),
  forlindon: look('Wtr_Forlindon.W3D', 'LUTDepthTint.tga', 'SkyEnv4.tga'),
  gapOfRohan: look('Wtr_GapOfRohan.W3D'),
  argonath: look('Wtr_Argonath.W3D', 'LUTDepthTint.tga', 'SkyEnv4.tga'),
  mirkwood: look('Wtr_Mirkwood.W3D', 'LUTMirkwood.tga'),
  mirkwoodRiver: look('Wtr_MirkwoodRv.W3D', 'LUTMirkwood.tga'),
  marsh: look('Wtr_Ettenmoors.W3D', 'LUTDepthTint.tga', 'SkyEnv6.tga', 'WaterMarshBump.tga'),
  moat: look('Wtr_Moat.W3D'),
  morgul: look('Wtr_MMorgul.W3D', 'LUTMirkwood.tga', 'SkyEnv7.tga'),
  mordor: look('Wtr_Ettenmoors.W3D'),
  gondorSea: look('Wtr_Gondor.W3D', 'LUTDepthTint.tga', 'SkyEnv4.tga', 'WaterRippleBump1.tga'),
  harlindonSea: look('WaterPlanePCA.W3D', 'WtrDepth_Harlindon.tga', 'SkyEnv.tga', 'WaterRippleBump1.tga', true),
} as const satisfies Record<string, WaterLook>;

export type WaterLookName = keyof typeof WATER_LOOKS;

const FALLBACK_LOOK: WaterLookName = 'moat';

export const pickWaterLook = (seed: number, biomeId: string, kind: WaterLookKind, names: readonly WaterLookName[]): WaterLook => {
  const salt = { lake: 1, river: 2, sea: 3, stream: 4 }[kind];
  const biomeKey = [...biomeId].reduce((key, char) => (key * 31 + char.charCodeAt(0)) | 0, 0);
  const name = names.length ? names[hashPoint(salt, biomeKey, seed ^ 0x3a7e) % names.length] : FALLBACK_LOOK;

  return WATER_LOOKS[name];
};

const FLOW_WIDTHS: readonly [number, number] = [50, 260];
const FLOW_SPEEDS: readonly [number, number] = [0.15, 0.04];

const HIGH_WATER_RISE = 150;
const HIGH_WATER_GAIN = 0.5;

const LAKE_SPEEDS: readonly [number, number] = [0.025, 0.045];
const SEA_SPEED = 0.06;

export const getFlowSpeed = (kind: WaterLookKind, width: number, rise: number, share: number): number => {
  if (kind === 'sea') {
    return Math.fround(SEA_SPEED);
  }
  if (kind === 'lake') {
    return Math.fround(LAKE_SPEEDS[0] + (LAKE_SPEEDS[1] - LAKE_SPEEDS[0]) * share);
  }
  const widening = Math.min(1, Math.max(0, (width - FLOW_WIDTHS[0]) / (FLOW_WIDTHS[1] - FLOW_WIDTHS[0])));
  const speed = FLOW_SPEEDS[0] + (FLOW_SPEEDS[1] - FLOW_SPEEDS[0]) * widening;
  const height = 1 + HIGH_WATER_GAIN * Math.min(1, Math.max(0, rise / HIGH_WATER_RISE));

  return Math.fround(speed * height * (0.85 + 0.3 * share));
};
