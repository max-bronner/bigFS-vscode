import { getWaypointId, isWaypoint } from './mapModel';
import type { MapView, ObjectView, TriggerAreaView } from './protocol';
import { isRoadPoint } from './selectionEdits';
import { l10n } from '../../core/l10n';

export type HideLockKind = 'objects' | 'waypoints' | 'areas' | 'water' | 'roads';

export const HIDE_LOCK_KINDS: readonly { kind: HideLockKind; label: string }[] = [
  { kind: 'objects', label: l10n.t('Objects') },
  { kind: 'waypoints', label: l10n.t('Waypoints') },
  { kind: 'areas', label: l10n.t('Trigger areas') },
  { kind: 'water', label: l10n.t('Water') },
  { kind: 'roads', label: l10n.t('Roads') },
];

export interface HideLockState {
  hiddenKinds: Set<HideLockKind>;
  lockedKinds: Set<HideLockKind>;
  hiddenThings: Set<string>;
  lockedThings: Set<string>;
}

export interface HideLockIndex {
  hiddenObjects: ReadonlySet<number>;
  lockedObjects: ReadonlySet<number>;
  hiddenAreas: ReadonlySet<number>;
  lockedAreas: ReadonlySet<number>;
}

export const createHideLockState = (): HideLockState => ({
  hiddenKinds: new Set(),
  lockedKinds: new Set(),
  hiddenThings: new Set(),
  lockedThings: new Set(),
});

export const EMPTY_HIDE_LOCK_INDEX: HideLockIndex = {
  hiddenObjects: new Set(),
  lockedObjects: new Set(),
  hiddenAreas: new Set(),
  lockedAreas: new Set(),
};

export const getObjectKind = (object: ObjectView): HideLockKind => (isRoadPoint(object) ? 'roads' : isWaypoint(object) ? 'waypoints' : 'objects');

export const getObjectKey = (object: ObjectView): string => {
  const id = isWaypoint(object) ? getWaypointId(object) : undefined;
  const unique = object.properties.find((entry) => entry.key === 'uniqueID')?.value;

  return id !== undefined
    ? `waypoint:${id}`
    : unique?.type === 'string' && unique.value
      ? `object:${unique.value}`
      : `place:${object.template}@${object.x},${object.y}`;
};

export const getAreaKey = (area: TriggerAreaView): string => `area:${area.id}`;

export const indexHideLock = (state: HideLockState, map: Pick<MapView, 'objects' | 'triggerAreas'>): HideLockIndex => {
  const hiddenObjects = new Set<number>();
  const lockedObjects = new Set<number>();
  const hiddenAreas = new Set<number>();
  const lockedAreas = new Set<number>();

  for (const object of map.objects) {
    const kind = getObjectKind(object);
    const key = getObjectKey(object);

    if (state.hiddenKinds.has(kind) || state.hiddenThings.has(key)) {
      hiddenObjects.add(object.index);
    }
    if (state.lockedKinds.has(kind) || state.lockedThings.has(key)) {
      lockedObjects.add(object.index);
    }
  }
  map.triggerAreas.forEach((area, index) => {
    const key = getAreaKey(area);

    if (state.hiddenKinds.has('areas') || state.hiddenThings.has(key)) {
      hiddenAreas.add(index);
    }
    if (state.lockedKinds.has('areas') || state.lockedThings.has(key)) {
      lockedAreas.add(index);
    }
  });
  return { hiddenObjects, lockedObjects, hiddenAreas, lockedAreas };
};

export const isObjectPickable = (index: HideLockIndex, object: number): boolean =>
  !index.hiddenObjects.has(object) && !index.lockedObjects.has(object);

export const isAreaPickable = (index: HideLockIndex, area: number): boolean => !index.hiddenAreas.has(area) && !index.lockedAreas.has(area);

export const addThings = (
  things: Set<string>,
  map: Pick<MapView, 'objects' | 'triggerAreas'>,
  objectIndexes: readonly number[],
  areaIndexes: readonly number[],
): number => {
  const keys = [
    ...objectIndexes.flatMap((index) => (map.objects[index] ? [getObjectKey(map.objects[index])] : [])),
    ...areaIndexes.flatMap((index) => (map.triggerAreas[index] ? [getAreaKey(map.triggerAreas[index])] : [])),
  ];

  keys.forEach((key) => things.add(key));
  return keys.length;
};
