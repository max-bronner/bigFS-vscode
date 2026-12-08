import { isRoadFlags } from '../../formats/map/mapRoads';
import { isInsidePolygon, type GroundWater, type MapGround } from '../../formats/map/mapGround';
import type { DebugCheckResult, DebugFinding } from './debugFinding';
import { l10n } from '../../core/l10n';

export const FLOAT_HEIGHT = 20;

const SURFACE_SLACK = 5;

const SAME_SPOT = 1;

export const MAX_LISTED_OBJECTS = 300;

const WAYPOINT_TEMPLATE = '*waypoints/waypoint';

export interface DebugObject {
  x: number;
  y: number;
  z: number;
  template: string;
  flags: number;
}

export interface ObjectFlaws extends DebugCheckResult {
  id: 'objects';
  points: [number, number][];
}

export const findObjectFlaws = (
  objects: readonly DebugObject[],
  ground: MapGround | undefined,
  water: readonly GroundWater[] = [],
  rivers: readonly (readonly (readonly [number, number])[])[] = [],
): ObjectFlaws => {
  const findings: DebugFinding[] = [];
  const spots = new Map<string, number>();
  const lakes = water.map((lake) => ({ height: lake.height, xs: lake.points.map(([x]) => x), ys: lake.points.map(([, y]) => y) }));
  const riverOutlines = rivers.map((outline) => ({ xs: outline.map(([x]) => x), ys: outline.map(([, y]) => y) }));
  const isOnWater = (object: DebugObject) => {
    const top = (ground?.getHeight(object.x, object.y) ?? 0) + object.z;

    return (
      lakes.some((lake) => Math.abs(lake.height - top) <= SURFACE_SLACK && isInsidePolygon(lake.xs, lake.ys, object.x, object.y)) ||
      riverOutlines.some((river) => isInsidePolygon(river.xs, river.ys, object.x, object.y))
    );
  };

  objects.forEach((object, index) => {
    const at: [number, number] = [object.x, object.y];
    const isWaypoint = object.template.toLowerCase() === WAYPOINT_TEMPLATE;
    const name = isWaypoint ? l10n.t('A waypoint') : object.template;

    if (!Number.isFinite(object.x) || !Number.isFinite(object.y)) {
      return;
    }
    if (ground && ground.getCell(object.x, object.y) < 0) {
      findings.push({ severity: 'warning', message: l10n.t('{0} stands off the map, at {1}, {2}', name, Math.round(object.x), Math.round(object.y)), at });
      return;
    }
    if (isWaypoint || isRoadFlags(object.flags)) {
      return;
    }
    if (Number.isFinite(object.z) && object.z > FLOAT_HEIGHT && !isOnWater(object)) {
      findings.push({ severity: 'warning', message: l10n.t('{0} floats {1} above the ground', name, Math.round(object.z)), at });
    }
    const key = `${object.template.toLowerCase()}|${Math.round(object.x / SAME_SPOT)}|${Math.round(object.y / SAME_SPOT)}`;
    const first = spots.get(key);

    if (first !== undefined) {
      findings.push({ severity: 'warning', message: l10n.t('{0} is placed twice on one spot (objects {1} and {2})', name, first + 1, index + 1), at });
    } else {
      spots.set(key, index);
    }
  });
  return {
    id: 'objects',
    findings: findings.slice(0, MAX_LISTED_OBJECTS),
    points: findings.map((finding) => finding.at),
  };
};
