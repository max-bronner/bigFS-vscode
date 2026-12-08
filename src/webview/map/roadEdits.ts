import type { MapEdit } from '../../formats/map/mapEdit';
import {
  countRoads,
  readCorner,
  ROAD_END,
  ROAD_END_CAP,
  ROAD_START,
  ROAD_CORNERS,
  withCorner,
  withEndCap,
  type RoadCorner,
} from '../../formats/map/mapRoads';
import { pairRoadSegments } from '../../game/terrain/roadMesh';
import type { ObjectView } from './protocol';
import type { LabelledEdits } from './selectionEdits';
import { l10n } from '../../core/l10n';

export type RoadPointXY = [number, number];

export interface RoadSegment {
  index: number;
  start: number;
  end: number;
  template: string;
  from: RoadPointXY;
  to: RoadPointXY;
  corner: RoadCorner;
  caps: [boolean, boolean];
}

export interface RoadLimits {
  maxSegments: number;
  maxTypes: number;
}

export const ROAD_SNAP_PIXELS = 8;

export const listRoadSegments = (objects: readonly ObjectView[]): RoadSegment[] =>
  pairRoadSegments(objects).map(([start, end], index) => {
    const [a, b] = [objects[start], objects[end]];

    return {
      index,
      start,
      end,
      template: a.template,
      from: [a.x, a.y],
      to: [b.x, b.y],
      corner: readCorner(a.flags),
      caps: [(a.flags & ROAD_END_CAP) !== 0, (b.flags & ROAD_END_CAP) !== 0],
    };
  });

const isAt = (object: Pick<ObjectView, 'x' | 'y'>, [x, y]: RoadPointXY) => object.x === x && object.y === y;

export const listEndsAt = (objects: readonly ObjectView[], point: RoadPointXY): number[] =>
  objects.filter((object) => (object.flags & (ROAD_START | ROAD_END)) !== 0 && isAt(object, point)).map((object) => object.index);

export const findRoadEnd = (
  segments: readonly RoadSegment[],
  toClient: (x: number, y: number) => [number, number] | undefined,
  client: RoadPointXY,
  pixels = ROAD_SNAP_PIXELS,
): RoadPointXY | undefined => {
  let best: RoadPointXY | undefined;
  let bestDistance = pixels;

  for (const segment of segments) {
    for (const point of [segment.from, segment.to]) {
      const shown = toClient(point[0], point[1]);
      const distance = shown ? Math.hypot(shown[0] - client[0], shown[1] - client[1]) : Infinity;

      if (distance <= bestDistance) {
        best = point;
        bestDistance = distance;
      }
    }
  }
  return best;
};

export const listRoadOf = (segments: readonly RoadSegment[], index: number): number[] => {
  const seed = segments[index];

  if (!seed) {
    return [];
  }

  const type = seed.template.toLowerCase();
  const key = ([x, y]: RoadPointXY) => `${x === 0 ? 0 : x}|${y === 0 ? 0 : y}`;
  const byEnd = new Map<string, number[]>();

  for (const segment of segments) {
    if (segment.template.toLowerCase() === type) {
      for (const point of [segment.from, segment.to]) {
        byEnd.set(key(point), [...(byEnd.get(key(point)) ?? []), segment.index]);
      }
    }
  }

  const found = new Set([index]);
  const stack = [index];

  while (stack.length) {
    const segment = segments[stack.pop()!];

    for (const point of [segment.from, segment.to]) {
      for (const next of byEnd.get(key(point)) ?? []) {
        if (!found.has(next)) {
          found.add(next);
          stack.push(next);
        }
      }
    }
  }
  return [...found].sort((a, b) => a - b);
};

const formatNumber = (value: number) => value.toLocaleString('en-US');

export const checkRoadLimits = (objects: readonly ObjectView[], added: number, template: string, limits: RoadLimits): string | undefined => {
  const { segments, types } = countRoads(objects);

  if (segments + added > limits.maxSegments) {
    return l10n.t('The map has {0} road segments: the game draws no more than {1} (MaxRoadSegments)', formatNumber(segments), formatNumber(limits.maxSegments));
  }
  if (!types.has(template.toLowerCase()) && types.size + 1 > limits.maxTypes) {
    return l10n.t('The map has {0} road types: the game loads no more than {1} (MaxRoadTypes)', types.size, limits.maxTypes);
  }
  return undefined;
};

export interface RoadSegmentPlacement {
  template: string;
  from: RoadPointXY;
  to: RoadPointXY;
  corner: RoadCorner;
  endCaps: [boolean, boolean];
}

