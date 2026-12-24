export type BrushShape = 'circle' | 'square';

export type BrushFalloff = 'hard' | 'linear' | 'smooth';

export interface BrushSettings {
  size: number;
  strength: number;
  softEdge: number;
  shape: BrushShape;
  falloff: BrushFalloff;
}

export const BRUSH_SIZES = { min: 1, max: 64 } as const;

export const BRUSH_STRENGTHS = { min: 1, max: 100 } as const;

export const DEFAULT_BRUSH: Readonly<BrushSettings> = { size: 8, strength: 0.3, softEdge: 0.5, shape: 'circle', falloff: 'smooth' };

const SPACING = 0.25;

export const getBrushWeight = (distance: number, { size, softEdge, falloff }: Pick<BrushSettings, 'size' | 'softEdge' | 'falloff'>): number => {
  if (distance > size) {
    return 0;
  }

  const inner = size * (1 - Math.min(Math.max(softEdge, 0), 1));

  if (falloff === 'hard' || distance <= inner) {
    return 1;
  }

  const t = (distance - inner) / (size - inner);

  return falloff === 'linear' ? 1 - t : 1 - t * t * (3 - 2 * t);
};

export interface CellRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const growRect = (rect: CellRect, cells: number, width: number, height: number): CellRect => {
  const x = Math.max(rect.x - cells, 0);
  const y = Math.max(rect.y - cells, 0);

  return { x, y, width: Math.min(rect.x + rect.width + cells, width) - x, height: Math.min(rect.y + rect.height + cells, height) - y };
};

export const copyRect = (values: ArrayLike<number>, width: number, rect: CellRect): number[] => {
  const out = new Array<number>(rect.width * rect.height);

  for (let row = 0; row < rect.height; row++) {
    for (let column = 0; column < rect.width; column++) {
      out[row * rect.width + column] = values[(rect.y + row) * width + rect.x + column];
    }
  }
  return out;
};

export interface BrushFootprint {
  rect: CellRect;
  weights: Float32Array;
}

export const getFootprint = (centreX: number, centreY: number, settings: BrushSettings, width: number, height: number): BrushFootprint | undefined => {
  const reach = Math.ceil(settings.size);
  const x0 = Math.max(Math.floor(centreX) - reach, 0);
  const y0 = Math.max(Math.floor(centreY) - reach, 0);
  const x1 = Math.min(Math.ceil(centreX) + reach, width - 1);
  const y1 = Math.min(Math.ceil(centreY) + reach, height - 1);

  if (x1 < x0 || y1 < y0) {
    return undefined;
  }

  const rect = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  const weights = new Float32Array(rect.width * rect.height);

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - centreX;
      const dy = y - centreY;
      const distance = settings.shape === 'square' ? Math.max(Math.abs(dx), Math.abs(dy)) : Math.hypot(dx, dy);

      weights[(y - y0) * rect.width + x - x0] = getBrushWeight(distance, settings);
    }
  }
  return { rect, weights };
};

export const getDabSpacing = (size: number): number => Math.max(size * SPACING, 0.5);

export interface DabRun {
  dabs: [number, number][];
  carry: number;
}

export const listDabs = (from: readonly [number, number], to: readonly [number, number], spacing: number, carry: number): DabRun => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const dabs: [number, number][] = [];
  let at = spacing - carry;

  if (spacing <= 0 || !Number.isFinite(length)) {
    return { dabs, carry };
  }
  for (; at <= length; at += spacing) {
    const t = length ? at / length : 0;

    dabs.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
  }
  return { dabs, carry: length - (at - spacing) };
};

export const stepBrushSize = (size: number, direction: 1 | -1): number => {
  const step = size + (direction > 0 ? 0 : -1) < 10 ? 1 : Math.max(1, Math.round(size / 10));

  return Math.min(Math.max(Math.round(size + direction * step), BRUSH_SIZES.min), BRUSH_SIZES.max);
};

export const stepBrushStrength = (strength: number, direction: 1 | -1): number =>
  Math.min(Math.max(Math.round(strength * 100) + direction * 5, BRUSH_STRENGTHS.min), BRUSH_STRENGTHS.max) / 100;

export const joinRects = (rect: CellRect | undefined, other: CellRect): CellRect => {
  if (!rect) {
    return { ...other };
  }

  const x = Math.min(rect.x, other.x);
  const y = Math.min(rect.y, other.y);

  return {
    x,
    y,
    width: Math.max(rect.x + rect.width, other.x + other.width) - x,
    height: Math.max(rect.y + rect.height, other.y + other.height) - y,
  };
};
