import type { MapStandingWave } from '../../formats/map/mapWater';
import { getPcaBasisFrame, type PcaBasis, PCA_BASIS_VECTORS } from './pcaBasis';
import { triangulatePolygon } from './triangulatePolygon';

type Point = [number, number];
type Vec4 = [number, number, number, number];

export interface PcaMaterial {
  gerstner: [Vec4, Vec4, Vec4];
  bumpUvScale: Point;
  waveUvScale: Point;
  coefficientTextures: [string | undefined, string | undefined, string | undefined];
  noiseTexture: string | undefined;
  frothTexture: string | undefined;
  basis: PcaBasis | undefined;
  basisProblem?: string;
}

const PCA_TECHNIQUES = new Set([5, 6, 7, 8]);
const WATER_EFFECT = 'watershader.fx';
const DEFAULT_GERSTNER: [Vec4, Vec4, Vec4] = [
  [1, 0.1, 0.1, 0.5],
  [1e-5, 1e-5, 1e-5, 1e-5],
  [1e-5, 1e-5, 1e-5, 1e-5],
];
const DEFAULT_BUMP_UV_SCALE: Point = [1.5, 3];
const DEFAULT_WAVE_UV_SCALE: Point = [0.01, 0.0075];
const AMPLITUDE_SCALE = 0.075;
const STEEPNESS_SCALE = 0.33;
const HORIZONTAL_SCALE = 0.75;
const FAN = 0.4;
const JITTER: [number, number, number] = [0.0005, 0.0003, 0.0003];
const SHORE_FLOOR = 0.125;
const SHALLOW_DEPTH = 15;
const SHALLOW_RANGE = 30;
const CREST_START = 0.2;
const CREST_RANGE = 3.8;
const OPACITY_DEPTH = 10;
const CLOSED_DEPTH_LIMIT = 40;
const SEAWARD_PROBE = 60;
const OFF_MAP_BED = -1e4;

export const PCA_GRID_CELL = 20;
export const MAX_GRID_CELLS_PER_AXIS = 512;
export const MAX_GRID_CELLS = 160_000;
export const PCA_VERTEX_FLOATS = 10;

const finite = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const isList = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length >= length && value.slice(0, length).every(Number.isFinite);

export interface FxMaterialSource {
  shaderName: string;
  technique?: number;
  properties: ReadonlyMap<string, string | number | boolean | number[]>;
}

export const readPcaMaterial = (materials: readonly FxMaterialSource[]): PcaMaterial | undefined => {
  const [first] = materials;

  if (!first || first.shaderName.toLowerCase() !== WATER_EFFECT || !PCA_TECHNIQUES.has(first.technique ?? -1)) {
    return undefined;
  }

  const values = new Map<string, string | number | boolean | number[]>();

  for (const { properties } of materials) {
    for (const [name, value] of properties) {
      if (!values.has(name.toLowerCase())) {
        values.set(name.toLowerCase(), value);
      }
    }
  }

  const vector = (name: string, fallback: Vec4): Vec4 => {
    const value = values.get(name);

    return isList(value, 4) ? [value[0], value[1], value[2], value[3]] : fallback;
  };
  const pair = (name: string, fallback: Point): Point => {
    const value = values.get(name);

    return isList(value, 2) ? [value[0], value[1]] : fallback;
  };
  const texture = (name: string) => {
    const value = values.get(name);

    return typeof value === 'string' && value && value.toLowerCase() !== 'none' ? value : undefined;
  };

  return {
    gerstner: [
      vector('gwampfreqphasesteepness1', DEFAULT_GERSTNER[0]),
      vector('gwampfreqphasesteepness2', DEFAULT_GERSTNER[1]),
      vector('gwampfreqphasesteepness3', DEFAULT_GERSTNER[2]),
    ],
    bumpUvScale: pair('pcabumpuvscale', DEFAULT_BUMP_UV_SCALE),
    waveUvScale: pair('pcawaveuvscale', DEFAULT_WAVE_UV_SCALE),
    coefficientTextures: [texture('waterpcatexture1'), texture('waterpcatexture2'), texture('waterpcatexture3')],
    noiseTexture: texture('pcanoisetexture'),
    frothTexture: texture('pcafrothtexture'),
    basis: undefined,
  };
};

export const getPcaBasisPath = (material: PcaMaterial): string | undefined => {
  const name = material.coefficientTextures[0];

  return name ? `art/textures/${name.replace(/\.[^./\\]*$/, '')}.basis` : undefined;
};

