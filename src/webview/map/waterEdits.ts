import type { MapEdit } from '../../formats/map/mapEdit';
import type { MapRiverLine } from '../../formats/map/mapWater';
import { MIN_LAKE_POINTS, MIN_LINE_POINTS, type WaterFields, type WaterTarget } from '../../formats/map/mapWaterEdit';
import { formatOutsideNotice, isOnMap, type AreaPoint, type MapExtent } from './areaEdits';
import { listSelected, type MapThingId, type MapThingKind } from './mapSelection';
import { isInsidePolygon } from '../../formats/map/mapGround';
import { roundTo } from './mapModel';
import type { LabelledEdits } from './selectionEdits';
import type { TerrainView } from './protocol';
import { l10n } from '../../core/l10n';

export const WATER_KINDS: Record<WaterTarget, MapThingKind> = { lake: 'water', river: 'river', wave: 'wave' };

export interface WaterThing {
  target: WaterTarget;
  index: number;
}

export const toWaterTarget = (kind: MapThingKind): WaterTarget | undefined =>
  kind === 'water' ? 'lake' : kind === 'river' ? 'river' : kind === 'wave' ? 'wave' : undefined;

export const toWaterId = ({ target, index }: WaterThing): MapThingId => `${WATER_KINDS[target]}:${index}`;

export const WATER_NOUNS: Record<WaterTarget, string> = { lake: 'lake', river: 'river', wave: l10n.t('wave line') };

const NAME_STEMS: Record<WaterTarget, string> = { lake: l10n.t('Lake'), river: l10n.t('River'), wave: l10n.t('Waves') };

export const TOO_FEW_WATER_POINTS: Record<WaterTarget, string> = {
  lake: l10n.t('A lake needs at least {0} points.', MIN_LAKE_POINTS),
  river: l10n.t('A river needs at least {0} cross-sections.', MIN_LINE_POINTS),
  wave: l10n.t('A wave line needs at least {0} points.', MIN_LINE_POINTS),
};

export const CROSSING_LAKE = l10n.t('This lake\'s outline crosses itself, so its water may be drawn in the wrong places.');

const MIN_POINTS: Record<WaterTarget, number> = { lake: MIN_LAKE_POINTS, river: MIN_LINE_POINTS, wave: MIN_LINE_POINTS };

export const DEFAULT_RIVER_WIDTH = 80;

export const getWaterName = (terrain: TerrainView | undefined, { target, index }: WaterThing): string =>
  (target === 'lake' ? terrain?.water[index] : target === 'river' ? terrain?.rivers[index] : terrain?.waves[index])?.name ?? '';

export const formatWaterName = (terrain: TerrainView | undefined, thing: WaterThing): string =>
  getWaterName(terrain, thing) || `${NAME_STEMS[thing.target]} ${thing.index + 1}`;

export const pickWaterName = (terrain: TerrainView | undefined, target: WaterTarget): string => {
  const list = target === 'lake' ? terrain?.water : target === 'river' ? terrain?.rivers : terrain?.waves;
  const taken = new Set((list ?? []).map((thing) => thing.name.toLowerCase()));
  let number = (list?.length ?? 0) + 1;

  while (taken.has(`${NAME_STEMS[target]} ${number}`.toLowerCase())) {
    number++;
  }
  return `${NAME_STEMS[target]} ${number}`;
};

export const countWater = (terrain: TerrainView | undefined, target: WaterTarget): number =>
  (target === 'lake' ? terrain?.water : target === 'river' ? terrain?.rivers : terrain?.waves)?.length ?? 0;

export const listSelectedWater = (selection: ReadonlySet<MapThingId>, terrain: TerrainView | undefined): WaterThing[] =>
  (['lake', 'river', 'wave'] as const).flatMap((target) =>
    listSelected(selection, WATER_KINDS[target])
      .filter((index) => index < countWater(terrain, target))
      .map((index): WaterThing => ({ target, index })),
  );

export const listOutlinedRivers = (selection: ReadonlySet<MapThingId>, terrain: TerrainView | undefined, isRiverTool: boolean): number[] =>
  isRiverTool
    ? (terrain?.rivers ?? []).map((_river, index) => index)
    : listSelectedWater(selection, terrain).flatMap(({ target, index }) => (target === 'river' ? [index] : []));

export const getHandledWater = (selection: ReadonlySet<MapThingId>, terrain: TerrainView | undefined): WaterThing | undefined => {
  const things = listSelectedWater(selection, terrain);

  return things.length === 1 ? things[0] : undefined;
};

