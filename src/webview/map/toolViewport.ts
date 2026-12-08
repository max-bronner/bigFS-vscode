import { pickMarkers } from '../../game/terrain/objectPick';
import { pickEdges } from '../../game/terrain/edgePick';
import { subdividePolyline } from '../../game/terrain/drapedLines';
import type { MapExtent } from './areaEdits';
import { isStart, isWaypoint } from './mapModel';
import type { ObjectView, TriggerAreaView } from './protocol';
import { state } from './state';
import type { MapLayers } from './state';

export interface ToolViewport {
  readonly view: '2d' | '3d';
  readonly element: HTMLElement;
  readonly extent: MapExtent;
  toClient(x: number, y: number): [number, number] | undefined;
  toWorld(clientX: number, clientY: number): [number, number] | undefined;
  getMarker(index: number): { at: [number, number] | undefined; top: [number, number] | undefined } | undefined;
  redraw(): void;
  invalidate(): void;
}

export const WAYPOINT_PICK_PIXELS = 8;

export const EDGE_PICK_PIXELS = 6;

export const START_RADIUS = 25;

export interface PickSource {
  objects: readonly ObjectView[];
  triggerAreas: readonly TriggerAreaView[];
  layers: MapLayers;
}

export const readPickSource = (): PickSource => ({ objects: state.map.objects, triggerAreas: state.map.triggerAreas, layers: state.layers });

export const pickWaypoint = (viewport: ToolViewport, source: PickSource, clientX: number, clientY: number): number | undefined => {
  const shown = source.objects.filter((object) =>
    isWaypoint(object) && !state.hideLockIndex.hiddenObjects.has(object.index)
      ? isStart(object)
        ? source.layers.starts
        : source.layers.waypoints
      : false,
  );
  const poles = pickMarkers(
    [clientX, clientY],
    shown.flatMap((object) => {
      const marker = viewport.getMarker(object.index);

      return marker ? [{ id: object.index, at: marker.at, top: marker.top }] : [];
    }),
    WAYPOINT_PICK_PIXELS,
  );

  if (poles.length) {
    return poles[0];
  }

  const ground = viewport.toWorld(clientX, clientY);

  if (!ground) {
    return undefined;
  }

  let best: number | undefined;
  let bestDistance = START_RADIUS;

  for (const object of shown) {
    const distance = Math.hypot(object.x - ground[0], object.y - ground[1]);

    if (isStart(object) && distance <= bestDistance) {
      best = object.index;
      bestDistance = distance;
    }
  }
  return best;
};

export const listEdgePoints = (viewport: ToolViewport, points: readonly [number, number][]): [number, number][] =>
  viewport.view === '3d' ? subdividePolyline(points, true) : points.length > 2 ? [...points, points[0]] : [...points];

export const pickArea = (viewport: ToolViewport, source: PickSource, clientX: number, clientY: number): number | undefined =>
  source.layers.areas
    ? pickEdges(
        [clientX, clientY],
        source.triggerAreas.map((area, id) => ({
          id,
          points: listEdgePoints(viewport, area.points).map(([x, y]) => viewport.toClient(x, y)),
        })),
        EDGE_PICK_PIXELS,
      )[0]
    : undefined;
