import { CELL_SIZE, type TerrainSource } from './terrainChunk';
import { getMaxCellHeight, getSurfaceNormal } from './terrainSurface';

export const ROAD_START_FLAG = 0x2;
export const ROAD_END_FLAG = 0x4;
export const ROAD_END_CAP_FLAG = 0x80;
export const STRAIGHT_BAND_V = 85 / 512;
export const JUNCTION_CELL_U = 425 / 512;
export const TEE_CELL_V = 255 / 512;
export const CROSSROADS_CELL_V = 425 / 512;
export const JUNCTION_WIDTH_ADJUSTMENT = 1.03;
export const JUNCTION_SLANT_COSINE = 0.5;
export const JUNCTION_STRAIGHT_COSINE = 0.866;
export const END_CAP_CELL_U = 106 / 512;
export const END_CAP_CELL_V = 425 / 512;
export const END_CAP_LENGTH = 48 / 128;
export const END_CAP_WIDTH = 1 + 8 / 128;
export const END_CAP_OVERHANG = 0.65;
export const TEXTURE_REPEAT_WIDTHS = 4;
export const ROAD_LIFT = 0.078125;
export const DEGENERATE_NUDGE = 0.25;
export const MAX_MITRE = 4;

const MAX_STATIONS = 2048;
const MAX_COLUMNS = 64;
const MAX_QUAD_VERTICES = 8192;
export const ROAD_VERTEX_FLOATS = 8;

type Point = [number, number];

export interface RoadStyle {
  width: number;
  widthInTexture: number;
}

export const getHalfWidth = ({ width, widthInTexture }: RoadStyle): number | undefined => {
  const scale = Math.min(Math.max(widthInTexture, 0), 1);

  return Number.isFinite(width) && width > 0 && scale > 0 ? (width * scale) / 2 : undefined;
};

export interface RoadPoint {
  x: number;
  y: number;
  flags: number;
  template: string;
}

export interface RoadMesh {
  name: string;
  style: RoadStyle;
  vertices: Float32Array;
  indices: Uint32Array;
  segments: number;
}

export interface RoadStats {
  segments: number;
  drawn: number;
  undeclared: string[];
  unusableWidth: number;
  mitred: number;
  mitreCapped: number;
  tees: number;
  crossroads: number;
  endCaps: number;
  junctionsLeftSquare: number;
  fiveOrMore: number;
  reoriented: number;
  triangles: number;
}

interface Prepared {
  type: number;
  start: Point;
  end: Point;
  dir: Point;
  normal: Point;
  centres: [Point | undefined, Point | undefined];
  corners: [Point | undefined, Point | undefined, Point | undefined, Point | undefined];
  caps: [boolean, boolean];
}

type End = 0 | 1;
type EndRef = [index: number, end: End];

interface Quad {
  corners: [Point, Point, Point, Point];
  origin: Point;
  uAxis: Point;
  vAxis: Point;
  uOffset: number;
  vOffset: number;
  scale: number;
}

const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const scale2 = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const turnSign = (a: Point, b: Point) => Math.sign(cross(a, b));
const left90 = (a: Point): Point => [-a[1], a[0]];
const right90 = (a: Point): Point => [a[1], -a[0]];
const unit = (a: Point): Point | undefined => {
  const length = Math.hypot(a[0], a[1]);

  return Number.isFinite(length) && length > 0 ? [a[0] / length, a[1] / length] : undefined;
};
const lerp2 = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];

export const pairRoadSegments = (objects: readonly Pick<RoadPoint, 'flags'>[]): [first: number, second: number][] => {
  const pairs: [number, number][] = [];

  objects.forEach((object, index) => {
    if ((object.flags & ROAD_START_FLAG) !== 0 && ((objects[index + 1]?.flags ?? 0) & ROAD_END_FLAG) !== 0) {
      pairs.push([index, index + 1]);
    }
  });
  return pairs;
};