export const getLineCentre = ({ a, b }: MapRiverLine): AreaPoint => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

export const getWaterPoints = (terrain: TerrainView | undefined, { target, index }: WaterThing): AreaPoint[] =>
  target === 'lake'
    ? (terrain?.water[index]?.points ?? [])
    : target === 'river'
      ? (terrain?.rivers[index]?.lines ?? []).map(getLineCentre)
      : (terrain?.waves[index]?.points ?? []);

export const getRiverOutline = (lines: readonly MapRiverLine[]): AreaPoint[] => [...lines.map((line) => line.a), ...[...lines].reverse().map((line) => line.b)];

export const buildRiverLines = (centres: readonly AreaPoint[], widths: readonly number[]): MapRiverLine[] =>
  centres.map(([x, y], at) => {
    const [px, py] = centres[Math.max(at - 1, 0)];
    const [nx, ny] = centres[Math.min(at + 1, centres.length - 1)];
    const length = Math.hypot(nx - px, ny - py) || 1;
    const [lx, ly] = [-(ny - py) / length, (nx - px) / length];
    const half = (widths[at] ?? widths[widths.length - 1] ?? DEFAULT_RIVER_WIDTH) / 2;

    return { a: [roundTo(x + lx * half), roundTo(y + ly * half)], b: [roundTo(x - lx * half), roundTo(y - ly * half)] };
  });

export const moveLineCentre = (line: MapRiverLine, [x, y]: AreaPoint): MapRiverLine => {
  const [cx, cy] = getLineCentre(line);

  return { a: [line.a[0] + x - cx, line.a[1] + y - cy], b: [line.b[0] + x - cx, line.b[1] + y - cy] };
};

export const blendLines = (first: MapRiverLine, second: MapRiverLine): MapRiverLine => ({
  a: [(first.a[0] + second.a[0]) / 2, (first.a[1] + second.a[1]) / 2],
  b: [(first.b[0] + second.b[0]) / 2, (first.b[1] + second.b[1]) / 2],
});

const isCrossing = (a: AreaPoint, b: AreaPoint, c: AreaPoint, d: AreaPoint): boolean => {
  const side = (p: AreaPoint, q: AreaPoint, r: AreaPoint) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));

  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};

export const isSelfCrossing = (points: readonly AreaPoint[]): boolean => {
  const count = points.length;

  for (let first = 0; first < count; first++) {
    for (let second = first + 2; second < count; second++) {
      if (first === 0 && second === count - 1) {
        continue;
      }
      if (isCrossing(points[first], points[(first + 1) % count], points[second], points[(second + 1) % count])) {
        return true;
      }
    }
  }
  return false;
};

export const LAKE_CLEARANCE = 2;

const LAKE_SAMPLE_STEP = 10;

const MAX_LAKE_SAMPLES = 65536;

export const getNewLakeHeight = (points: readonly AreaPoint[], groundHeight: (x: number, y: number) => number | undefined): number => {
  if (!points.length) {
    return 0;
  }

  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const area = Math.max(1, ((maxX - minX) / LAKE_SAMPLE_STEP + 1) * ((maxY - minY) / LAKE_SAMPLE_STEP + 1));
  const step = LAKE_SAMPLE_STEP * Math.max(1, Math.sqrt(area / MAX_LAKE_SAMPLES));
  let highest = -Infinity;
  const read = (x: number, y: number) => {
    const height = groundHeight(x, y);

    if (height !== undefined && height !== null && Number.isFinite(height)) {
      highest = Math.max(highest, height);
    }
  };

  points.forEach(([x, y]) => read(x, y));
  for (let y = Math.ceil(minY / step) * step; y <= maxY; y += step) {
    for (let x = Math.ceil(minX / step) * step; x <= maxX; x += step) {
      if (isInsidePolygon(xs, ys, x, y)) {
        read(x, y);
      }
    }
  }
  return highest === -Infinity ? 0 : Math.max(0, Math.ceil(highest) + LAKE_CLEARANCE);
};

export const getFollowedHeight = (
  height: number,
  from: readonly AreaPoint[],
  to: readonly AreaPoint[],
  groundHeight: (x: number, y: number) => number | undefined,
): number => {
  const mean = (points: readonly AreaPoint[]) => {
    const heights = points.map(([x, y]) => groundHeight(x, y)).filter((value): value is number => value !== undefined && value !== null && Number.isFinite(value));

    return heights.length ? heights.reduce((sum, value) => sum + value, 0) / heights.length : undefined;
  };
  const before = mean(from);
  const after = mean(to);

  return before === undefined || after === undefined ? height : Math.max(0, Math.round(height + after - before));
};

