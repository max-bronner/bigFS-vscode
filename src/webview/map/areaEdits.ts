import { labelAddArea, labelAddPoint, labelMoveArea, labelMovePoint, labelRemovePoint } from './editLabels';
import { roundTo } from './mapModel';
import type { MapView, TriggerAreaView } from './protocol';
import { checkRename } from './renameEdits';
import type { LabelledEdits } from './selectionEdits';
import { listSelected } from './mapSelection';
import type { MapThingId } from './mapSelection';
import { l10n } from '../../core/l10n';

export const MIN_AREA_POINTS = 3;

export const TOO_FEW_POINTS = l10n.t('An area needs at least 3 points.');

export type MapExtent = readonly [number, number, number, number];

export type AreaPoint = [number, number];

export const formatOutsideNotice = ([minX, minY, maxX, maxY]: MapExtent): string =>
  l10n.t('Outside the map: points must lie within the map\'s {0}–{1} × {2}–{3}.', Math.round(minX), Math.round(maxX), Math.round(minY), Math.round(maxY));

export const isOnMap = (points: readonly (readonly [number, number])[], [minX, minY, maxX, maxY]: MapExtent): boolean =>
  points.every(([x, y]) => x >= minX && x <= maxX && y >= minY && y <= maxY);

export const pickAreaName = (taken: ReadonlySet<string>, prefix = 'Area'): string => {
  const stem = prefix.trim() || 'Area';
  const lower = new Set([...taken].map((name) => name.toLowerCase()));
  let number = taken.size + 1;

  while (lower.has(`${stem} ${number}`.toLowerCase())) {
    number++;
  }
  return `${stem} ${number}`;
};

export const getAreaCentre = (points: readonly (readonly [number, number])[]): AreaPoint => {
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;

  for (let at = 0, back = points.length - 1; at < points.length; back = at++) {
    const [ax, ay] = points[back];
    const [bx, by] = points[at];
    const cross = ax * by - bx * ay;

    twiceArea += cross;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
  }
  if (Math.abs(twiceArea) < 1e-6) {
    const count = Math.max(1, points.length);

    return [points.reduce((sum, [x]) => sum + x, 0) / count, points.reduce((sum, [, y]) => sum + y, 0) / count];
  }
  return [cx / (3 * twiceArea), cy / (3 * twiceArea)];
};

export const listMidpoints = (points: readonly (readonly [number, number])[]): AreaPoint[] =>
  points.map(([ax, ay], at) => {
    const [bx, by] = points[(at + 1) % points.length];

    return [(ax + bx) / 2, (ay + by) / 2];
  });

export const moveAreaPoint = (points: readonly AreaPoint[], at: number, to: AreaPoint): AreaPoint[] =>
  points.map((point, index) => (index === at ? to : point));

export const insertAreaPoint = (points: readonly AreaPoint[], edge: number, point: AreaPoint): AreaPoint[] => [
  ...points.slice(0, edge + 1),
  point,
  ...points.slice(edge + 1),
];

export const removeAreaPoint = (points: readonly AreaPoint[], at: number): AreaPoint[] | undefined =>
  points.length <= MIN_AREA_POINTS ? undefined : points.filter((_, index) => index !== at);

export const moveArea = (points: readonly AreaPoint[], [dx, dy]: readonly [number, number]): AreaPoint[] =>
  points.map(([x, y]) => [x + dx, y + dy]);

export const snapAreaPoint = ([x, y]: readonly [number, number], grid: number | undefined): AreaPoint =>
  grid ? [Math.round(x / grid) * grid, Math.round(y / grid) * grid] : [roundTo(x), roundTo(y)];

export type AreaChange = 'movePoint' | 'addPoint' | 'removePoint' | 'move';

const LABELS: Record<AreaChange, (name: string) => string> = {
  movePoint: labelMovePoint,
  addPoint: labelAddPoint,
  removePoint: labelRemovePoint,
  move: labelMoveArea,
};

export const buildAreaChange = (
  areas: readonly TriggerAreaView[],
  index: number,
  points: readonly AreaPoint[] | undefined,
  change: AreaChange,
  extent: MapExtent,
): LabelledEdits | { refusal: string } => {
  const area = areas[index];

  if (!points || points.length < MIN_AREA_POINTS) {
    return { refusal: TOO_FEW_POINTS };
  }
  if (!isOnMap(points, extent)) {
    return { refusal: formatOutsideNotice(extent) };
  }
  return {
    edits: [{ kind: 'areaSet', index, points: points.map(([x, y]) => [roundTo(x), roundTo(y)]) }],
    label: LABELS[change](area?.name ?? `Area ${index + 1}`),
  };
};

export const buildAreaAdd = (
  map: MapView,
  name: string,
  points: readonly AreaPoint[],
  extent: MapExtent,
): LabelledEdits | { refusal: string } => {
  if (points.length < MIN_AREA_POINTS) {
    return { refusal: TOO_FEW_POINTS };
  }
  if (!isOnMap(points, extent)) {
    return { refusal: formatOutsideNotice(extent) };
  }
  const refusal = checkRename(map, { kind: 'area', index: map.triggerAreas.length }, name);

  if (refusal) {
    return { refusal };
  }
  return {
    edits: [{ kind: 'areaAdd', name, points: points.map(([x, y]) => [roundTo(x), roundTo(y)]) }],
    label: labelAddArea(name),
  };
};

export const VERTEX_PICK_PIXELS = 6;
export const MIDPOINT_PICK_PIXELS = 5;
export const CENTRE_PICK_PIXELS = 8;
export type AreaHandle = { kind: 'vertex' | 'midpoint'; at: number } | { kind: 'centre' };

export const getHandledArea = (selection: ReadonlySet<MapThingId>, areaCount: number, isShown: boolean): number | undefined => {
  const areas = listSelected(selection, 'area').filter((index) => index < areaCount);

  return areas.length === 1 && isShown ? areas[0] : undefined;
};

export const findHandle = (
  points: readonly AreaPoint[],
  toClient: (x: number, y: number) => [number, number] | undefined,
  [clientX, clientY]: readonly [number, number],
): AreaHandle | undefined => {
  const near = (point: readonly [number, number], radius: number) => {
    const at = toClient(point[0], point[1]);

    return !!at && Math.hypot(at[0] - clientX, at[1] - clientY) <= radius;
  };
  const vertex = points.findIndex((point) => near(point, VERTEX_PICK_PIXELS));

  if (vertex >= 0) {
    return { kind: 'vertex', at: vertex };
  }

  const midpoint = listMidpoints(points).findIndex((point) => near(point, MIDPOINT_PICK_PIXELS));

  if (midpoint >= 0) {
    return { kind: 'midpoint', at: midpoint };
  }
  return points.length && near(getAreaCentre(points), CENTRE_PICK_PIXELS) ? { kind: 'centre' } : undefined;
};

