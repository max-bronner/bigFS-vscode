import { pairRoadSegments } from '../../game/terrain/roadMesh';
import { getObjectName, getOwner, getWaypointId, isStart, isWaypoint, splitOwner } from './mapModel';
import { combineSelection, parseThingId, type MapThingId, type MapSelection } from './mapSelection';
import type { MapView, TerrainView } from './protocol';
import { isRoadPoint } from './selectionEdits';
import { l10n } from '../../core/l10n';

export type OutlinerGroup = 'objects' | 'waypoints' | 'areas' | 'water' | 'roads';

export const OUTLINER_GROUPS: readonly { group: OutlinerGroup; label: string }[] = [
  { group: 'objects', label: l10n.t('Objects') },
  { group: 'waypoints', label: l10n.t('Waypoints') },
  { group: 'areas', label: l10n.t('Trigger areas') },
  { group: 'water', label: l10n.t('Water, rivers and waves') },
  { group: 'roads', label: l10n.t('Roads') },
];

export interface OutlinerItem {
  id: MapThingId;
  group: OutlinerGroup;
  label: string;
  detail: string;
  isStart: boolean;
  isReadOnly: boolean;
  search: string;
}

export type OutlinerRow =
  | { kind: 'group'; group: OutlinerGroup; label: string; isExpanded: boolean }
  | { kind: 'item'; item: OutlinerItem };

export type OutlinerItems = Record<OutlinerGroup, OutlinerItem[]>;

const join = (...parts: string[]) => parts.join(' ').toLowerCase();

export const listOutlinerItems = (map: MapView): OutlinerItems => {
  const items: OutlinerItems = { objects: [], waypoints: [], areas: [], water: [], roads: [] };

  for (const object of map.objects) {
    if (isRoadPoint(object)) {
      continue;
    }

    const name = getObjectName(object);
    const team = splitOwner(getOwner(object)).team;

    if (isWaypoint(object)) {
      items.waypoints.push({
        id: `object:${object.index}`,
        group: 'waypoints',
        label: name || l10n.t('Waypoint {0}', getWaypointId(object) ?? object.index),
        detail: `#${getWaypointId(object) ?? '?'}`,
        isStart: isStart(object),
        isReadOnly: false,
        search: join(name, object.template),
      });
    } else {
      items.objects.push({
        id: `object:${object.index}`,
        group: 'objects',
        label: object.template,
        detail: name,
        isStart: false,
        isReadOnly: false,
        search: join(name, object.template, team),
      });
    }
  }
  map.triggerAreas.forEach((area, index) =>
    items.areas.push({
      id: `area:${index}`,
      group: 'areas',
      label: area.name,
      detail: l10n.t('{0} points', area.points.length),
      isStart: false,
      isReadOnly: false,
      search: join(area.name),
    }),
  );
  for (const [kind, list, unit] of [
    ['water', map.water, 'points'],
    ['river', map.rivers, 'cross-sections'],
    ['wave', map.waves, 'points'],
  ] as const) {
    list.forEach((thing, index) => {
      const label = thing.name || `${kind === 'water' ? l10n.t('Water') : kind === 'river' ? l10n.t('River') : l10n.t('Wave line')} ${index + 1}`;

      items.water.push({
        id: `${kind}:${index}`,
        group: 'water',
        label,
        detail: `${kind === 'water' ? 'lake' : kind === 'river' ? 'river' : 'waves'} · ${thing.points} ${unit}`,
        isStart: false,
        isReadOnly: false,
        search: join(label, kind),
      });
    });
  }
  pairRoadSegments(map.objects).forEach(([first], index) => {
    const template = map.objects[first].template;

    items.roads.push({
      id: `road:${index}`,
      group: 'roads',
      label: template,
      detail: l10n.t('segment {0}', index + 1),
      isStart: false,
      isReadOnly: false,
      search: join(template),
    });
  });
  return items;
};

const formatHeading = (group: OutlinerGroup, shown: readonly OutlinerItem[]): string => {
  if (group === 'water') {
    const count = (kind: string) => shown.filter((item) => item.id.startsWith(`${kind}:`)).length;

    return l10n.t('Water ({0}) · Rivers ({1}) · Waves ({2})', count('water'), count('river'), count('wave'));
  }
  return `${OUTLINER_GROUPS.find((entry) => entry.group === group)!.label.split(',')[0]} (${shown.length})`;
};

export interface OutlinerView {
  filter: string;
  kinds: ReadonlySet<OutlinerGroup>;
  expanded: ReadonlySet<OutlinerGroup>;
}

export const buildOutlinerRows = (items: OutlinerItems, view: OutlinerView): OutlinerRow[] => {
  const text = view.filter.trim().toLowerCase();

  return OUTLINER_GROUPS.flatMap(({ group }): OutlinerRow[] => {
    if (!view.kinds.has(group)) {
      return [];
    }

    const shown = text ? items[group].filter((item) => item.search.includes(text)) : items[group];

    if (text && !shown.length) {
      return [];
    }

    const isExpanded = !!text || view.expanded.has(group);

    return [
      { kind: 'group', group, label: formatHeading(group, shown), isExpanded },
      ...(isExpanded ? shown.map((item): OutlinerRow => ({ kind: 'item', item })) : []),
    ];
  });
};