const roundPoints = (points: readonly AreaPoint[]): AreaPoint[] => points.map(([x, y]) => [roundTo(x), roundTo(y)]);

const roundLines = (lines: readonly MapRiverLine[]): MapRiverLine[] =>
  lines.map(({ a, b }) => ({ a: [roundTo(a[0]), roundTo(a[1])], b: [roundTo(b[0]), roundTo(b[1])] }));

const checkShape = (target: WaterTarget, shape: { points?: readonly AreaPoint[]; lines?: readonly MapRiverLine[] }, extent: MapExtent): string | undefined => {
  const count = (target === 'river' ? shape.lines : shape.points)?.length ?? 0;
  const outline = target === 'river' ? (shape.lines ?? []).flatMap((line) => [line.a, line.b]) : (shape.points ?? []);

  return count < MIN_POINTS[target] ? TOO_FEW_WATER_POINTS[target] : !isOnMap(outline, extent) ? formatOutsideNotice(extent) : undefined;
};

export type WaterChange = 'movePoint' | 'addPoint' | 'removePoint' | 'move' | 'width';

const CHANGE_LABELS: Record<WaterChange, (noun: string, name: string) => string> = {
  movePoint: (noun, name) => l10n.t('Move {0} of {1}', noun === 'river' ? 'cross-section' : 'point', name),
  addPoint: (noun, name) => l10n.t('Add {0} to {1}', noun === 'river' ? 'cross-section' : 'point', name),
  removePoint: (noun, name) => l10n.t('Remove {0} of {1}', noun === 'river' ? 'cross-section' : 'point', name),
  move: (noun, name) => l10n.t('Move {0} {1}', noun, name),
  width: (_noun, name) => l10n.t('Change width of {0}', name),
};

export const buildWaterReshape = (
  terrain: TerrainView | undefined,
  thing: WaterThing,
  shape: { points?: readonly AreaPoint[]; lines?: readonly MapRiverLine[] },
  change: WaterChange,
  extent: MapExtent,
): LabelledEdits | { refusal: string } => {
  const refusal = checkShape(thing.target, shape, extent);

  if (refusal) {
    return { refusal };
  }

  const fields = thing.target === 'river' ? { lines: roundLines(shape.lines!) } : { points: roundPoints(shape.points!) };

  return {
    edits: [{ kind: 'waterSet', target: thing.target, index: thing.index, fields } as MapEdit],
    label: CHANGE_LABELS[change](WATER_NOUNS[thing.target], formatWaterName(terrain, thing)),
  };
};

export const buildWaterMove = (
  terrain: TerrainView | undefined,
  moves: readonly { thing: WaterThing; shape: { points?: readonly AreaPoint[]; lines?: readonly MapRiverLine[]; height?: number } }[],
  extent: MapExtent,
): LabelledEdits | { refusal: string } => {
  const edits: MapEdit[] = [];

  for (const { thing, shape } of moves) {
    const batch = buildWaterReshape(terrain, thing, shape, 'move', extent);

    if ('refusal' in batch) {
      return batch;
    }

    const [edit] = batch.edits as (MapEdit & { fields: Record<string, unknown> })[];

    edits.push(shape.height !== undefined && thing.target !== 'wave' ? { ...edit, fields: { ...edit.fields, height: shape.height } } : edit);
  }
  return {
    edits,
    label: moves.length === 1 ? CHANGE_LABELS.move(WATER_NOUNS[moves[0].thing.target], formatWaterName(terrain, moves[0].thing)) : l10n.t('Move {0} water things', moves.length),
  };
};

export const buildWaterAdd = <T extends WaterTarget>(
  terrain: TerrainView | undefined,
  target: T,
  fields: WaterFields<T>,
  extent: MapExtent,
): LabelledEdits | { refusal: string } => {
  const shape = fields as { points?: AreaPoint[]; lines?: MapRiverLine[] };
  const refusal = checkShape(target, shape, extent);

  if (refusal) {
    return { refusal };
  }

  const name = (fields as { name?: string }).name || pickWaterName(terrain, target);
  const rounded = target === 'river' ? { lines: roundLines(shape.lines!) } : { points: roundPoints(shape.points!) };

  return {
    edits: [{ kind: 'waterAdd', target, fields: { ...fields, ...rounded, name } } as MapEdit],
    label: l10n.t('Add {0} {1}', WATER_NOUNS[target], name),
  };
};