const pointOf = (entry: Prepared, end: End) => (end === 0 ? entry.start : entry.end);
const endKey = (entry: Prepared, end: End) => {
  const [x, y] = pointOf(entry, end);

  return `${entry.type}|${x === 0 ? 0 : x}|${y === 0 ? 0 : y}`;
};
const bucketEnds = (prepared: readonly Prepared[]) => {
  const buckets = new Map<string, EndRef[]>();

  prepared.forEach((entry, index) => {
    for (const end of [0, 1] as End[]) {
      const key = endKey(entry, end);

      buckets.set(key, [...(buckets.get(key) ?? []), [index, end]]);
    }
  });
  return buckets;
};
const isSameSpan = (prepared: readonly Prepared[], a: number, b: number) => {
  const [a0, a1, b0, b1] = [endKey(prepared[a], 0), endKey(prepared[a], 1), endKey(prepared[b], 0), endKey(prepared[b], 1)];

  return (a0 === b0 && a1 === b1) || (a0 === b1 && a1 === b0);
};
const turnRound = (entry: Prepared) => {
  [entry.start, entry.end] = [entry.end, entry.start];
  entry.caps = [entry.caps[1], entry.caps[0]];
  entry.dir = [-entry.dir[0], -entry.dir[1]];
  entry.normal = [-entry.normal[0], -entry.normal[1]];
};

const orientChains = (prepared: Prepared[]): number => {
  const buckets = bucketEnds(prepared);
  const turn = new Array<boolean>(prepared.length).fill(false);
  const settled = new Array<boolean>(prepared.length).fill(false);

  for (let seed = 0; seed < prepared.length; seed++) {
    if (settled[seed]) {
      continue;
    }
    settled[seed] = true;

    const stack = [seed];

    while (stack.length) {
      const index = stack.pop()!;

      for (const mine of [0, 1] as End[]) {
        const ends = buckets.get(endKey(prepared[index], mine));

        if (ends?.length !== 2) {
          continue;
        }

        const other = ends.find(([at]) => at !== index);

        if (!other) {
          continue;
        }

        const [at, theirs] = other;
        const here = (turn[index] ? 1 - mine : mine) as End;
        const wanted = isSameSpan(prepared, index, at) ? here : ((1 - here) as End);

        if (!settled[at]) {
          settled[at] = true;
          turn[at] = theirs !== wanted;
          stack.push(at);
        }
      }
    }
  }

  let turned = 0;

  turn.forEach((isTurned, index) => {
    if (isTurned) {
      turnRound(prepared[index]);
      turned++;
    }
  });
  return turned;
};

const outgoing = (prepared: readonly Prepared[], [index, end]: EndRef): Point =>
  end === 0 ? prepared[index].dir : [-prepared[index].dir[0], -prepared[index].dir[1]];

const setCorners = (prepared: Prepared[], [index, end]: EndRef, [p, q]: [Point, Point]) => {
  const entry = prepared[index];
  const side = (point: Point) => dot(sub(point, entry.start), entry.normal);
  const [left, right] = side(p) >= side(q) ? [p, q] : [q, p];
  const base = end === 0 ? 0 : 2;

  entry.corners[base] = left;
  entry.corners[base + 1] = right;
};

const setCentre = (prepared: Prepared[], [index, end]: EndRef, centre: Point) => {
  prepared[index].centres[end] = centre;
};

export const getMitrePoints = (first: Point, second: Point, point: Point, halfWidth: number): [Point, Point] | undefined => {
  const nA = right90(first);
  const nB = left90(second);
  const m = unit(add(nA, nB));

  if (!m) {
    return undefined;
  }

  const cosine = dot(m, nA);

  if (!(Number.isFinite(cosine) && cosine > 1 / MAX_MITRE)) {
    return undefined;
  }

  const reach = halfWidth / cosine;

  return [add(point, scale2(m, reach)), sub(point, scale2(m, reach))];
};

const junctionQuad = (point: Point, axis: Point, back: number, reach: number, scale: number, vOffset: number): Quad => {
  const normal = left90(axis);
  const tail = sub(point, scale2(axis, back));
  const head = add(point, scale2(axis, reach));
  const side = scale2(normal, reach);

  return {
    corners: [add(tail, side), sub(tail, side), add(head, side), sub(head, side)],
    origin: point,
    uAxis: axis,
    vAxis: normal,
    uOffset: JUNCTION_CELL_U,
    vOffset,
    scale,
  };
};

const isYLegs = (base: Point, x: Point, y: Point) => {
  const [sx, sy] = [turnSign(base, x), turnSign(base, y)];
  const ahead = left90(base);

  return sx !== sy && sx + sy === 0 && turnSign(ahead, x) === 1 && turnSign(ahead, y) === 1;
};
const isY = ([a, b, c]: [Point, Point, Point]) =>
  !(dot(a, b) < -JUNCTION_STRAIGHT_COSINE || dot(a, c) < -JUNCTION_STRAIGHT_COSINE || dot(c, b) < -JUNCTION_STRAIGHT_COSINE) &&
  (isYLegs(a, b, c) || isYLegs(c, a, b) || isYLegs(b, a, c));