export interface OutlinerCursor {
  focus: number;
  anchor: number;
}

export interface OutlinerKey {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey?: boolean;
}

export interface OutlinerKeyResult {
  cursor: OutlinerCursor;
  selection?: Set<MapThingId>;
  toggleGroup?: OutlinerGroup;
  action?: 'goTo' | 'rename' | 'delete' | 'duplicate';
}

const PAGE_ROWS = 10;

export const listRange = (rows: readonly OutlinerRow[], from: number, to: number): MapThingId[] => {
  const step = from <= to ? 1 : -1;
  const ids: MapThingId[] = [];

  for (let at = from; at !== to + step; at += step) {
    const row = rows[at];

    if (row?.kind === 'item') {
      ids.push(row.item.id);
    }
  }
  return ids;
};

export const getOutlinerKeyResult = (
  rows: readonly OutlinerRow[],
  selection: MapSelection,
  cursor: OutlinerCursor,
  event: OutlinerKey,
): OutlinerKeyResult | undefined => {
  if (!rows.length) {
    return undefined;
  }

  const isCtrl = event.ctrlKey || !!event.metaKey;
  const focus = Math.min(Math.max(cursor.focus, 0), rows.length - 1);
  const row = rows[focus];
  const last = rows.length - 1;
  const moves: Record<string, number> = {
    ArrowDown: focus + 1,
    ArrowUp: focus - 1,
    Home: 0,
    End: last,
    PageDown: focus + PAGE_ROWS,
    PageUp: focus - PAGE_ROWS,
  };

  if (event.key in moves) {
    const next = Math.min(Math.max(moves[event.key], 0), last);
    const target = rows[next];

    if (isCtrl) {
      return { cursor: { focus: next, anchor: cursor.anchor } };
    }
    if (event.shiftKey) {
      return { cursor: { focus: next, anchor: cursor.anchor }, selection: new Set(listRange(rows, cursor.anchor, next)) };
    }
    return {
      cursor: { focus: next, anchor: next },
      ...(target.kind === 'item' ? { selection: new Set([target.item.id]) } : {}),
    };
  }
  if (event.key === ' ' || event.key === 'Spacebar') {
    if (row.kind === 'group') {
      return { cursor: { focus, anchor: focus }, toggleGroup: row.group };
    }
    return {
      cursor: { focus, anchor: focus },
      selection: isCtrl ? combineSelection(selection, [row.item.id], 'toggle') : new Set([row.item.id]),
    };
  }
  if (event.key === 'ArrowRight' && row.kind === 'group' && !row.isExpanded) {
    return { cursor, toggleGroup: row.group };
  }
  if (event.key === 'ArrowLeft') {
    if (row.kind === 'group') {
      return row.isExpanded ? { cursor, toggleGroup: row.group } : undefined;
    }

    let heading = focus;

    while (heading > 0 && rows[heading].kind !== 'group') {
      heading--;
    }
    return rows[heading].kind === 'group' ? { cursor: { focus: heading, anchor: heading } } : undefined;
  }
  if (event.key === 'Enter') {
    return row.kind === 'group' ? { cursor, toggleGroup: row.group } : { cursor, action: 'goTo' };
  }

  const actions: Record<string, OutlinerKeyResult['action']> = { F2: 'rename', Delete: 'delete', Insert: 'duplicate' };

  return actions[event.key] && !isCtrl ? { cursor, action: actions[event.key] } : undefined;
};

export const findRow = (rows: readonly OutlinerRow[], id: MapThingId): number =>
  rows.findIndex((row) => row.kind === 'item' && row.item.id === id);

const getCentroid = (points: readonly (readonly [number, number])[]): [number, number] | undefined =>
  points.length
    ? [points.reduce((sum, [x]) => sum + x, 0) / points.length, points.reduce((sum, [, y]) => sum + y, 0) / points.length]
    : undefined;

export const getThingCentre = (map: MapView, terrain: TerrainView | undefined, id: MapThingId): [number, number] | undefined => {
  const thing = parseThingId(id);

  if (!thing) {
    return undefined;
  }
  switch (thing.kind) {
    case 'object': {
      const object = map.objects[thing.index];

      return object && [object.x, object.y];
    }
    case 'area':
      return getCentroid(map.triggerAreas[thing.index]?.points ?? []);
    case 'water':
      return getCentroid(terrain?.water[thing.index]?.points ?? []);
    case 'river':
      return getCentroid((terrain?.rivers[thing.index]?.lines ?? []).flatMap((line) => [line.a, line.b]));
    case 'wave':
      return getCentroid(terrain?.waves[thing.index]?.points ?? []);
    case 'road': {
      const pair = pairRoadSegments(map.objects)[thing.index];

      return pair && [map.objects[pair[0]].x, map.objects[pair[0]].y];
    }
    default:
      return undefined;
  }
};
