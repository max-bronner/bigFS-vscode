import { combineSelection } from './mapSelection';
import type { MapSelection, MapThingId } from './mapSelection';
import type { MapView } from './protocol';
import type { MapDrag } from './state';

const CLICK_SLOP = 4;

export const isPastClickSlop = (from: readonly [number, number], to: readonly [number, number]): boolean =>
  Math.hypot(to[0] - from[0], to[1] - from[1]) > CLICK_SLOP;

export const getClickSelection = (
  drag: Extract<MapDrag, { kind: 'objects' }>,
  selection: MapSelection,
): Set<MapThingId> | undefined =>
  drag.combine === 'replace' && selection.size > 1 && !drag.isArrow ? combineSelection(selection, [drag.clicked], 'replace') : undefined;

export const restoreDrag = (drag: MapDrag, map: MapView): void => {
  if (drag.kind === 'objects') {
    drag.indexes.forEach((index, at) => {
      const object = map.objects[index];

      if (object) {
        [object.x, object.y] = drag.origins[at];
        object.z = drag.zOrigins[at] ?? object.z;
      }
    });
  } else if (drag.kind === 'ring') {
    drag.indexes.forEach((index) => {
      const object = map.objects[index];
      const origin = drag.origins[index];

      if (object && origin) {
        Object.assign(object, { x: origin.x, y: origin.y, angle: origin.angle });
      }
    });
  } else if (drag.kind === 'vertex') {
    const points = map.triggerAreas[drag.area]?.points;

    if (points && drag.vertex < points.length) {
      points[drag.vertex] = drag.origin;
    }
  }
};