export const buildRoadAdd = (
  objects: readonly ObjectView[],
  placement: RoadSegmentPlacement,
  limits: RoadLimits,
): LabelledEdits | { refusal: string } => {
  const from: RoadPointXY = [Math.fround(placement.from[0]), Math.fround(placement.from[1])];
  const to: RoadPointXY = [Math.fround(placement.to[0]), Math.fround(placement.to[1])];

  if (from[0] === to[0] && from[1] === to[1]) {
    return { refusal: l10n.t('A road segment needs two different points') };
  }

  const refusal = checkRoadLimits(objects, 1, placement.template, limits);

  if (refusal) {
    return { refusal };
  }
  return {
    edits: [{ kind: 'roadAdd', template: placement.template, from, to, corner: placement.corner, endCaps: placement.endCaps }],
    label: l10n.t('Add road segment'),
  };
};

export const buildJointMove = (objects: readonly ObjectView[], from: RoadPointXY, to: RoadPointXY): LabelledEdits | undefined => {
  const ends = listEndsAt(objects, from);
  const x = Math.fround(to[0]);
  const y = Math.fround(to[1]);

  if (!ends.length || (x === from[0] && y === from[1])) {
    return undefined;
  }
  return {
    edits: ends.map((index): MapEdit => ({ kind: 'object', index, x, y })),
    label: ends.length === 1 ? l10n.t('Move road end') : l10n.t('Move road joint'),
  };
};

const readUniqueId = (object: ObjectView): string | undefined => {
  const value = object.properties.find((entry) => entry.key === 'uniqueID')?.value;

  return value?.type === 'string' ? value.value : undefined;
};

export const buildRoadDelete = (
  objects: readonly ObjectView[],
  segments: readonly RoadSegment[],
  indexes: readonly number[],
  isWholeRoad = false,
): LabelledEdits | undefined => {
  const chosen = [...new Set(indexes)].map((index) => segments[index]).filter((segment): segment is RoadSegment => !!segment);

  if (!chosen.length) {
    return undefined;
  }
  return {
    edits: chosen.flatMap((segment) =>
      [segment.start, segment.end].map((index): MapEdit => ({ kind: 'objectDelete', index, uniqueID: readUniqueId(objects[index]) })),
    ),
    label: isWholeRoad ? l10n.t('Delete road') : chosen.length === 1 ? l10n.t('Delete road segment') : l10n.t('Delete {0} road segments', chosen.length),
  };
};

export const buildRoadTypeChange = (
  objects: readonly ObjectView[],
  segments: readonly RoadSegment[],
  indexes: readonly number[],
  template: string,
  limits: RoadLimits,
): LabelledEdits | { refusal: string } | undefined => {
  const name = template.trim();
  const chosen = indexes.map((index) => segments[index]).filter((segment) => segment && segment.template !== name);

  if (!name || !chosen.length) {
    return undefined;
  }

  const kept = objects.filter((object) => !chosen.some((segment) => segment.start === object.index || segment.end === object.index));
  const refusal = checkRoadLimits(kept, 0, name, limits);

  if (refusal) {
    return { refusal };
  }
  return {
    edits: chosen.flatMap((segment) => [segment.start, segment.end].map((index): MapEdit => ({ kind: 'object', index, template: name }))),
    label: l10n.t('Change road type to {0}', name),
  };
};

export const buildRoadCorner = (
  objects: readonly ObjectView[],
  segments: readonly RoadSegment[],
  indexes: readonly number[],
  corner: RoadCorner,
): LabelledEdits | undefined => {
  const edits = indexes
    .map((index) => segments[index])
    .filter((segment): segment is RoadSegment => !!segment)
    .flatMap((segment) => [segment.start, segment.end])
    .flatMap((index): MapEdit[] => {
      const flags = withCorner(objects[index].flags, corner);

      return flags === objects[index].flags ? [] : [{ kind: 'object', index, flags }];
    });
  const label = ROAD_CORNERS.find((entry) => entry.corner === corner)!.label;

  return edits.length ? { edits, label: l10n.t('Set road corner to {0}', label) } : undefined;
};

export const buildRoadEndCap = (objects: readonly ObjectView[], segment: RoadSegment, end: 0 | 1, isCapped: boolean): LabelledEdits | undefined => {
  const index = end === 0 ? segment.start : segment.end;
  const flags = withEndCap(objects[index].flags, isCapped);

  return flags === objects[index].flags
    ? undefined
    : { edits: [{ kind: 'object', index, flags }], label: isCapped ? l10n.t('Add road end cap') : l10n.t('Remove road end cap') };
};
