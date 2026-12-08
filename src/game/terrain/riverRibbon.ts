import type { MapRiver } from '../../formats/map/mapWater';
import type { TerrainRig } from './terrainLighting';
import type { WaterLook } from './waterShader';

const MAX_RIVER_SECTIONS = 65536;
const FALLBACK_RIVER_WIDTH = 96;
const RIVER_SCROLL_UNIT = 16;
const RIVER_NOISE_WORLD_SCALE = 0.0625;
const RIVER_RIPPLE_REPEAT = 48;
const RIVER_RIPPLE_SLOPE = 0.5;
const RIVER_RIPPLE_DETAIL_RATE = 2.7;
const RIVER_RIPPLE_CROSS_RATE = 0.4;
const RIVER_SPECULAR_GAIN = 0.7;
const RIVER_SPECULAR_EXPONENT = 24;
const RIVER_SPARKLE_GAIN = 2.5;
const RIVER_BANK_TURBULENCE = 1.2;
const RIVER_EDGE_BAND = 4;
const RIVER_SHALLOW_RIPPLE = 1.5;
const RIVER_REFLECTION_STRENGTH = 0.4;
const PLANAR_PERTURBATION = 0.06;
const FRESNEL_F0 = 0.02;

export const RIVER_VERTEX_FLOATS = 8;

export interface RiverRibbon {
  river: MapRiver;
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
  width: number;
  length: number;
  stationStep: number;
  centre: [number, number];
  tint: [number, number, number, number];
  isLava: boolean;
}

export type RiverSkip = 'too few cross-sections' | 'too many cross-sections' | 'not finite' | 'no length';

const getQuadDoubleArea = (a0: number[], b0: number[], a1: number[], b1: number[]): number => {
  let sum = 0;
  let previous = a1;

  for (const point of [a0, b0, b1, a1]) {
    sum += previous[0] * point[1] - point[0] * previous[1];
    previous = point;
  }
  return sum;
};

export const buildRiverRibbon = (river: MapRiver): RiverRibbon | RiverSkip => {
  const sections = river.lines.length;

  if (sections < 2) {
    return 'too few cross-sections';
  }
  if (sections > MAX_RIVER_SECTIONS) {
    return 'too many cross-sections';
  }
  if (
    !Number.isFinite(river.height) ||
    river.lines.some(({ a, b }) => ![...a, ...b].every(Number.isFinite))
  ) {
    return 'not finite';
  }

  let area = 0;

  for (let index = 0; index + 1 < sections; index++) {
    const [first, second] = [river.lines[index], river.lines[index + 1]];

    area += getQuadDoubleArea(first.a, first.b, second.a, second.b);
  }

  const isFlipped = area < 0;
  const banks = river.lines.map(({ a, b }) => (isFlipped ? [b, a] : [a, b]));
  const mids = banks.map(([left, right]) => [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2]);
  const along: number[] = [];
  let total = 0;
  let widthSum = 0;

  banks.forEach(([left, right], index) => {
    widthSum += Math.hypot(right[0] - left[0], right[1] - left[1]);
    if (index > 0) {
      total += Math.hypot(mids[index][0] - mids[index - 1][0], mids[index][1] - mids[index - 1][1]);
    }
    along.push(total);
  });
  if (!Number.isFinite(total) || total <= 0) {
    return 'no length';
  }

  const firstWidth = Math.hypot(banks[0][1][0] - banks[0][0][0], banks[0][1][1] - banks[0][0][1]);
  const meanWidth = widthSum / sections;
  const width = firstWidth > 0 ? firstWidth : meanWidth > 0 ? meanWidth : FALLBACK_RIVER_WIDTH;
  const vertices = new Float32Array(sections * 2 * RIVER_VERTEX_FLOATS);
  const indices = sections * 2 > 65535 ? new Uint32Array((sections - 1) * 6) : new Uint16Array((sections - 1) * 6);

  banks.forEach(([left, right], index) => {
    const from = mids[Math.max(index - 1, 0)];
    const to = mids[Math.min(index + 1, sections - 1)];
    const span = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const flow = span > 0 ? [(to[0] - from[0]) / span, (to[1] - from[1]) / span] : [0, 0];

    [left, right].forEach((point, side) => {
      vertices.set(
        [point[0], point[1], river.height, side, along[index] / width, flow[0], flow[1], index],
        (index * 2 + side) * RIVER_VERTEX_FLOATS,
      );
    });
  });
  for (let index = 0; index + 1 < sections; index++) {
    const base = index * 2;

    indices.set([base, base + 1, base + 3, base, base + 3, base + 2], index * 6);
  }

  const middle = mids[Math.floor(mids.length / 2)];

  return {
    river,
    vertices,
    indices,
    width,
    length: total,
    stationStep: getStationStep(banks),
    centre: [middle[0], middle[1]],
    tint: [
      river.color[0] / 255,
      river.color[1] / 255,
      river.color[2] / 255,
      Number.isFinite(river.alpha) ? Math.min(Math.max(river.alpha, 0), 1) : 1,
    ],
    isLava: river.riverTexture.toLowerCase().includes('lava'),
  };
};

