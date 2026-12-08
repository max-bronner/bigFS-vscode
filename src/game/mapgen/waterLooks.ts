import type { MapStandingWater } from '../../formats/map/mapWater';
import { hashPoint } from './noise';

export type WaterLook = Pick<MapStandingWater, 'uvScrollSpeed' | 'additiveBlend' | 'bumpTexture' | 'skyTexture' | 'fxShader' | 'depthColors'>;

export type WaterLookKind = 'lake' | 'river' | 'stream' | 'sea';

const look = (fxShader: string, depthColors = 'LUTDepthTint.tga', skyTexture = 'SkyEnv.tga', bumpTexture = 'WaterRippleBump.tga'): WaterLook => ({
  uvScrollSpeed: Math.fround(0.06),
  additiveBlend: false,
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
} as const satisfies Record<string, WaterLook>;

export type WaterLookName = keyof typeof WATER_LOOKS;

const FALLBACK_LOOK: WaterLookName = 'moat';

export const pickWaterLook = (seed: number, biomeId: string, kind: WaterLookKind, names: readonly WaterLookName[]): WaterLook => {
  const salt = { lake: 1, river: 2, sea: 3, stream: 4 }[kind];
  const biomeKey = [...biomeId].reduce((key, char) => (key * 31 + char.charCodeAt(0)) | 0, 0);
  const name = names.length ? names[hashPoint(salt, biomeKey, seed ^ 0x3a7e) % names.length] : FALLBACK_LOOK;

  return WATER_LOOKS[name];
};