export interface GerstnerWave {
  amplitude: number;
  frequency: number;
  rate: number;
  steepness: number;
}

export const getGerstnerWaves = (material: PcaMaterial): GerstnerWave[] =>
  material.gerstner.map(([amplitude, frequency, rate, steepness]) => ({
    amplitude: finite(amplitude, 0) * AMPLITUDE_SCALE,
    frequency: finite(frequency, 0),
    rate: finite(rate, 0),
    steepness: finite(steepness, 0) * STEEPNESS_SCALE,
  }));

const UNBOUNDED_REACH = 1000;

export const getGerstnerReach = (material: PcaMaterial): [number, number] => {
  let across = 0;
  let up = 0;

  for (const wave of getGerstnerWaves(material)) {
    up += Math.abs(wave.amplitude);
    if (wave.steepness !== 0) {
      across += wave.frequency > 0 ? (HORIZONTAL_SCALE * Math.abs(wave.steepness)) / wave.frequency : UNBOUNDED_REACH;
    }
  }
  return [Math.min(across * 2, UNBOUNDED_REACH), Math.min(up * 2, UNBOUNDED_REACH)];
};

const wrapAngle = (angle: number): number => {
  const turns = angle / (2 * Math.PI) + 0.5;

  return (turns - Math.floor(turns)) * 2 * Math.PI - Math.PI;
};

export interface PcaGate {
  reference: Point;
  direction: Point;
  depthLimit: number;
  radius: number;
}

export interface PcaWaveLine {
  points: Point[];
  seaward: Point;
  radius: number;
  depthLimit: number;
}

export const listPcaWaveLines = (
  waves: readonly MapStandingWave[],
  bed: (x: number, y: number) => number | undefined,
): PcaWaveLine[] =>
  waves.flatMap((wave) => {
    const points = wave.points;

    if (wave.pcaWave !== 1 || points.length < 2 || points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) {
      return [];
    }

    const first = points[0];
    const last = points[points.length - 1];
    const length = points.slice(1).reduce((sum, b, index) => sum + Math.hypot(b[0] - points[index][0], b[1] - points[index][1]), 0);
    const norm = Math.max(Math.hypot(last[0] - first[0], last[1] - first[1]), 1e-3);
    let seaward: Point = [-(last[1] - first[1]) / norm, (last[0] - first[0]) / norm];
    const middle: Point = [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2];
    const at = (d: number) => bed(middle[0] + seaward[0] * d, middle[1] + seaward[1] * d) ?? 0;

    if (at(SEAWARD_PROBE) > at(-SEAWARD_PROBE)) {
      seaward = [-seaward[0], -seaward[1]];
    }
    return [{
      points: points.map(([x, y]): Point => [x, y]),
      seaward,
      radius: length / 2,
      depthLimit: Math.max(Math.round(finite(wave.settings.distanceFromShore, 1)), 1),
    }];
  });

export const getPcaGate = (lines: readonly PcaWaveLine[], x: number, y: number): PcaGate => {
  let best: { distance: number; point: Point; line: PcaWaveLine } | undefined;

  for (const line of lines) {
    for (let index = 1; index < line.points.length; index++) {
      const a = line.points[index - 1];
      const b = line.points[index];
      const ab: Point = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(Math.max(((x - a[0]) * ab[0] + (y - a[1]) * ab[1]) / Math.max(ab[0] * ab[0] + ab[1] * ab[1], 1e-6), 0), 1);
      const point: Point = [a[0] + ab[0] * t, a[1] + ab[1] * t];
      const distance = Math.hypot(x - point[0], y - point[1]);

      if (distance < line.radius && (!best || distance < best.distance)) {
        best = { distance, point, line };
      }
    }
  }
  return best
    ? { reference: best.point, direction: best.line.seaward, depthLimit: best.line.depthLimit, radius: best.line.radius }
    : { reference: [x, y], direction: [1, 0], depthLimit: CLOSED_DEPTH_LIMIT, radius: 0 };
};

export interface PcaVertex {
  position: [number, number, number];
  normal: [number, number, number];
  depth: number;
  shore: number;
  isOpen: boolean;
}

