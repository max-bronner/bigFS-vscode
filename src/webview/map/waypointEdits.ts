import type { MapEdit } from '../../formats/map/mapEdit';
import type { MapWaypointLink } from '../../formats/map/mapFile';
import { labelAddLinkedWaypoint, labelAddObject, labelAddStart, labelLink } from './editLabels';
import { formatWaypointLabel, getObjectName, getWaypointId, isWaypoint, roundTo, waypointsById } from './mapModel';
import type { MapView, ObjectView } from './protocol';
import { checkRename } from './renameEdits';
import type { LabelledEdits } from './selectionEdits';

export const WAYPOINT_TEMPLATE = '*Waypoints/Waypoint';

export const START_PLAYERS = 8;

export const getStartName = (player: number): string => `Player_${player}_Start`;

export const getNextWaypointId = (objects: readonly ObjectView[]): number => {
  const ids = [...waypointsById(objects).keys()];

  return ids.length ? Math.max(...ids) + 1 : 1;
};

export const findWaypointByName = (objects: readonly ObjectView[], name: string): ObjectView | undefined => {
  const wanted = name.toLowerCase();

  return objects.find((object) => isWaypoint(object) && getObjectName(object).toLowerCase() === wanted);
};

export const pickWaypointName = (objects: readonly ObjectView[], prefix: string, id: number): string => {
  const stem = prefix.trim() || 'Waypoint';
  let number = id;

  while (findWaypointByName(objects, `${stem} ${number}`)) {
    number++;
  }
  return `${stem} ${number}`;
};

export interface WaypointPlacement {
  x: number;
  y: number;
  name: string;
  linkFrom?: number;
}

export const buildAddWaypoint = (map: MapView, placement: WaypointPlacement): LabelledEdits | { refusal: string } => {
  const { objects } = map;
  const refusal = checkRename(map, { kind: 'waypoint', index: objects.length }, placement.name);

  if (refusal) {
    return { refusal };
  }

  const id = getNextWaypointId(objects);
  const from = placement.linkFrom === undefined ? undefined : objects[placement.linkFrom];
  const fromId = from && isWaypoint(from) ? getWaypointId(from) : undefined;
  const edits: MapEdit[] = [
    {
      kind: 'objectAdd',
      template: WAYPOINT_TEMPLATE,
      x: roundTo(placement.x),
      y: roundTo(placement.y),
      flags: 0,
      properties: [
        { key: 'waypointID', value: { type: 'int', value: id } },
        { key: 'waypointName', value: { type: 'string', value: placement.name } },
      ],
    },
  ];

  if (from && fromId !== undefined) {
    edits.push({ kind: 'waypointLink', from: fromId, to: id, present: true });
  }

  const isStartName = /^Player_\d+_Start$/i.test(placement.name);

  return {
    edits,
    label:
      from && fromId !== undefined
        ? labelAddLinkedWaypoint(formatWaypointLabel(from))
        : isStartName
          ? labelAddStart(placement.name)
          : labelAddObject(WAYPOINT_TEMPLATE, true),
  };
};

export const buildLinkToggle = (
  objects: readonly ObjectView[],
  links: readonly MapWaypointLink[],
  fromIndex: number,
  toIndex: number,
): LabelledEdits | undefined => {
  const from = objects[fromIndex];
  const to = objects[toIndex];
  const fromId = from && isWaypoint(from) ? getWaypointId(from) : undefined;
  const toId = to && isWaypoint(to) ? getWaypointId(to) : undefined;

  if (fromId === undefined || toId === undefined || fromId === toId) {
    return undefined;
  }

  const isPresent = links.some((link) => link.from === fromId && link.to === toId);

  return {
    edits: [{ kind: 'waypointLink', from: fromId, to: toId, present: !isPresent }],
    label: labelLink(formatWaypointLabel(from), formatWaypointLabel(to), !isPresent),
  };
};

export const getStartPlayer = (name: string): number | undefined => {
  const match = /^Player_(\d+)_Start$/i.exec(name);

  return match ? Number(match[1]) : undefined;
};

export const START_COLOURS: readonly (readonly [number, number, number])[] = [
  [0.86, 0.2, 0.2],
  [0.2, 0.4, 0.9],
  [0.2, 0.7, 0.3],
  [0.95, 0.8, 0.2],
  [0.95, 0.5, 0.1],
  [0.6, 0.3, 0.8],
  [0.2, 0.8, 0.8],
  [0.9, 0.4, 0.7],
];

export const getStartColour = (
  sides: readonly (readonly { key: string; value: { value: unknown } }[])[],
  player: number,
): [number, number, number] => {
  const name = `player_${player}`;
  const side = sides.find((entries) => String(entries.find((entry) => entry.key === 'playerName')?.value.value ?? '').toLowerCase() === name);
  const colour = side?.find((entry) => entry.key === 'playerColor')?.value.value;

  if (typeof colour === 'number' && Number.isFinite(colour)) {
    return [((colour >>> 16) & 255) / 255, ((colour >>> 8) & 255) / 255, (colour & 255) / 255];
  }

  const [r, g, b] = START_COLOURS[(player - 1 + START_COLOURS.length * 8) % START_COLOURS.length];

  return [r, g, b];
};

export interface DrawnLink {
  from: ObjectView;
  to: ObjectView;
  isBothWays: boolean;
}

const isBiDirectional = (object: ObjectView) =>
  object.properties.some((entry) => entry.key === 'waypointPathBiDirectional' && entry.value.value === true);

export const listDrawnLinks = (objects: readonly ObjectView[], links: readonly MapWaypointLink[]): DrawnLink[] => {
  const ids = waypointsById(objects);
  const present = new Set(links.map((link) => `${link.from}>${link.to}`));
  const drawn: DrawnLink[] = [];
  const seen = new Set<string>();

  for (const link of links) {
    const from = ids.get(link.from);
    const to = ids.get(link.to);
    const key = `${link.from}>${link.to}`;

    if (!from || !to || seen.has(key)) {
      continue;
    }

    const back = `${link.to}>${link.from}`;
    const hasBack = present.has(back);

    seen.add(key);
    if (hasBack) {
      seen.add(back);
    }
    drawn.push({ from, to, isBothWays: hasBack || isBiDirectional(from) || isBiDirectional(to) });
  }
  return drawn;
};
