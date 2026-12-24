import type { SketchMarker } from '../sketch/layoutSketch';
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
  marker?: SketchMarker;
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

export const listRoutePoints = (graph: Pick<LayoutGraph, 'places'>, route: Route): WorldPoint[] => [graph.places[route.from].point, ...route.via, graph.places[route.to].point];

export const BANK_WIDTH = 50;