export const getPcaDisplacement = (
  position: [number, number, number],
  bed: number,
  gate: PcaGate,
  waves: readonly GerstnerWave[],
  phases: readonly number[],
): PcaVertex => {
  const [x, y, z] = position;
  const distance = Math.hypot(x - gate.reference[0], y - gate.reference[1]);
  const stillDepth = z - bed;
  const shoreOf = (depth: number, crest: number) =>
    SHORE_FLOOR + (depth < SHALLOW_DEPTH ? (SHALLOW_DEPTH - depth) / SHALLOW_RANGE : 0) + crest;

  if (!(stillDepth < gate.depthLimit && distance < gate.radius)) {
    return { position: [x, y, z], normal: [0, 0, 1], depth: stillDepth, shore: shoreOf(stillDepth, 0), isOpen: false };
  }

  const [dx, dy] = gate.direction;
  const fanned: Point[] = [
    [dx, dy],
    [dx - FAN * dy, dy + FAN * dx],
    [dx + FAN * dy, dy - FAN * dx],
  ].map(([u, v], index) => {
    const length = index ? Math.hypot(u, v) : 1;

    return [u / length, v / length];
  });
  const fraction = [x - Math.floor(x), y - Math.floor(y), z - Math.floor(z)];
  let moveX = 0;
  let moveY = 0;
  let moveZ = 0;
  let normalX = 0;
  let normalY = 0;
  let normalZ = 1;

  waves.forEach((wave, index) => {
    const frequency = wave.frequency + fraction[index] * JITTER[index];
    const [u, v] = fanned[index];
    const theta = wrapAngle(frequency * (x * u + y * v) + phases[index]);
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const across = (wave.steepness / frequency) * cos;

    moveX += across * u;
    moveY += across * v;
    moveZ += wave.amplitude * sin;
    normalX -= wave.amplitude * frequency * cos * u;
    normalY -= wave.amplitude * frequency * cos * v;
    normalZ -= wave.steepness * sin;
  });

  const moved: [number, number, number] = [x + HORIZONTAL_SCALE * moveX, y + HORIZONTAL_SCALE * moveY, z + moveZ];
  const length = Math.hypot(normalX, normalY, normalZ) || 1;
  const depth = moved[2] - bed;
  const fade = distance > gate.radius / 2 ? (2 * (gate.radius - distance)) / gate.radius : 0.75;
  const lift = (moved[2] - (z + CREST_START)) / CREST_RANGE;
  const crest = moved[2] > z + CREST_START ? fade * ((gate.depthLimit - depth) / gate.depthLimit) * lift * lift : 0;

  return {
    position: moved,
    normal: [normalX / length, normalY / length, normalZ / length],
    depth,
    shore: shoreOf(depth, crest),
    isOpen: true,
  };
};

export interface PcaWaterMesh {
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
  cell: number;
  openVertices: number;
  box: [number, number, number, number, number, number];
}

const f32 = Math.fround;

const getDoubleArea = (points: readonly Point[]): number =>
  points.reduce((sum, a, index) => {
    const b = points[(index + 1) % points.length];

    return f32(sum + f32(f32(a[0] * b[1]) - f32(b[0] * a[1])));
  }, 0);

const clipToBox = (polygon: readonly Point[], low: Point, high: Point): Point[] => {
  let out: Point[] = polygon.slice();

  for (const [axis, bound, isAbove] of [[0, low[0], true], [0, high[0], false], [1, low[1], true], [1, high[1], false]] as const) {
    const input = out;

    out = [];
    if (!input.length) {
      break;
    }

    const isInside = (p: Point) => (isAbove ? p[axis] >= bound : p[axis] <= bound);

    input.forEach((current, index) => {
      const previous = input[(index + input.length - 1) % input.length];
      const cross = (): Point => {
        const t = f32(f32(bound - previous[axis]) / f32(current[axis] - previous[axis]));
        const point: Point = [
          f32(previous[0] + f32(f32(current[0] - previous[0]) * t)),
          f32(previous[1] + f32(f32(current[1] - previous[1]) * t)),
        ];

        point[axis] = bound;
        return point;
      };

      if (isInside(current)) {
        if (!isInside(previous)) {
          out.push(cross());
        }
        out.push(current);
      } else if (isInside(previous)) {
        out.push(cross());
      }
    });
  }
  return out;
};

