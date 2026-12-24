import { createRandom, getFractalNoise, smoothstep } from '../mapgen/noise';

export interface GlowShape {
  kind: 'glow';
  core: number;
  falloff: number;
}

export interface RingShape {
  kind: 'ring';
  radius: number;
  width: number;
  softness: number;
}

export interface StarShape {
  kind: 'star';
  rays: number;
  rayLength: number;
  rayWidth: number;
  coreGlow: number;
}

export interface StreakShape {
  kind: 'streak';
  length: number;
  width: number;
  taper: number;
}

export interface PuffShape {
  kind: 'puff';
  noiseScale: number;
  octaves: number;
  seed: number;
  edgeFalloff: number;
}

export interface FlareShape {
  kind: 'flare';
  core: number;
  falloff: number;
  ringRadius: number;
  ringWidth: number;
  rays: number;
  rayLength: number;
}

export interface SparklesShape {
  kind: 'sparkles';
  count: number;
  seed: number;
  minSize: number;
  maxSize: number;
}

export type FxTextureShape = GlowShape | RingShape | StarShape | StreakShape | PuffShape | FlareShape | SparklesShape;

export const SHAPE_PARAMETERS: { readonly [Kind in FxTextureShape['kind']]: readonly Exclude<keyof Extract<FxTextureShape, { kind: Kind }>, 'kind'>[] } = {
  glow: ['core', 'falloff'],
  ring: ['radius', 'width', 'softness'],
  star: ['rays', 'rayLength', 'rayWidth', 'coreGlow'],
  streak: ['length', 'width', 'taper'],
  puff: ['noiseScale', 'octaves', 'seed', 'edgeFalloff'],
  flare: ['core', 'falloff', 'ringRadius', 'ringWidth', 'rays', 'rayLength'],
  sparkles: ['count', 'seed', 'minSize', 'maxSize'],
};

export type ShapeIntensity = (u: number, v: number) => number;

export const MAX_SPARKLES = 256;

const SPARKLE_COVERAGE = 4;

const SPARKLE_CELLS = 32;

const clamp = (value: number, low: number, high: number): number => (Number.isFinite(value) ? Math.min(Math.max(value, low), high) : low);

const clampWhole = (value: number, low: number, high: number): number => Math.round(clamp(value, low, high));

const fadeAtBorder = (radius: number): number => 1 - smoothstep(0.9, 1, radius);

const createGlow = ({ core, falloff }: Pick<GlowShape, 'core' | 'falloff'>): ShapeIntensity => {
  const inner = clamp(core, 0, 0.95);
  const power = clamp(falloff, 0.25, 8);

  return (u, v) => {
    const radius = Math.hypot(u, v);

    return radius <= inner ? 1 : radius >= 1 ? 0 : (1 - (radius - inner) / (1 - inner)) ** power;
  };
};

const createRing = ({ radius, width, softness }: Omit<RingShape, 'kind'>): ShapeIntensity => {
  const middle = clamp(radius, 0, 1);
  const half = clamp(width, 0.01, 1) / 2;
  const hard = half * (1 - clamp(softness, 0, 1));

  return (u, v) => 1 - smoothstep(hard, half + 1e-6, Math.abs(Math.hypot(u, v) - middle));
};

const createRays = (rays: number, rayLength: number, rayWidth: number): ShapeIntensity => {
  const count = clampWhole(rays, 1, 32);
  const length = clamp(rayLength, 0.05, 1);
  const width = clamp(rayWidth, 0.005, 0.5);
  const spacing = (2 * Math.PI) / count;

  return (u, v) => {
    const radius = Math.hypot(u, v);

    if (radius >= length) {
      return 0;
    }

    const angle = Math.atan2(v, u);
    const off = angle - Math.round(angle / spacing) * spacing;
    const across = (radius * Math.sin(Math.abs(off))) / (width * (1 - radius / length) + 1e-6);

    return Math.exp(-across * across) * (1 - radius / length);
  };
};

const createStar = ({ rays, rayLength, rayWidth, coreGlow }: Omit<StarShape, 'kind'>): ShapeIntensity => {
  const drawRays = createRays(rays, rayLength, rayWidth);
  const glow = createGlow({ core: 0, falloff: 3 });
  const glowRadius = clamp(rayLength, 0.05, 1) * 0.5;
  const glowStrength = clamp(coreGlow, 0, 1);

  return (u, v) => Math.min(1, drawRays(u, v) + glowStrength * glow(u / glowRadius, v / glowRadius));
};

