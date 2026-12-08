import { isInsidePolygon } from '../../formats/map/mapGround';

export interface BuildRules {
  allowedHeightVariation: number;
  minDistFromEdge: number;
}

export const DEFAULT_BUILD_RULES: Readonly<BuildRules> = { allowedHeightVariation: 10, minDistFromEdge: 30 };

export const BUILDING_SIDE = 40;

const SAMPLE_STEP = 10;

const CLIFF_RINGS = 1;

export interface BuildableGround {
  width: number;
  height: number;
  border: number;
  samples: ArrayLike<number>;
  verticalScale: number;
  flags: ArrayLike<number> | undefined;
  water: ArrayLike<number> | undefined;
  playable: readonly [number, number, number, number];
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const markUnbuildable = (
  ground: BuildableGround,
  rules: BuildRules,
  out: Uint8Array,
  rect: Rect = { x: 0, y: 0, width: ground.width, height: ground.height },
  side = BUILDING_SIDE,
): void => {
  const { width, height, border, samples, verticalScale, water, playable } = ground;
  const columns = width - 1;
  const rows = height - 1;
  const reach = Math.floor(side / 2 / SAMPLE_STEP);
  const x0 = Math.max(rect.x, 0);
  const y0 = Math.max(rect.y, 0);
  const x1 = Math.min(rect.x + rect.width, width) - 1;
  const y1 = Math.min(rect.y + rect.height, height) - 1;

  if (x1 < x0 || y1 < y0) {
    return;
  }

  const area = {
    x: Math.max(x0 - reach - CLIFF_RINGS, 0),
    y: Math.max(y0 - reach - CLIFF_RINGS, 0),
    width: 0,
    height: 0,
  };

  area.width = Math.min(x1 + reach + CLIFF_RINGS, columns - 1) - area.x + 1;
  area.height = Math.min(y1 + reach + CLIFF_RINGS, rows - 1) - area.y + 1;

  const blocked = area.width > 0 && area.height > 0 ? findBlockedCells(ground, area) : new Uint8Array(0);
  const minX = playable[0] + rules.minDistFromEdge;
  const minY = playable[1] + rules.minDistFromEdge;
  const maxX = playable[2] - rules.minDistFromEdge;
  const maxY = playable[3] - rules.minDistFromEdge;
  const limit = rules.allowedHeightVariation;
  const centreHeight = (x: number, y: number) =>
    ((samples[y * width + x] + samples[y * width + x + 1] + samples[(y + 1) * width + x] + samples[(y + 1) * width + x + 1]) / 4) *
    verticalScale;

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let isBlocked = x >= columns || y >= rows;
      let low = Infinity;
      let high = -Infinity;

      for (let dy = -reach; dy <= reach && !isBlocked; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const cx = x + dx;
          const cy = y + dy;
          const worldX = (cx + 0.5 - border) * SAMPLE_STEP;
          const worldY = (cy + 0.5 - border) * SAMPLE_STEP;

          if (
            cx < 0 ||
            cy < 0 ||
            cx >= columns ||
            cy >= rows ||
            worldX < minX ||
            worldX > maxX ||
            worldY < minY ||
            worldY > maxY ||
            blocked[(cy - area.y) * area.width + cx - area.x] ||
            water?.[cy * width + cx]
          ) {
            isBlocked = true;
            break;
          }

          const z = centreHeight(cx, cy);

          low = Math.min(low, z);
          high = Math.max(high, z);
        }
      }
      out[y * width + x] = isBlocked || high - low > limit ? 1 : 0;
    }
  }
};

const findBlockedCells = ({ width, flags }: BuildableGround, area: Rect): Uint8Array => {
  const blocked = new Uint8Array(area.width * area.height);

  if (!flags) {
    return blocked;
  }

  const isExtraPassable = (x: number, y: number) => (flags[y * width + x] & 0x10) !== 0;
  const isCliff = (x: number, y: number) => (flags[y * width + x] & 1) !== 0 && !isExtraPassable(x, y);

  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      if (isExtraPassable(x, y)) {
        continue;
      }

      let isNear = false;

      for (let dy = -CLIFF_RINGS; dy <= CLIFF_RINGS && !isNear; dy++) {
        for (let dx = -CLIFF_RINGS; dx <= CLIFF_RINGS; dx++) {
          const nx = x + dx;
          const ny = y + dy;

          if (nx >= 0 && ny >= 0 && nx < width && ny * width + nx < flags.length && isCliff(nx, ny)) {
            isNear = true;
            break;
          }
        }
      }
      blocked[(y - area.y) * area.width + x - area.x] = isNear ? 1 : 0;
    }
  }
  return blocked;
};

export interface StandingWater {
  points: readonly (readonly [number, number])[];
  height: number;
}

export const markWaterCells = (
  ground: Pick<BuildableGround, 'width' | 'height' | 'border' | 'samples' | 'verticalScale'>,
  lakes: readonly StandingWater[],
  out: Uint8Array,
  rect: Rect = { x: 0, y: 0, width: ground.width, height: ground.height },
): void => {
  const { width, height, border, samples, verticalScale } = ground;
  const x0 = Math.max(rect.x, 0);
  const y0 = Math.max(rect.y, 0);
  const x1 = Math.min(rect.x + rect.width, width - 1) - 1;
  const y1 = Math.min(rect.y + rect.height, height - 1) - 1;

  for (let y = y0; y <= y1; y++) {
    out.fill(0, y * width + x0, y * width + x1 + 1);
  }
  for (const lake of lakes) {
    if (lake.points.length < 3) {
      continue;
    }

    const xs = lake.points.map(([x]) => x / SAMPLE_STEP + border - 0.5);
    const ys = lake.points.map(([, y]) => y / SAMPLE_STEP + border - 0.5);
    const lakeX0 = Math.max(Math.floor(Math.min(...xs)), x0);
    const lakeX1 = Math.min(Math.ceil(Math.max(...xs)), x1);
    const lakeY0 = Math.max(Math.floor(Math.min(...ys)), y0);
    const lakeY1 = Math.min(Math.ceil(Math.max(...ys)), y1);

    for (let y = lakeY0; y <= lakeY1; y++) {
      for (let x = lakeX0; x <= lakeX1; x++) {
        const floor = ((samples[y * width + x] + samples[y * width + x + 1] + samples[(y + 1) * width + x] + samples[(y + 1) * width + x + 1]) / 4) * verticalScale;

        if (floor < lake.height && isInsidePolygon(xs, ys, x, y)) {
          out[y * width + x] = 1;
        }
      }
    }
  }
};

export const isInside = isInsidePolygon;