export const buildPcaWaterMesh = (
  points: readonly Point[],
  height: number,
  lines: readonly PcaWaveLine[],
  bed: (x: number, y: number) => number | undefined,
): PcaWaterMesh | undefined => {
  if (points.length < 3 || points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y)) || !Number.isFinite(height)) {
    return undefined;
  }

  const low: Point = [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))];
  const high: Point = [Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
  const width = high[0] - low[0];
  const depth = high[1] - low[1];
  const cell = f32(Math.max(
    PCA_GRID_CELL,
    Math.max(width, depth) / MAX_GRID_CELLS_PER_AXIS,
    Math.sqrt((width * depth) / MAX_GRID_CELLS),
  ));
  const columns = Math.min(Math.max(Math.ceil(width / cell), 1), MAX_GRID_CELLS_PER_AXIS);
  const rows = Math.min(Math.max(Math.ceil(depth / cell), 1), MAX_GRID_CELLS_PER_AXIS);
  const vertices: number[] = [];
  const indices: number[] = [];
  const shared = new Map<string, number>();
  let openVertices = 0;
  const addVertex = (x: number, y: number) => {
    const key = `${x},${y}`;
    const known = shared.get(key);

    if (known !== undefined) {
      return known;
    }

    const under = bed(x, y) ?? OFF_MAP_BED;
    const gate = getPcaGate(lines, x, y);

    if (gate.radius > 0) {
      openVertices++;
    }
    vertices.push(x, y, height, gate.reference[0], gate.reference[1], under, gate.direction[0], gate.direction[1], gate.depthLimit, gate.radius);
    shared.set(key, vertices.length / PCA_VERTEX_FLOATS - 1);
    return vertices.length / PCA_VERTEX_FLOATS - 1;
  };
  const whole = cell * cell;

  for (let row = 0; row < rows; row++) {
    const y0 = f32(low[1] + f32(row * cell));
    const y1 = f32(low[1] + f32((row + 1) * cell));

    for (let column = 0; column < columns; column++) {
      const x0 = f32(low[0] + f32(column * cell));
      const x1 = f32(low[0] + f32((column + 1) * cell));
      const piece = clipToBox(points, [x0, y0], [x1, y1]);

      if (piece.length < 3) {
        continue;
      }

      const area = Math.abs(getDoubleArea(piece));

      if (area / 2 >= whole * 0.9999) {
        const a = addVertex(x0, y0);
        const b = addVertex(x1, y0);
        const c = addVertex(x1, y1);
        const d = addVertex(x0, y1);

        indices.push(a, b, c, a, c, d);
      } else if (area > 1e-3) {
        const ids = piece.map(([x, y]) => addVertex(x, y));

        for (const triangle of triangulatePolygon(piece)) {
          indices.push(...triangle.map((corner) => ids[corner]));
        }
      }
    }
  }
  return {
    vertices: new Float32Array(vertices),
    indices: new Uint32Array(indices),
    cell,
    openVertices,
    box: [low[0], low[1], height, high[0], high[1], height],
  };
};

export interface PcaUniforms {
  waves: Float32Array;
  basis: Float32Array;
  scales: Vec4;
  angles: Vec4;
}

const DEFAULT_BASIS = (() => {
  const basis = new Float32Array(PCA_BASIS_VECTORS * 4);

  basis[2] = 1;
  return basis;
})();

export const getPcaUniforms = (
  material: PcaMaterial,
  windAngle: number,
  waveAngle: number,
  seconds: number,
): PcaUniforms => {
  const waves = new Float32Array(12);

  getGerstnerWaves(material).forEach((wave, index) => {
    const phase = wave.rate * seconds;

    waves.set([wave.amplitude, wave.frequency, Number.isFinite(phase) ? wrapAngle(phase) : 0, wave.steepness], index * 4);
  });

  const half = finite(waveAngle, 0) / 2;
  const a1 = wrapAngle(finite(windAngle, 0) - half);
  const a2 = wrapAngle(finite(windAngle, 0) + half);

  return {
    waves,
    basis: material.basis ? getPcaBasisFrame(material.basis, seconds) : DEFAULT_BASIS,
    scales: [material.bumpUvScale[0], material.bumpUvScale[1], material.waveUvScale[0], material.waveUvScale[1]],
    angles: [Math.cos(a1), Math.sin(a1), Math.cos(a2), Math.sin(a2)],
  };
};

export const getPcaOpacity = (depth: number, alpha: number): number =>
  Math.min(Math.max(depth / OPACITY_DEPTH, 0), 1) * alpha;