interface RoadType {
  name: string;
  style: RoadStyle;
  halfWidth: number;
}

const tee = (prepared: Prepared[], ends: [EndRef, EndRef, EndRef], point: Point, road: RoadType, stats: RoadStats): Quad | undefined => {
  const [e0, e1, e2] = ends;
  const [d0, d1, d2] = ends.map((end) => outgoing(prepared, end));

  if (isY([d0, d1, d2])) {
    stats.junctionsLeftSquare++;
    return undefined;
  }

  const [d01, d02, d21] = [dot(d0, d1), dot(d0, d2), dot(d2, d1)];
  const [[first, a], [second, b], [stem, c]]: [EndRef, Point][] =
    d01 < d02
      ? d01 < d21
        ? [[e0, d0], [e1, d1], [e2, d2]]
        : [[e2, d2], [e1, d1], [e0, d0]]
      : d02 < d21
        ? [[e0, d0], [e2, d2], [e1, d1]]
        : [[e2, d2], [e1, d1], [e0, d0]];
  const through = unit(sub(b, a));

  if (!through) {
    return undefined;
  }
  if (Math.abs(dot(through, c)) > JUNCTION_SLANT_COSINE) {
    stats.junctionsLeftSquare++;
    return undefined;
  }

  const up = scale2(through, road.style.width / 2);
  const turn = cross(up, c) >= 0 ? left90(up) : right90(up);
  const across = scale2(left90(through), road.halfWidth);
  const along = scale2(through, road.halfWidth);

  for (const [end, centre, offset] of [
    [first, sub(point, up), across],
    [second, add(point, up), across],
    [stem, add(point, turn), along],
  ] as [EndRef, Point, Point][]) {
    setCentre(prepared, end, centre);
    setCorners(prepared, end, [add(centre, offset), sub(centre, offset)]);
  }
  stats.tees++;

  const axis = unit(turn);

  return axis && junctionQuad(point, axis, road.halfWidth, (JUNCTION_WIDTH_ADJUSTMENT * road.style.width) / 2, road.style.width, TEE_CELL_V);
};

const crossroads = (prepared: Prepared[], ends: [EndRef, EndRef, EndRef, EndRef], point: Point, road: RoadType, stats: RoadStats): Quad | undefined => {
  const [e0, e1, e2, e3] = ends;
  const [d0, d1, d2, d3] = ends.map((end) => outgoing(prepared, end));
  let chosen = 0;
  let best = Infinity;

  [dot(d0, d1), dot(d0, d2), dot(d0, d3), dot(d1, d2), dot(d1, d3), dot(d2, d3)].forEach((value, slot) => {
    if (value < best) {
      best = value;
      chosen = slot;
    }
  });

  const orders: [EndRef, Point][][] = [
    [[e0, d0], [e1, d1], [e2, d2], [e3, d3]],
    [[e0, d0], [e2, d2], [e1, d1], [e3, d3]],
    [[e0, d0], [e3, d3], [e2, d2], [e1, d1]],
    [[e1, d1], [e2, d2], [e0, d0], [e3, d3]],
    [[e1, d1], [e3, d3], [e0, d0], [e2, d2]],
    [[e2, d2], [e3, d3], [e0, d0], [e1, d1]],
  ];
  const [[first, a], [second, b], [third, c], [fourth]] = orders[chosen];
  const align = unit(sub(b, a));

  if (!align) {
    return undefined;
  }

  const axis = scale2(align, road.style.width / 2);
  const turn = cross(axis, c) >= 0 ? left90(axis) : right90(axis);
  const across = scale2(left90(align), road.halfWidth);
  const along = scale2(align, road.halfWidth);

  for (const [end, centre, offset] of [
    [first, sub(point, axis), across],
    [second, add(point, axis), across],
    [third, add(point, turn), along],
    [fourth, sub(point, turn), along],
  ] as [EndRef, Point, Point][]) {
    setCentre(prepared, end, centre);
    setCorners(prepared, end, [add(centre, offset), sub(centre, offset)]);
  }
  stats.crossroads++;

  const pieceAxis: Point = align[0] < 0 ? [-align[0], -align[1]] : align;
  const reach = (JUNCTION_WIDTH_ADJUSTMENT * road.style.width) / 2;

  return junctionQuad(point, pieceAxis, reach, reach, road.style.width, CROSSROADS_CELL_V);
};

