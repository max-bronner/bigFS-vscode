import { CELL_SIZE } from '../../../formats/map/mapGround';
import { getSegmentDistance } from '../../../core/getSegmentDistance';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';

const OPEN_CELLS: [number, number] = [23_500, 29_000];

const SHORE_ROOM = 215;
const EDGE_ROOM = 155;

const MOST_SHARE = 0.46;

const GULF_SHAPE = 0.36;
const GULF_REACH = 0.7;

const FROM_SHORE = 640;
const BY_SHORE = 1050;

const STARTS_APART = [1500, 1300, 1120, 980];
const START_TRIES = 240;
const LAYOUT_TRIES = 12;
const SEA_TRIES = 40;

const STEP = 60;

export interface WideSea {
  starts: WorldPoint[];
  measure: (point: WorldPoint) => number;
}

export interface WideSeaInput {
  anchors: LayoutAnchors;
  isFree: boolean;
  margin: number;
  seed: number;
}

export const planWideSea = ({ anchors, isFree, margin, seed }: WideSeaInput): WideSea | undefined => {
  const random = createRandom(seed, 0x51dea);
  const [width, height] = anchors.size;
  const shorter = Math.min(width, height);
  const points: WorldPoint[] = [];

  for (let y = STEP / 2; y < height; y += STEP) {
    for (let x = STEP / 2; x < width; x += STEP) {
      points.push([x, y]);
    }
  }
  const cellsPerPoint = (STEP / CELL_SIZE) ** 2;
  const toEdge = ([x, y]: WorldPoint) => Math.min(x, y, width - x, height - y);
  const grow = (from: WorldPoint, to: WorldPoint, least: number): ((point: WorldPoint) => number) | undefined => {
    const wanted = OPEN_CELLS[0] + (OPEN_CELLS[1] - OPEN_CELLS[0]) * random.next();

    for (let radius = least; radius < shorter * 0.75; radius += 40) {
      const measure = (point: WorldPoint) => Math.min(...anchors.getImages(...point).map((image) => getSegmentDistance(image, from, to))) - radius;
      const open = points.filter((point) => measure(point) < -SHORE_ROOM && toEdge(point) > EDGE_ROOM).length * cellsPerPoint;

      if (points.filter((point) => measure(point) < 0).length > points.length * MOST_SHARE) {
        return undefined;
      }
      if (open >= wanted) {
        return measure;
      }
    }
    return undefined;
  };
  const draw = () => {
    const kind = random.next();
    const side = Math.floor(random.next() * 4);
    const along = 0.3 + 0.4 * random.next();
    const onEdge = (share: number, inset: number): WorldPoint =>
      side === 0 ? [inset, height * share] : side === 1 ? [width * share, inset] : side === 2 ? [width - inset, height * share] : [width * share, height - inset];

    if (kind < 0.35) {
      return grow(onEdge(along - 0.08, 0), onEdge(along + 0.08, 0), shorter * 0.25);
    }
    if (kind < 0.65) {
      const [x, y]: WorldPoint = [side % 2 ? width : 0, side > 1 ? height : 0];

      return grow([x, y], [x + (width / 2 - x) * 0.3, y + (height / 2 - y) * 0.3], shorter * 0.25);
    }
    const reach = shorter * (GULF_REACH - 0.18 * random.next());
    const halfWidth = reach * GULF_SHAPE;

    return grow(onEdge(along, 0), onEdge(along + (random.next() - 0.5) * 0.3, reach - halfWidth), Math.max(560, halfWidth * 0.7));
  };
  const isJoined = (measure: (point: WorldPoint) => number, starts: readonly WorldPoint[]): boolean => {
    const columns = Math.floor((width - STEP / 2 - 1e-6) / STEP) + 1;
    const isLand = points.map((point) => measure(point) > 260);
    const cellOf = ([x, y]: WorldPoint) => Math.min(points.length - 1, Math.floor(y / STEP) * columns + Math.min(columns - 1, Math.floor(x / STEP)));
    const seen = new Set([cellOf(starts[0])]);

    for (const at of seen) {
      const column = at % columns;

      for (const next of [column ? at - 1 : -1, column < columns - 1 ? at + 1 : -1, at - columns, at + columns]) {
        if (isLand[next]) {
          seen.add(next);
        }
      }
    }
    return starts.every((start) => seen.has(cellOf(start)));
  };
  const layStarts = (measure: (point: WorldPoint) => number): WorldPoint[] | undefined => {
    for (const apart of STARTS_APART) {
      for (let layout = 0; layout < LAYOUT_TRIES; layout++) {
        const starts: WorldPoint[] = [];

        for (let attempt = 0; attempt < START_TRIES && starts.length < anchors.starts.length; attempt++) {
          const start: WorldPoint = [Math.round(margin + random.next() * (width - 2 * margin)), Math.round(margin + random.next() * (height - 2 * margin))];
          const off = measure(start);

          if (off >= FROM_SHORE && (starts.length > 1 || off <= BY_SHORE) && starts.every(([x, y]) => Math.hypot(x - start[0], y - start[1]) >= apart)) {
            starts.push(start);
          }
        }
        if (starts.length === anchors.starts.length && isJoined(measure, starts)) {
          return starts;
        }
      }
    }
    return undefined;
  };

  for (let attempt = 0; attempt < SEA_TRIES; attempt++) {
    const measure = draw();
    const starts = measure && (isFree ? layStarts(measure) : anchors.starts);

    if (measure && starts && starts.every((start) => measure(start) >= FROM_SHORE - 60) && (isFree || isJoined(measure, starts))) {
      return { starts, measure };
    }
  }
  return undefined;
};
