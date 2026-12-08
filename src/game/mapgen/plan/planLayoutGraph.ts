import { type FarmZone } from '../farmZones';
import { type LayoutAnchors, type WorldPoint } from '../layoutAnchors';
import { type WaterCourses } from './planWaterCourses';

export type PlaceKind = 'start' | 'farm' | 'expansion' | 'centre' | 'creep' | 'landmark';

export type RouteKind = 'choke' | 'normal' | 'open';

export interface Place {
  kind: PlaceKind;
  point: WorldPoint;
  radius: number;
  owner: number;
}

export interface Route {
  from: number;
  to: number;
  kind: RouteKind;
  width: number;
  via: WorldPoint[];
}

export interface LayoutGraph {
  anchors: LayoutAnchors;
  farms: FarmZone[];
  zoneRadius: number;
  places: Place[];
  routes: Route[];
  water: WaterCourses;
}

export interface PlanRules {
  castleRadius: number;
  farmRadius: number;
}

export const getSegmentDistance = ([px, py]: WorldPoint, [ax, ay]: WorldPoint, [bx, by]: WorldPoint): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;

  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

export const listRoutePoints = (graph: Pick<LayoutGraph, 'places'>, route: Route): WorldPoint[] => [graph.places[route.from].point, ...route.via, graph.places[route.to].point];

export const BANK_WIDTH = 50;
