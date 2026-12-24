import { l10n } from '../../core/l10n';
import { cross, normalize, subtract } from '../../core/vec3';
import type { ParticleDef, Range, Vec3, Volume } from '../../formats/particles/particleDef';

export const SPEED_FRAMES = 10;

export interface VolumeHandle {
  id: string;
  names: readonly string[];
  format: 'number' | 'range' | 'coord';
  kind: 'size' | 'point' | 'speed';
  at: Vec3;
  axis?: Vec3;
  factor: number;
  part: number;
  values: number[];
  label: string;
}

const AXES: readonly Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const AXIS_NAMES = ['X', 'Y', 'Z'];
const DIAGONAL = Math.SQRT1_2;

const addVec3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scaleBy = (v: Vec3, by: number): Vec3 => [v[0] * by, v[1] * by, v[2] * by];

const sizeHandle = (
  id: string,
  names: readonly string[],
  base: Vec3,
  axis: Vec3,
  value: number,
  label: string,
  factor = 1,
): VolumeHandle => ({ id, names, format: 'number', kind: 'size', at: addVec3(base, scaleBy(axis, value / factor)), axis, factor, part: 0, values: [value], label });

const pointHandle = (id: string, names: readonly string[], at: Vec3, label: string): VolumeHandle => ({
  id,
  names,
  format: 'coord',
  kind: 'point',
  at,
  factor: 1,
  part: 0,
  values: [...at],
  label,
});

export const listShapeHandles = (volume: Volume): VolumeHandle[] => {
  switch (volume.type) {
    case 'line':
      return [
        pointHandle('start', ['StartPoint', 'VolLineStart'], volume.start, l10n.t('start')),
        pointHandle('end', ['EndPoint', 'VolLineEnd'], volume.end, l10n.t('end')),
      ];
    case 'box':
      return AXES.map((axis, at) => ({
        id: `half${AXIS_NAMES[at]}`,
        names: ['HalfSize', 'VolBoxHalfSize'],
        format: 'coord',
        kind: 'size',
        at: scaleBy(axis, volume.halfSize[at]),
        axis,
        factor: 1,
        part: at,
        values: [...volume.halfSize],
        label: l10n.t('half {0}', AXIS_NAMES[at]),
      }));
    case 'sphere':
      return [
        sizeHandle('radiusX', ['Radius', 'VolSphereRadius'], [0, 0, 0], [1, 0, 0], volume.radius, l10n.t('radius')),
        sizeHandle('radiusY', ['Radius', 'VolSphereRadius'], [0, 0, 0], [0, -1, 0], volume.radius, l10n.t('radius')),
      ];
    case 'cylinder': {
      const radius = ['Radius', 'VolCylinderRadius'];
      const length = ['Length', 'VolCylinderLength'];

      return [
        sizeHandle('radiusX', radius, volume.offset, [1, 0, 0], volume.radius, l10n.t('radius')),
        sizeHandle('radiusY', radius, volume.offset, [0, -1, 0], volume.radius, l10n.t('radius')),
        sizeHandle('top', length, volume.offset, [0, 0, 1], volume.length, l10n.t('length'), 2),
        sizeHandle('bottom', length, volume.offset, [0, 0, -1], volume.length, l10n.t('length'), 2),
        pointHandle('offset', ['Offset'], volume.offset, l10n.t('offset')),
      ];
    }
    default:
      return [];
  }
};

const getCentre = (volume: Volume): Vec3 =>
  volume.type === 'cylinder' ? volume.offset : volume.type === 'line' ? scaleBy(addVec3(volume.start, volume.end), 0.5) : [0, 0, 0];

const speedHandles = (id: string, names: readonly string[], base: Vec3, axis: Vec3, range: Range, label: string): VolumeHandle[] =>
  [range.low, range.high].map((value, part) => ({
    id: `${id}${part}`,
    names,
    format: 'range',
    kind: 'speed',
    at: addVec3(base, scaleBy(axis, value * SPEED_FRAMES)),
    axis,
    factor: 1 / SPEED_FRAMES,
    part,
    values: [range.low, range.high],
    label: part ? l10n.t('{0} high', label) : l10n.t('{0} low', label),
  }));