const endCap = (prepared: readonly Prepared[], end: EndRef, point: Point, road: RoadType, stats: RoadStats): Quad | undefined => {
  if (!prepared[end[0]].caps[end[1]]) {
    return undefined;
  }

  const alongUnit = outgoing(prepared, end);
  const width = road.style.width;
  const along = scale2(alongUnit, width * END_CAP_LENGTH);
  const across = scale2(left90(alongUnit), width * END_CAP_WIDTH * 0.5);
  const tail = sub(point, scale2(along, END_CAP_OVERHANG));
  const head = add(tail, along);

  stats.endCaps++;
  return {
    corners: [add(tail, across), sub(tail, across), add(head, across), sub(head, across)],
    origin: point,
    uAxis: alongUnit,
    vAxis: left90(alongUnit),
    uOffset: END_CAP_CELL_U,
    vOffset: END_CAP_CELL_V,
    scale: width,
  };
};

const segmentQuad = (entry: Prepared, road: RoadType): Quad => {
  let start = entry.centres[0] ?? entry.start;
  let end = entry.centres[1] ?? entry.end;

  if (dot(sub(end, start), entry.dir) <= 0) {
    start = entry.start;
    end = entry.end;
  }

  const axis = unit(sub(end, start)) ?? entry.dir;
  const normal = left90(axis);
  const offset = scale2(normal, road.halfWidth);
  const corners: Quad['corners'] = [add(start, offset), sub(start, offset), add(end, offset), sub(end, offset)];

  entry.corners.forEach((moved, slot) => {
    if (moved) {
      corners[slot] = moved;
    }
  });
  return { corners, origin: start, uAxis: axis, vAxis: normal, uOffset: 0, vOffset: STRAIGHT_BAND_V, scale: road.style.width };
};

const widthOf = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const divisions = (extent: number, roundUp: boolean, cap: number) => {
  const cells = extent / CELL_SIZE;

  if (!Number.isFinite(cells) || cells <= 0) {
    return 2;
  }
  return Math.min(Math.max(Math.min(roundUp ? Math.ceil(cells) : Math.floor(cells), cap) + 1, 2), cap);
};

const buildQuad = (source: TerrainSource, quad: Quad, vertices: number[], indices: number[]) => {
  const [startLeft, startRight, endLeft, endRight] = quad.corners;
  const span = sub(midpoint(endLeft, endRight), midpoint(startLeft, startRight));
  let stations = divisions(Math.hypot(span[0], span[1]), false, MAX_STATIONS);
  const widest = Math.max(widthOf(startLeft, startRight), widthOf(endLeft, endRight));
  const columns = 2;
  const probes = Math.max(divisions(widest, true, MAX_COLUMNS), columns);

  stations = Math.min(stations, Math.floor(MAX_QUAD_VERTICES / columns));

  const repeat = TEXTURE_REPEAT_WIDTHS * quad.scale;
  const base = vertices.length / ROAD_VERTEX_FLOATS;

  for (let station = 0; station < stations; station++) {
    const t = station / Math.max(stations - 1, 1);
    const left = lerp2(startLeft, endLeft, t);
    const right = lerp2(startRight, endRight, t);
    const heights = Array.from({ length: probes }, (_, probe) => {
      const [x, y] = lerp2(left, right, probe / Math.max(probes - 1, 1));

      return getMaxCellHeight(source, x, y);
    });
    const present = heights.filter((height): height is number => height !== undefined);
    const top = present.length ? Math.max(...present) : 0;

    for (let column = 0; column < columns; column++) {
      const point = lerp2(left, right, column / (columns - 1));
      const fromOrigin = sub(point, quad.origin);
      const [u, v] =
        Number.isFinite(repeat) && repeat !== 0
          ? [quad.uOffset + dot(quad.uAxis, fromOrigin) / repeat, quad.vOffset - dot(quad.vAxis, fromOrigin) / repeat]
          : [quad.uOffset, quad.vOffset];

      vertices.push(point[0], point[1], top + ROAD_LIFT, ...(getSurfaceNormal(source, point[0], point[1]) ?? [0, 0, 1]), u, v);
    }
  }
  for (let station = 0; station + 1 < stations; station++) {
    const a = base + station * columns;
    const c = a + columns;

    indices.push(a, a + 1, c, a + 1, c + 1, c);
  }
};

