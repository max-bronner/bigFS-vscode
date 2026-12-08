import type { MapLight } from '../../formats/map/mapFile';
import { l10n } from '../../core/l10n';

export type Vec3 = [number, number, number];

export interface DirectionalLight {
  direction: Vec3;
  color: Vec3;
}

export interface TerrainRig {
  lights: DirectionalLight[];
  ambient: Vec3;
  sunGain: number;
}

export const TIMES_OF_DAY = [l10n.t('Morning'), l10n.t('Afternoon'), l10n.t('Evening'), l10n.t('Night')] as const;

export const WATER_SET_NAMES = ['MORNING', 'AFTERNOON', 'EVENING', 'NIGHT'] as const;

export const SPECULAR_EXPONENT = 1200;
export const SPECULAR_SCALE = 0.9;
export const FLAT_NORMAL_TEXEL: readonly [number, number, number, number] = [128, 128, 0, 255];

export const CLOUD_REPEAT = 660;
export const CLOUD_SCROLL: readonly [number, number] = [-0.012, -0.018];
export const MACRO_REPEAT = 320;

const finite = (value: number | undefined, fallback: number): number =>
  value !== undefined && Number.isFinite(value) ? value : fallback;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (v: Vec3): Vec3 => {
  const length = Math.hypot(v[0], v[1], v[2]);

  return length > 0 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 0];
};

export const getDefaultTimeOfDay = (stored: number | undefined): number =>
  stored !== undefined && Number.isInteger(stored) && stored >= 1 && stored <= 4 ? stored : 2;

export const getTerrainRig = (lights: readonly MapLight[], overbright: number | undefined): TerrainRig => {
  const gain = Math.max(0, finite(overbright, 1));
  const ambient: Vec3 = [0, 0, 0];
  const rig: DirectionalLight[] = [];

  for (let index = 0; index < 3; index++) {
    const light = lights[index];

    for (let axis = 0; axis < 3; axis++) {
      ambient[axis] += finite(light?.ambient[axis], 0) * gain;
    }
    rig.push({
      direction: [0, 1, 2].map((axis) => finite(light?.direction[axis], 0)) as Vec3,
      color: [0, 1, 2].map((axis) => finite(light?.color[axis], 0) * (index === 0 ? 1 : gain)) as Vec3,
    });
  }
  return { lights: rig, ambient, sunGain: gain };
};

export interface ObjectRig {
  lights: DirectionalLight[];
  ambient: Vec3;
  overbright: number;
}

export interface PartLighting {
  gain: number;
  modulate2x: boolean;
}

export const getObjectRig = (lights: readonly MapLight[], overbright: number | undefined): ObjectRig => {
  const ambient: Vec3 = [0, 0, 0];
  const rig: DirectionalLight[] = [];

  for (let index = 0; index < 3; index++) {
    const light = lights[index];

    for (let axis = 0; axis < 3; axis++) {
      ambient[axis] += finite(light?.ambient[axis], 0);
    }
    rig.push({
      direction: [0, 1, 2].map((axis) => finite(light?.direction[axis], 0)) as Vec3,
      color: [0, 1, 2].map((axis) => finite(light?.color[axis], 0)) as Vec3,
    });
  }
  return { lights: rig, ambient, overbright: Math.max(0, finite(overbright, 1)) };
};

export const getPartLighting = (
  surface: { effectLit: boolean; modulate2x: boolean; modulate2xWithOverbright: boolean },
  rig: Pick<ObjectRig, 'overbright'>,
): PartLighting => ({
  gain: surface.effectLit ? rig.overbright : 1,
  modulate2x: surface.modulate2x || (surface.modulate2xWithOverbright && rig.overbright > 1),
});

export const toTangentFrame = (v: Vec3, n: Vec3): Vec3 => [
  v[0] * n[2] - v[2] * n[0],
  v[1] * n[2] - v[2] * n[1],
  dot(v, n),
];

export const getSunLambert = (
  normal: Vec3,
  toLight: Vec3,
  toEye: Vec3,
  texel: readonly number[],
): [number, number] => {
  const x = texel[0] * 2 - 1;
  const y = texel[1] * 2 - 1;
  const bumped = normalize([x, y, Math.sqrt(Math.max(1 - x * x - y * y, 0))]);
  const light = normalize(toTangentFrame(toLight, normal));
  const half = normalize(
    toTangentFrame([toEye[0] + toLight[0], toEye[1] + toLight[1], toEye[2] + toLight[2]], normal),
  );
  const normalDotLight = dot(bumped, light);
  const normalDotHalf = dot(bumped, half);
  const isLit = normalDotLight > 0 && normalDotHalf > 0;
  const specular = isLit
    ? Math.pow(Math.max(normalDotHalf, 0), SPECULAR_EXPONENT) * texel[2] * SPECULAR_SCALE
    : 0;

  return [Math.max(normalDotLight, 0), specular];
};

export const getSunCloudFactor = (noCloudFactor: readonly number[] | undefined, isCloudDrawn: boolean): Vec3 =>
  [0, 1, 2].map((channel) =>
    isCloudDrawn ? 1 : Math.max(0, finite(noCloudFactor?.[channel], 1)),
  ) as Vec3;

export const shadeTerrain = (
  base: Vec3,
  normal: Vec3,
  toEye: Vec3,
  rig: TerrainRig,
  normalTexel: readonly number[],
  relief: boolean,
  sunFactor: Vec3 = [1, 1, 1],
): Vec3 => {
  const n = normalize(normal);
  const sum: Vec3 = [0, 0, 0];
  let specular: Vec3 = [0, 0, 0];

  rig.lights.forEach((light, index) => {
    if (dot(light.direction, light.direction) <= 0) {
      return;
    }

    const toLight = normalize([-light.direction[0], -light.direction[1], -light.direction[2]]);
    const color = index === 0 ? (light.color.map((channel, axis) => channel * sunFactor[axis]) as Vec3) : light.color;
    let lambert = Math.max(dot(n, toLight), 0);
    let gain = 1;

    if (index === 0) {
      gain = rig.sunGain;
      if (relief) {
        const [sunLambert, lobe] = getSunLambert(n, toLight, toEye, normalTexel);

        lambert = sunLambert;
        specular = color.map((channel) => channel * gain * lobe) as Vec3;
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      sum[axis] += color[axis] * lambert * gain;
    }
  });
  return [0, 1, 2].map(
    (axis) => base[axis] * Math.max(sum[axis] + rig.ambient[axis], 0) + specular[axis],
  ) as Vec3;
};

export const getCloudLayer = (seconds: number, isLoaded: boolean): [number, number, number, number] => {
  const time = finite(seconds, 0);
  const phase = (speed: number) => {
    const value = (speed * time) % 1;

    return value < 0 ? value + 1 : value;
  };

  return [1 / CLOUD_REPEAT, phase(CLOUD_SCROLL[0]), phase(CLOUD_SCROLL[1]), isLoaded ? 1 : 0];
};

export const getMacroTransform = (
  isStretched: boolean,
  extent: readonly [number, number, number, number],
): [number, number, number, number] => {
  const [minX, minY] = extent;
  const sizeX = Math.max(finite(extent[2], 1), 1);
  const sizeY = Math.max(finite(extent[3], 1), 1);

  return isStretched
    ? [1 / sizeX, 1 / sizeY, -finite(minX, 0) / sizeX, -finite(minY, 0) / sizeY]
    : [1 / MACRO_REPEAT, 1 / MACRO_REPEAT, 0, 0];
};