const createStreak = ({ length, width, taper }: Omit<StreakShape, 'kind'>): ShapeIntensity => {
  const halfLength = clamp(length, 0.05, 1);
  const halfWidth = clamp(width, 0.01, 1);
  const narrowing = clamp(taper, 0, 1);

  return (u, v) => {
    const along = Math.abs(u) / halfLength;

    if (along >= 1) {
      return 0;
    }

    const across = Math.abs(v) / Math.max(halfWidth * (1 - narrowing * along), 1e-3);

    return across >= 1 ? 0 : (1 - along * along) * (1 - across * across);
  };
};

const createPuff = ({ noiseScale, octaves, seed, edgeFalloff }: Omit<PuffShape, 'kind'>): ShapeIntensity => {
  const scale = clamp(noiseScale, 0.05, 1) * 1000;
  const layers = clampWhole(octaves, 1, 8);
  const edge = clamp(edgeFalloff, 0.05, 1);
  const noiseSeed = Math.floor(clamp(seed, 0, 2 ** 31));

  return (u, v) => {
    const noise = getFractalNoise((u + 1) * 500, (v + 1) * 500, scale, noiseSeed, layers);
    const radius = Math.hypot(u, v) + (noise - 0.5) * edge * 0.8;

    return (1 - smoothstep(1 - edge, 1, radius / 0.9)) * (0.3 + 0.7 * noise);
  };
};

const createFlare = (shape: Omit<FlareShape, 'kind'>): ShapeIntensity => {
  const glow = createGlow(shape);
  const ring = createRing({ radius: shape.ringRadius, width: shape.ringWidth, softness: 1 });
  const rayCount = clampWhole(shape.rays, 0, 32);
  const rays = rayCount ? createRays(rayCount, shape.rayLength, 0.02) : () => 0;

  return (u, v) => 1 - (1 - glow(u, v)) * (1 - 0.5 * ring(u, v)) * (1 - rays(u, v));
};

interface Sparkle {
  x: number;
  y: number;
  radius: number;
}

const createSparkles = ({ count, seed, minSize, maxSize }: Omit<SparklesShape, 'kind'>): ShapeIntensity => {
  const random = createRandom(Math.floor(clamp(seed, 0, 2 ** 31)));
  const smallest = clamp(minSize, 0.01, 0.5);
  const largest = clamp(maxSize, smallest, 0.5);
  const cells: Sparkle[][] = Array.from({ length: SPARKLE_CELLS * SPARKLE_CELLS }, () => []);
  const toCell = (value: number) => clampWhole(Math.floor(((value + 1) / 2) * SPARKLE_CELLS), 0, SPARKLE_CELLS - 1);

  const dots = Math.max(1, Math.min(clampWhole(count, 1, MAX_SPARKLES), Math.floor((SPARKLE_COVERAGE * 4) / (2 * largest) ** 2)));

  for (let index = 0; index < dots; index++) {
    const angle = random.next() * 2 * Math.PI;
    const reach = Math.sqrt(random.next()) * (0.9 - largest);
    const sparkle = { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, radius: smallest + random.next() * (largest - smallest) };

    for (let row = toCell(sparkle.y - sparkle.radius); row <= toCell(sparkle.y + sparkle.radius); row++) {
      for (let column = toCell(sparkle.x - sparkle.radius); column <= toCell(sparkle.x + sparkle.radius); column++) {
        cells[row * SPARKLE_CELLS + column].push(sparkle);
      }
    }
  }

  return (u, v) => {
    let dark = 1;

    for (const { x, y, radius } of cells[toCell(v) * SPARKLE_CELLS + toCell(u)]) {
      const squared = ((u - x) * (u - x) + (v - y) * (v - y)) / (radius * radius);

      if (squared < 1) {
        dark *= 1 - (1 - Math.sqrt(squared)) ** 2;
      }
    }
    return 1 - dark;
  };
};

export const createShapeIntensity = (shape: FxTextureShape): ShapeIntensity => {
  const draw = (() => {
    switch (shape.kind) {
      case 'glow':
        return createGlow(shape);
      case 'ring':
        return createRing(shape);
      case 'star':
        return createStar(shape);
      case 'streak':
        return createStreak(shape);
      case 'puff':
        return createPuff(shape);
      case 'flare':
        return createFlare(shape);
      case 'sparkles':
        return createSparkles(shape);
    }
  })();

  return (u, v) => clamp(draw(u, v) * fadeAtBorder(Math.hypot(u, v)), 0, 1);
};