export const buildRoads = (
  source: TerrainSource,
  objects: readonly RoadPoint[],
  styleOf: (name: string) => RoadStyle | undefined,
): { meshes: RoadMesh[]; stats: RoadStats } => {
  const stats: RoadStats = {
    segments: 0,
    drawn: 0,
    undeclared: [],
    unusableWidth: 0,
    mitred: 0,
    mitreCapped: 0,
    tees: 0,
    crossroads: 0,
    endCaps: 0,
    junctionsLeftSquare: 0,
    fiveOrMore: 0,
    reoriented: 0,
    triangles: 0,
  };
  const resolved = new Map<string, number | 'undeclared' | 'unusable'>();
  const types: RoadType[] = [];
  const prepared: Prepared[] = [];
  const pairs = pairRoadSegments(objects);

  stats.segments = pairs.length;
  for (const [first, second] of pairs) {
    const head = objects[first];
    const key = head.template.toLowerCase();
    let type = resolved.get(key);

    if (type === undefined) {
      const style = styleOf(key);
      const halfWidth = style && getHalfWidth(style);

      if (!style) {
        type = 'undeclared';
        stats.undeclared.push(key);
      } else if (halfWidth === undefined) {
        type = 'unusable';
      } else {
        types.push({ name: head.template, style, halfWidth });
        type = types.length - 1;
      }
      resolved.set(key, type);
    }
    if (type === 'unusable') {
      stats.unusableWidth++;
    }
    if (typeof type !== 'number') {
      continue;
    }

    const tail = objects[second];
    const start: Point = [head.x, head.y];
    let end: Point = [tail.x, tail.y];

    if (![...start, ...end].every(Number.isFinite)) {
      continue;
    }
    if (start[0] === end[0] && start[1] === end[1]) {
      end = [Math.fround(start[0] + DEGENERATE_NUDGE), end[1]];
    }

    const dir = unit(sub(end, start));

    if (!dir) {
      continue;
    }
    prepared.push({
      type,
      start,
      end,
      dir,
      normal: left90(dir),
      centres: [undefined, undefined],
      corners: [undefined, undefined, undefined, undefined],
      caps: [(head.flags & ROAD_END_CAP_FLAG) !== 0, (tail.flags & ROAD_END_CAP_FLAG) !== 0],
    });
  }

  stats.reoriented = orientChains(prepared);

  const pieces: [number, Quad][] = [];

  for (const ends of bucketEnds(prepared).values()) {
    const [index, end] = ends[0];
    const road = types[prepared[index].type];
    const point = pointOf(prepared[index], end);
    let piece: Quad | undefined;

    if (ends.length === 1) {
      piece = endCap(prepared, ends[0], point, road, stats);
    } else if (ends.length === 2) {
      const pair = getMitrePoints(outgoing(prepared, ends[0]), outgoing(prepared, ends[1]), point, road.halfWidth);

      if (pair) {
        stats.mitred++;
        ends.forEach((each) => setCorners(prepared, each, pair));
      } else {
        stats.mitreCapped++;
      }
    } else if (ends.length === 3) {
      piece = tee(prepared, ends as [EndRef, EndRef, EndRef], point, road, stats);
    } else if (ends.length === 4) {
      piece = crossroads(prepared, ends as [EndRef, EndRef, EndRef, EndRef], point, road, stats);
    } else {
      stats.fiveOrMore++;
    }
    if (piece) {
      pieces.push([prepared[index].type, piece]);
    }
  }

  const built = types.map(() => ({ vertices: [] as number[], indices: [] as number[], segments: 0 }));

  for (const entry of prepared) {
    const mesh = built[entry.type];

    buildQuad(source, segmentQuad(entry, types[entry.type]), mesh.vertices, mesh.indices);
    mesh.segments++;
    stats.drawn++;
  }
  for (const [type, quad] of pieces) {
    buildQuad(source, quad, built[type].vertices, built[type].indices);
  }

  const meshes = types
    .map((road, at) => ({
      name: road.name,
      style: road.style,
      vertices: Float32Array.from(built[at].vertices),
      indices: Uint32Array.from(built[at].indices),
      segments: built[at].segments,
    }))
    .filter((mesh) => mesh.indices.length);

  stats.triangles = meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0);
  return { meshes, stats };
};