export const listVelocityHandles = ({ volume, velocity }: Pick<ParticleDef, 'volume' | 'velocity'>): VolumeHandle[] => {
  const base = getCentre(volume);

  switch (velocity.type) {
    case 'ortho':
      return (['x', 'y', 'z'] as const).flatMap((axis, at) =>
        speedHandles(axis, [AXIS_NAMES[at], `VelOrtho${AXIS_NAMES[at]}`], base, AXES[at], velocity[axis], l10n.t('speed {0}', AXIS_NAMES[at])),
      );
    case 'spherical':
      return speedHandles('speed', ['Speed', 'VelSpherical'], base, [0, -DIAGONAL, DIAGONAL], velocity.speed, l10n.t('speed'));
    case 'hemispherical':
      return speedHandles('speed', ['Speed', 'VelHemispherical'], base, [0, -DIAGONAL, DIAGONAL], velocity.speed, l10n.t('speed'));
    case 'cylindrical':
      return [
        ...speedHandles('radial', ['Radial', 'VelCylindricalRadial'], base, [-1, 0, 0], velocity.radial, l10n.t('radial speed')),
        ...speedHandles('normal', ['Normal', 'VelCylindricalNormal'], base, [0, 0, 1], velocity.normal, l10n.t('normal speed')),
      ];
    case 'outward': {
      const along = volume.type === 'line' ? normalize(subtract(volume.end, volume.start)) : undefined;
      const side = along && normalize(cross(along, [0, 0, 1]));
      const out: Vec3 = side ?? [DIAGONAL, -DIAGONAL, 0];
      const up: Vec3 = side ? normalize(cross(side, along!)) : [0, 0, 1];

      return [
        ...speedHandles('outward', ['Speed', 'VelOutward'], base, out, velocity.speed, l10n.t('outward speed')),
        ...(volume.type === 'cylinder' || volume.type === 'line'
          ? speedHandles('other', ['OtherSpeed', 'VelOutwardOther'], base, up, velocity.otherSpeed, l10n.t('other speed'))
          : []),
      ];
    }
  }
};

const round = (value: number) => Math.round(value * 100) / 100;

export const dragHandle = (handle: VolumeHandle, moved: number | Vec3): number[] => {
  if (typeof moved !== 'number') {
    return handle.values.map((value, at) => round(value + moved[at]));
  }

  const next = [...handle.values];
  let value = next[handle.part] + moved * handle.factor;

  if (handle.kind === 'size') {
    value = Math.max(0, value);
  } else if (handle.format === 'range' && handle.values[0] <= handle.values[1]) {
    value = handle.part ? Math.max(value, next[0]) : Math.min(value, next[1]);
  }
  next[handle.part] = round(value);
  return next;
};

export const projectPoint = (matrix: Float32Array, p: Vec3, width: number, height: number): [number, number] | undefined => {
  const x = matrix[0] * p[0] + matrix[4] * p[1] + matrix[8] * p[2] + matrix[12];
  const y = matrix[1] * p[0] + matrix[5] * p[1] + matrix[9] * p[2] + matrix[13];
  const w = matrix[3] * p[0] + matrix[7] * p[1] + matrix[11] * p[2] + matrix[15];

  if (w <= 0.001) {
    return undefined;
  }
  return [((x / w + 1) / 2) * width, ((1 - y / w) / 2) * height];
};

export const spreadPoints = (points: readonly { at: [number, number]; way: [number, number] }[], gap: number): [number, number][] => {
  const placed: [number, number][] = [];

  for (const { at, way } of points) {
    const length = Math.hypot(way[0], way[1]);
    const [dx, dy] = length > 1e-3 ? [way[0] / length, way[1] / length] : [DIAGONAL, DIAGONAL];
    let spot: [number, number] = [...at];

    for (let step = 1; step <= points.length && placed.some((each) => Math.hypot(each[0] - spot[0], each[1] - spot[1]) < gap); step++) {
      spot = [at[0] + dx * gap * step, at[1] + dy * gap * step];
    }
    placed.push(spot);
  }
  return placed;
};
