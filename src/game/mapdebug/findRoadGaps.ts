import { ROAD_END, ROAD_START } from '../../formats/map/mapRoads';
import type { DebugCheckResult, DebugFinding } from './debugFinding';
import { l10n } from '../../core/l10n';

export const ROAD_GAP = 10;

const MAX_LISTED_GAPS = 200;

export interface DebugRoadPoint {
  x: number;
  y: number;
  template: string;
  flags: number;
}

export interface RoadGaps extends DebugCheckResult {
  id: 'roads';
  lines: number[];
  points: [number, number][];
}

interface RoadEnd {
  x: number;
  y: number;
  type: string;
}

export const findRoadGaps = (objects: readonly DebugRoadPoint[]): RoadGaps => {
  const ends: RoadEnd[] = [];

  objects.forEach((object, index) => {
    const next = objects[index + 1];

    if (object.flags & ROAD_START && next && next.flags & ROAD_END) {
      const type = object.template.toLowerCase();

      ends.push({ x: object.x, y: object.y, type }, { x: next.x, y: next.y, type });
    }
  });
  const exact = new Map<string, number>();
  const keyOf = (end: RoadEnd) => `${end.type}|${end.x + 0}|${end.y + 0}`;

  for (const end of ends) {
    exact.set(keyOf(end), (exact.get(keyOf(end)) ?? 0) + 1);
  }
  const free = ends.filter((end) => exact.get(keyOf(end)) === 1);
  const buckets = new Map<string, RoadEnd[]>();
  const bucketOf = (type: string, column: number, row: number) => `${type}|${column}|${row}`;

  for (const end of free) {
    const key = bucketOf(end.type, Math.floor(end.x / ROAD_GAP), Math.floor(end.y / ROAD_GAP));

    buckets.set(key, [...(buckets.get(key) ?? []), end]);
  }
  const lines: number[] = [];
  const findings: DebugFinding[] = [];
  const paired = new Set<RoadEnd>();

  for (const end of free) {
    if (paired.has(end)) {
      continue;
    }
    const column = Math.floor(end.x / ROAD_GAP);
    const row = Math.floor(end.y / ROAD_GAP);
    let nearest: RoadEnd | undefined;
    let distance = ROAD_GAP;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const other of buckets.get(bucketOf(end.type, column + dx, row + dy)) ?? []) {
          const apart = Math.hypot(other.x - end.x, other.y - end.y);

          if (other !== end && !paired.has(other) && apart < distance) {
            nearest = other;
            distance = apart;
          }
        }
      }
    }
    if (!nearest) {
      continue;
    }
    paired.add(end).add(nearest);
    lines.push(end.x, end.y, nearest.x, nearest.y);
    findings.push({
      severity: 'warning',
      message: l10n.t('Two {0} road ends {1} and do not join; snap one onto the other', end.type, distance < 0.1 ? l10n.t('almost touch') : l10n.t('lie {0} apart', distance.toFixed(1))),
      at: [(end.x + nearest.x) / 2, (end.y + nearest.y) / 2],
    });
  }
  return { id: 'roads', findings: findings.slice(0, MAX_LISTED_GAPS), lines, points: findings.map((finding) => finding.at) };
};
