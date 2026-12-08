import type { DictValue } from '../../formats/map/mapFile';
import type { TerrainSource } from './terrainChunk';
import type { Vec3 } from './terrainLighting';
import { getSurfaceHeight, getSurfaceNormal } from './terrainSurface';

export const ALIGN_KEY = 'alignToTerrain';
export const PROTOTYPE_SCALE_KEY = 'objectPrototypeScale';

export interface PlacedObjectSource {
  x: number;
  y: number;
  z: number;
  angle: number;
  properties: readonly { key: string; value: DictValue }[];
}

export interface ObjectPlacement {
  transform: Float32Array;
  position: Vec3;
  ground: number | undefined;
}

export const getFacing = (angle: number): Vec3 =>
  Number.isFinite(angle) ? [Math.cos(angle), Math.sin(angle), 0] : [1, 0, 0];

const readProperty = (object: PlacedObjectSource, key: string) =>
  object.properties.find((entry) => entry.key === key)?.value;

export const getPrototypeScale = (object: PlacedObjectSource): number => {
  const value = readProperty(object, PROTOTYPE_SCALE_KEY);

  return value?.type === 'real' && Number.isFinite(value.value) && value.value > 0 ? value.value : 1;
};

export const isAlignedToTerrain = (object: PlacedObjectSource): boolean => {
  const value = readProperty(object, ALIGN_KEY);

  return value?.type === 'bool' && value.value;
};

const normalize = (v: Vec3): Vec3 | undefined => {
  const length = Math.hypot(v[0], v[1], v[2]);

  return length > 0 && Number.isFinite(length) ? [v[0] / length, v[1] / length, v[2] / length] : undefined;
};
const reject = (v: Vec3, axis: Vec3): Vec3 => {
  const along = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];

  return [v[0] - axis[0] * along, v[1] - axis[1] * along, v[2] - axis[2] * along];
};

export const buildPlacementTransform = (position: Vec3, forward: Vec3, up: Vec3, scale = 1): Float32Array => {
  const upright = normalize(up) ?? [0, 0, 1];
  const fallback: Vec3 = Math.abs(upright[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const front = normalize(reject(forward, upright)) ?? normalize(reject(fallback, upright)) ?? [1, 0, 0];
  const left: Vec3 = [
    upright[1] * front[2] - upright[2] * front[1],
    upright[2] * front[0] - upright[0] * front[2],
    upright[0] * front[1] - upright[1] * front[0],
  ];

  return Float32Array.from([
    ...front.map((value) => value * scale),
    0,
    ...left.map((value) => value * scale),
    0,
    ...upright.map((value) => value * scale),
    0,
    ...position,
    1,
  ]);
};

export const placeObject = (
  source: Pick<TerrainSource, 'width' | 'height' | 'border' | 'samples' | 'verticalScale'>,
  object: PlacedObjectSource,
  anchor: readonly [number, number] | undefined,
): ObjectPlacement => {
  const facing = getFacing(object.angle);
  const [anchorX, anchorY] = anchor && anchor.every(Number.isFinite) ? anchor : [0, 0];
  const x = object.x + anchorX * facing[0] - anchorY * facing[1];
  const y = object.y + anchorX * facing[1] + anchorY * facing[0];
  const ground = getSurfaceHeight(source, x, y);
  const offset = Number.isFinite(object.z) ? object.z : 0;
  const position: Vec3 = [x, y, (ground ?? 0) + offset];
  const up: Vec3 = isAlignedToTerrain(object) ? (getSurfaceNormal(source, x, y) ?? [0, 0, 1]) : [0, 0, 1];

  return {
    transform: buildPlacementTransform(position, facing, up, getPrototypeScale(object)),
    position,
    ground,
  };
};