export const buildWaterFieldsSet = <T extends WaterTarget>(
  terrain: TerrainView | undefined,
  thing: WaterThing & { target: T },
  fields: WaterFields<T>,
): LabelledEdits => {
  const name = formatWaterName(terrain, thing);
  const keys = Object.keys(fields);
  const height = (fields as { height?: number }).height;
  const rename = (fields as { name?: string }).name;
  const label =
    keys.length === 1 && height !== undefined
      ? l10n.t('Set water height of {0} to {1}', name, height)
      : keys.length === 1 && rename !== undefined
        ? l10n.t('Rename {0} to {1}', WATER_NOUNS[thing.target], rename)
        : l10n.t('Change {0}', name);

  return { edits: [{ kind: 'waterSet', target: thing.target, index: thing.index, fields } as MapEdit], label };
};

export const buildWaterDelete = (terrain: TerrainView | undefined, things: readonly WaterThing[]): LabelledEdits => ({
  edits: things.map(({ target, index }): MapEdit => ({ kind: 'waterDelete', target, index })),
  label:
    things.length === 1
      ? l10n.t('Delete {0} {1}', WATER_NOUNS[things[0].target], formatWaterName(terrain, things[0]))
      : l10n.t('Delete {0} water things', things.length),
});

export const WATER_HANDLE_PIXELS = 6;

export type WaterHandle = { kind: 'vertex' | 'midpoint'; at: number } | { kind: 'bank'; at: number; side: 'a' | 'b' } | { kind: 'centre' };

export const listWaterMidpoints = (points: readonly AreaPoint[], isClosed: boolean): AreaPoint[] =>
  points.slice(0, isClosed ? points.length : -1).map(([ax, ay], at) => {
    const [bx, by] = points[(at + 1) % points.length];

    return [(ax + bx) / 2, (ay + by) / 2];
  });

export const getWaterCentre = (points: readonly AreaPoint[]): AreaPoint => {
  const count = Math.max(points.length, 1);

  return [points.reduce((sum, [x]) => sum + x, 0) / count, points.reduce((sum, [, y]) => sum + y, 0) / count];
};

export const findWaterHandle = (
  terrain: TerrainView | undefined,
  thing: WaterThing,
  toClient: (x: number, y: number) => [number, number] | undefined,
  [clientX, clientY]: readonly [number, number],
): WaterHandle | undefined => {
  const near = (point: readonly [number, number], radius = WATER_HANDLE_PIXELS) => {
    const at = toClient(point[0], point[1]);

    return !!at && Math.hypot(at[0] - clientX, at[1] - clientY) <= radius;
  };
  const points = getWaterPoints(terrain, thing);
  const vertex = points.findIndex((point) => near(point));

  if (vertex >= 0) {
    return { kind: 'vertex', at: vertex };
  }
  if (thing.target === 'river') {
    const lines = terrain?.rivers[thing.index]?.lines ?? [];

    for (const [at, line] of lines.entries()) {
      if (near(line.a)) {
        return { kind: 'bank', at, side: 'a' };
      }
      if (near(line.b)) {
        return { kind: 'bank', at, side: 'b' };
      }
    }
  }

  const midpoint = listWaterMidpoints(points, thing.target === 'lake').findIndex((point) => near(point, WATER_HANDLE_PIXELS - 1));

  if (midpoint >= 0) {
    return { kind: 'midpoint', at: midpoint };
  }
  return points.length && near(getWaterCentre(points), WATER_HANDLE_PIXELS + 2) ? { kind: 'centre' } : undefined;
};

export const listWaterOutlines = (terrain: TerrainView | undefined): { thing: WaterThing; points: AreaPoint[]; isClosed: boolean }[] => [
  ...(terrain?.water ?? []).map((lake, index) => ({ thing: { target: 'lake' as const, index }, points: lake.points, isClosed: true })),
  ...(terrain?.rivers ?? []).map((river, index) => ({ thing: { target: 'river' as const, index }, points: getRiverOutline(river.lines), isClosed: true })),
  ...(terrain?.waves ?? []).map((wave, index) => ({ thing: { target: 'wave' as const, index }, points: wave.points, isClosed: false })),
];