const getStationStep = (banks: readonly number[][][]): number => {
  const distance = (a: number[], b: number[]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const last = banks.length - 1;
  let sides = 0;

  for (let index = 1; index <= last; index++) {
    sides += distance(banks[index][0], banks[index - 1][0]) + distance(banks[index][1], banks[index - 1][1]);
  }

  const firstWidth = Math.max(distance(banks[0][0], banks[0][1]), 1);
  const outline = sides + firstWidth + distance(banks[last][0], banks[last][1]);

  return (outline / 2 - firstWidth) / firstWidth / Math.max(last, 1);
};

export const getRiverColor = (
  ribbon: RiverRibbon,
  rig: Pick<TerrainRig, 'lights' | 'ambient'>,
  waterDiffuse: readonly [number, number, number, number],
): [number, number, number, number] => {
  const [red, green, blue, alpha] = ribbon.tint;

  if (red !== 1 || green !== 1 || blue !== 1) {
    return [red, green, blue, alpha];
  }

  const shade = [...rig.ambient];

  for (const light of rig.lights) {
    const down = -light.direction[2];

    if (down > 0) {
      light.color.forEach((channel, axis) => (shade[axis] += down * channel));
    }
  }
  return [
    Math.min(shade[0] * waterDiffuse[0], 1),
    Math.min(shade[1] * waterDiffuse[1], 1),
    Math.min(shade[2] * waterDiffuse[2], 1),
    alpha,
  ];
};

const wrapUnit = (value: number): number => {
  const wrapped = value % 1;

  return wrapped < 0 ? (wrapped + 1 < 1 ? wrapped + 1 : 0) : wrapped;
};

export const RIVER_UNIFORM_ROWS = [
  'stage',
  'noise',
  'phases',
  'flow',
  'glint',
  'edge',
  'refraction',
  'reflection',
  'color',
  'strip',
] as const;

export type RiverUniforms = Record<(typeof RIVER_UNIFORM_ROWS)[number], [number, number, number, number]>;

export interface RiverLook {
  look: WaterLook;
  hasRippleTexture: boolean;
  hasMirror: boolean;
  refracts: boolean;
  color?: readonly [number, number, number, number];
}

export const getRiverUniforms = (ribbon: RiverRibbon, options: RiverLook, seconds: number): RiverUniforms => {
  const isViewer = options.look === 'viewer';
  const ripples = isViewer && !ribbon.isLava && options.hasRippleTexture;
  const speed = Number.isFinite(ribbon.river.uvScrollSpeed) ? ribbon.river.uvScrollSpeed : 0;
  const time = Number.isFinite(seconds) ? seconds : 0;
  const travelled = speed * (RIVER_SCROLL_UNIT / RIVER_SCROLL_UNIT) * time;
  const wobble = Number.isFinite(travelled) ? (3 * travelled) % (2 * Math.PI) : 0;

  return {
    stage: [3, isViewer ? ribbon.tint[3] : 1, ribbon.river.additiveBlend ? 1 : 0, time],
    noise: [wrapUnit(travelled), wrapUnit(travelled), RIVER_NOISE_WORLD_SCALE, 0],
    phases: [
      wrapUnit(travelled),
      wrapUnit(travelled * RIVER_RIPPLE_DETAIL_RATE),
      wrapUnit(travelled * RIVER_RIPPLE_CROSS_RATE),
      wrapUnit(-travelled),
    ],
    flow: [isViewer ? 0 : 1, 1 / RIVER_RIPPLE_REPEAT, ripples ? RIVER_RIPPLE_SLOPE : 0, Math.max(ribbon.width, 1e-3)],
    glint: [
      ripples ? RIVER_SPECULAR_GAIN : 0,
      RIVER_SPECULAR_EXPONENT,
      ripples ? RIVER_SPARKLE_GAIN : 1,
      ripples ? RIVER_BANK_TURBULENCE : 0,
    ],
    edge: [RIVER_EDGE_BAND, ripples ? RIVER_SHALLOW_RIPPLE : 0, 0, 0],
    refraction: [
      isViewer && options.refracts && !ribbon.river.additiveBlend && !ribbon.isLava ? 1 : 0,
      0.02 * 8,
      400,
      0,
    ],
    reflection: [options.hasMirror && ripples ? 1 : 0, RIVER_REFLECTION_STRENGTH, PLANAR_PERTURBATION, FRESNEL_F0],
    color: isViewer || !options.color ? [...ribbon.tint] : [...options.color],
    strip: [isViewer ? 0 : 1, ribbon.stationStep, wrapUnit(travelled), wobble],
  };
};
