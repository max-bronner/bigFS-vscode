import { DEFAULT_SCATTER_OPTIONS, DEFAULT_TEXTURE_PART, MAX_BRUSH_ROWS, MAX_BRUSH_TEXTURES, SCATTER_BOUNDS, isBrushSorting } from './mapBrush';
import type { BrushTexture, MapBrush, ScatterRow } from './mapBrush';

export interface CapturedObject {
  template: string;
  x: number;
  y: number;
  angle: number;
  scale: number;
}

export interface CaptureGround {
  width: number;
  height: number;
  border: number;
  getClass(x: number, y: number): number | undefined;
  classNames: readonly string[];
}

const CELL_SIZE = 10;
const ANGLE_TOLERANCE = 1;
const LEAST_TEXTURE_SHARE = 0.03;
const SPACING_PERCENTILE = 0.1;

const isInside = (polygon: readonly (readonly [number, number])[], x: number, y: number): boolean => {
  let inside = false;

  for (let at = 0, before = polygon.length - 1; at < polygon.length; before = at++) {
    const [ax, ay] = polygon[at];
    const [bx, by] = polygon[before];

    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      inside = !inside;
    }
  }
  return inside;
};

const getArea = (polygon: readonly (readonly [number, number])[]): number =>
  Math.abs(polygon.reduce((sum, [x, y], at) => {
    const [nx, ny] = polygon[(at + 1) % polygon.length];

    return sum + x * ny - nx * y;
  }, 0)) / 2;

const toDegrees = (radians: number): number => (((radians * 180) / Math.PI) % 360 + 360) % 360;

const getAngleGap = (a: number, b: number): number => {
  const gap = Math.abs(a - b) % 360;

  return Math.min(gap, 360 - gap);
};

const readRotation = (angles: readonly number[]): Pick<ScatterRow, 'rotation' | 'degrees'> => {
  const degrees = angles.map(toDegrees);

  if (degrees.length > 1 && degrees.every((angle) => getAngleGap(angle, degrees[0]) <= ANGLE_TOLERANCE)) {
    return { rotation: 'fixed', degrees: Math.round(degrees[0]) % 360 };
  }
  if (degrees.length > 1 && degrees.every((angle) => getAngleGap(angle, Math.round(angle / 90) * 90) <= ANGLE_TOLERANCE)) {
    return { rotation: 'snap', degrees: 90 };
  }
  return { rotation: 'random', degrees: 90 };
};

const clamp = (value: number, bounds: { min: number; max: number }): number => Math.min(Math.max(value, bounds.min), bounds.max);

const readSpacing = (objects: readonly CapturedObject[]): number | undefined => {
  if (objects.length < 2) {
    return undefined;
  }

  const sample = objects.slice(0, 500);
  const nearest = sample
    .map((object) => sample.reduce((best, other) => (other === object ? best : Math.min(best, Math.hypot(other.x - object.x, other.y - object.y))), Infinity))
    .sort((a, b) => a - b);

  return Math.round(clamp(nearest[Math.floor((nearest.length - 1) * SPACING_PERCENTILE)], SCATTER_BOUNDS.spacing));
};

export const captureMapBrush = (
  name: string,
  polygon: readonly (readonly [number, number])[],
  objects: readonly CapturedObject[],
  ground: CaptureGround | undefined,
  getSorting: (template: string) => string | undefined = () => undefined,
): MapBrush => {
  const inside = objects.filter((object) => isInside(polygon, object.x, object.y) && isBrushSorting(getSorting(object.template)));
  const byTemplate = new Map<string, CapturedObject[]>();

  for (const object of inside) {
    const key = object.template.toLowerCase();

    byTemplate.set(key, [...(byTemplate.get(key) ?? []), object]);
  }

  const groups = [...byTemplate.values()].sort((a, b) => b.length - a.length).slice(0, MAX_BRUSH_ROWS);
  const most = groups[0]?.length ?? 1;
  const rows: ScatterRow[] = groups.map((group) => {
    const scales = group.map((object) => clamp(object.scale || 1, SCATTER_BOUNDS.scale));

    return {
      template: group[0].template,
      weight: Math.round(clamp((group.length / most) * 100, SCATTER_BOUNDS.weight)),
      ...readRotation(group.map((object) => object.angle)),
      scaleMin: Math.round(Math.min(...scales) * 100) / 100,
      scaleMax: Math.round(Math.max(...scales) * 100) / 100,
    };
  });
  const area = getArea(polygon);
  const kept = groups.flat();
  const spacing = readSpacing(kept);
  const options = {
    ...DEFAULT_SCATTER_OPTIONS,
    ...(area > 0 && kept.length && { density: Math.round(clamp((kept.length / area) * 10000, SCATTER_BOUNDS.density) * 10) / 10 }),
    ...(spacing !== undefined && { spacing }),
  };
  const textures = ground ? readTextures(polygon, ground) : [];

  return { name, rows, options, ...(textures.length && { texture: { ...DEFAULT_TEXTURE_PART, textures } }) };
};

const readTextures = (polygon: readonly (readonly [number, number])[], ground: CaptureGround): BrushTexture[] => {
  const xs = polygon.map(([x]) => x);
  const ys = polygon.map(([, y]) => y);
  const toCell = (value: number, size: number) => Math.min(Math.max(Math.floor(value / CELL_SIZE + ground.border), 0), size - 1);
  const counts = new Map<number, number>();
  let total = 0;

  for (let y = toCell(Math.min(...ys), ground.height); y <= toCell(Math.max(...ys), ground.height); y++) {
    for (let x = toCell(Math.min(...xs), ground.width); x <= toCell(Math.max(...xs), ground.width); x++) {
      const textureClass = ground.getClass(x, y);

      if (textureClass !== undefined && isInside(polygon, (x - ground.border + 0.5) * CELL_SIZE, (y - ground.border + 0.5) * CELL_SIZE)) {
        counts.set(textureClass, (counts.get(textureClass) ?? 0) + 1);
        total++;
      }
    }
  }

  const shares = [...counts]
    .filter(([textureClass, count]) => count / total >= LEAST_TEXTURE_SHARE && /^\S+$/.test(ground.classNames[textureClass] ?? ''))
    .sort(([, a], [, b]) => b - a)
    .slice(0, MAX_BRUSH_TEXTURES);
  const kept = shares.reduce((sum, [, count]) => sum + count, 0);

  return shares.map(([textureClass, count]) => ({ name: ground.classNames[textureClass], weight: Math.round(clamp((count / kept) * 100, SCATTER_BOUNDS.weight)) }));
};
