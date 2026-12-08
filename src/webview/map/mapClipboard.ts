import type { MapEdit } from '../../formats/map/mapEdit';
import type { DictValue, MapWaypointLink } from '../../formats/map/mapFile';
import { isOnMap } from './areaEdits';
import type { MapExtent } from './areaEdits';
import { labelPaste } from './editLabels';
import { getWaypointId, isWaypoint, roundTo, splitOwner } from './mapModel';
import type { DictEntryView, ObjectView, TriggerAreaView } from './protocol';
import { NEUTRAL_OWNER, getNextUniqueNumber, isRoadPoint, makeUniqueName } from './selectionEdits';
import { l10n } from '../../core/l10n';
import { isRecord } from '../../core/isRecord';

export interface ClipboardObject {
  template: string;
  dx: number;
  dy: number;
  z: number;
  angle: number;
  flags: number;
  properties: { key: string; value: DictValue }[];
}

export interface ClipboardArea {
  name: string;
  points: [number, number][];
}

export interface MapClipboard {
  objects: ClipboardObject[];
  areas: ClipboardArea[];
  links: { from: number; to: number }[];
}

export const CLIPBOARD_HEADER = 'bigFS map clipboard 1';

const MAX_TEXT_LENGTH = 16 * 1024 * 1024;

const MAX_OBJECTS = 50000;

const MAX_AREAS = 5000;

const MAX_POINTS = 10000;
const MAX_PROPERTIES = 256;
const MAX_LINKS = 50000;

const MAX_STRING = 4096;

const RENAMED_KEYS = new Set(['objectname', 'waypointname', 'waypointid', 'uniqueid']);

export const copyToClipboard = (
  objects: readonly ObjectView[],
  areas: readonly TriggerAreaView[],
  links: readonly MapWaypointLink[],
  objectIndexes: readonly number[],
  areaIndexes: readonly number[],
): MapClipboard | undefined => {
  const copied = objectIndexes.flatMap((index) => (objects[index] && !isRoadPoint(objects[index]) ? [objects[index]] : []));
  const copiedAreas = areaIndexes.flatMap((index) => areas[index] ?? []);
  const points = [...copied.map((object): [number, number] => [object.x, object.y]), ...copiedAreas.flatMap((area) => area.points)];

  if (!points.length) {
    return undefined;
  }

  const [minX, minY, maxX, maxY] = points.reduce(
    ([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  const middleX = (minX + maxX) / 2;
  const middleY = (minY + maxY) / 2;
  const placeOfId = new Map<number, number>();

  copied.forEach((object, at) => {
    const id = isWaypoint(object) ? getWaypointId(object) : undefined;

    if (id !== undefined && !placeOfId.has(id)) {
      placeOfId.set(id, at);
    }
  });

  return {
    objects: copied.map((object) => ({
      template: object.template,
      dx: roundTo(object.x - middleX),
      dy: roundTo(object.y - middleY),
      z: object.z,
      angle: object.angle,
      flags: object.flags,
      properties: object.properties.map(({ key, value }) => ({ key, value: { ...value } as DictValue })),
    })),
    areas: copiedAreas.map((area) => ({
      name: area.name,
      points: area.points.map(([x, y]): [number, number] => [roundTo(x - middleX), roundTo(y - middleY)]),
    })),
    links: links.flatMap((link) => {
      const from = placeOfId.get(link.from);
      const to = placeOfId.get(link.to);

      return from !== undefined && to !== undefined ? [{ from, to }] : [];
    }),
  };
};

export const formatClipboard = (clipboard: MapClipboard): string => `${CLIPBOARD_HEADER}\n${JSON.stringify(clipboard)}`;

const isShortString = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_STRING;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const isPoint = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1]);

const readValue = (value: unknown): DictValue | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  switch (value.type) {
    case 'bool':
      return typeof value.value === 'boolean' ? { type: 'bool', value: value.value } : undefined;
    case 'int':
      return Number.isInteger(value.value) ? { type: 'int', value: value.value as number } : undefined;
    case 'real':
      return isFiniteNumber(value.value) ? { type: 'real', value: value.value } : undefined;
    case 'string':
    case 'wide':
      return isShortString(value.value) ? { type: value.type, value: value.value } : undefined;
    default:
      return undefined;
  }
};

const readObject = (value: unknown): ClipboardObject | undefined => {
  if (
    !isRecord(value) ||
    !isShortString(value.template) ||
    !value.template.trim() ||
    ![value.dx, value.dy, value.z, value.angle].every(isFiniteNumber) ||
    !Number.isInteger(value.flags) ||
    !Array.isArray(value.properties) ||
    value.properties.length > MAX_PROPERTIES
  ) {
    return undefined;
  }

  const properties = value.properties.map((entry: unknown) => {
    const read = isRecord(entry) && isShortString(entry.key) && entry.key ? readValue(entry.value) : undefined;

    return read && isRecord(entry) ? { key: entry.key as string, value: read } : undefined;
  });

  if (properties.some((entry) => !entry)) {
    return undefined;
  }
  return {
    template: value.template,
    dx: value.dx as number,
    dy: value.dy as number,
    z: value.z as number,
    angle: value.angle as number,
    flags: (value.flags as number) >>> 0,
    properties: properties as ClipboardObject['properties'],
  };
};

const readArea = (value: unknown): ClipboardArea | undefined =>
  isRecord(value) && isShortString(value.name) && Array.isArray(value.points) && value.points.length <= MAX_POINTS && value.points.every(isPoint)
    ? { name: value.name, points: value.points.map(([x, y]) => [x, y] as [number, number]) }
    : undefined;

export const parseClipboard = (text: string): MapClipboard | undefined => {
  const start = text.trimStart();
  const body = start.startsWith(`${CLIPBOARD_HEADER}\r\n`)
    ? start.slice(CLIPBOARD_HEADER.length + 2)
    : start.startsWith(`${CLIPBOARD_HEADER}\n`)
      ? start.slice(CLIPBOARD_HEADER.length + 1)
      : undefined;

  if (text.length > MAX_TEXT_LENGTH || body === undefined) {
    return undefined;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (
    !isRecord(parsed) ||
    !Array.isArray(parsed.objects) ||
    !Array.isArray(parsed.areas) ||
    !Array.isArray(parsed.links) ||
    parsed.objects.length > MAX_OBJECTS ||
    parsed.areas.length > MAX_AREAS ||
    parsed.links.length > MAX_LINKS
  ) {
    return undefined;
  }

  const objects = parsed.objects.map(readObject);
  const areas = parsed.areas.map(readArea);
  const count = objects.length;
  const links = parsed.links.map((link: unknown) =>
    isRecord(link) && Number.isInteger(link.from) && Number.isInteger(link.to) && (link.from as number) >= 0 && (link.to as number) >= 0 && (link.from as number) < count && (link.to as number) < count
      ? { from: link.from as number, to: link.to as number }
      : undefined,
  );

  if (objects.some((object) => !object) || areas.some((area) => !area) || links.some((link) => !link) || (!objects.length && !areas.length)) {
    return undefined;
  }
  return { objects: objects as ClipboardObject[], areas: areas as ClipboardArea[], links: links as MapClipboard['links'] };
};

export const placeClipboardPoint = ([dx, dy]: readonly [number, number], at: readonly [number, number], turn: number): [number, number] => {
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);

  return [roundTo(at[0] + dx * cos - dy * sin), roundTo(at[1] + dx * sin + dy * cos)];
};

export const listPastePoints = (clipboard: MapClipboard, at: readonly [number, number], turn: number): [number, number][] => [
  ...clipboard.objects.map((object) => placeClipboardPoint([object.dx, object.dy], at, turn)),
  ...clipboard.areas.flatMap((area) => area.points.map((point) => placeClipboardPoint(point, at, turn))),
];

export const listPasteLinks = (clipboard: MapClipboard, at: readonly [number, number], turn: number): [[number, number], [number, number]][] =>
  clipboard.links.map((link) => {
    const from = clipboard.objects[link.from];
    const to = clipboard.objects[link.to];

    return [placeClipboardPoint([from.dx, from.dy], at, turn), placeClipboardPoint([to.dx, to.dy], at, turn)];
  });

export type PasteBatch = { edits: MapEdit[]; label: string; count: number; note?: string } | { notice: string };

interface PasteOwners {
  sides: readonly (readonly DictEntryView[])[];
  teams: readonly (readonly DictEntryView[])[];
}

const createOwnerTest = ({ sides, teams }: PasteOwners) => {
  const read = (dicts: PasteOwners['sides'], key: string) =>
    new Set(dicts.flatMap((dict) => dict.filter((entry) => entry.key === key).map((entry) => String(entry.value.value).toLowerCase())));
  const teamNames = read(teams, 'teamName');
  const playerNames = read(sides, 'playerName');

  return (owner: string) => {
    const { player, team } = splitOwner(owner);

    return owner === NEUTRAL_OWNER || teamNames.has(team.toLowerCase()) || (!player && playerNames.has(team.toLowerCase()));
  };
};

export const PASTE_OFF_MAP = l10n.t('Part of the paste lands off the map; move it further in');

const listTaken = (objects: readonly ObjectView[], key: string): Set<string> =>
  new Set(
    objects.flatMap((object) => {
      const value = object.properties.find((entry) => entry.key === key)?.value;

      return value?.type === 'string' && value.value ? [value.value.toLowerCase()] : [];
    }),
  );

export const buildPasteBatch = (
  clipboard: MapClipboard,
  map: { objects: readonly ObjectView[]; triggerAreas: readonly TriggerAreaView[] } & Partial<PasteOwners>,
  at: readonly [number, number],
  turn: number,
  extent: MapExtent,
): PasteBatch => {
  if (!isOnMap(listPastePoints(clipboard, at, turn), extent)) {
    return { notice: PASTE_OFF_MAP };
  }

  const takenNames = listTaken(map.objects, 'objectName');
  const takenWaypoints = listTaken(map.objects, 'waypointName');
  const takenAreas = new Set(map.triggerAreas.map((area) => area.name.toLowerCase()));
  let nextUnique = getNextUniqueNumber(map.objects);
  let nextWaypoint = map.objects.reduce((highest, object) => Math.max(highest, (getWaypointId(object) ?? 0) + 1), 1);
  const newIds: (number | undefined)[] = [];
  const isOwnerOnMap = map.sides && map.teams ? createOwnerTest({ sides: map.sides, teams: map.teams }) : () => true;
  let neutralised = 0;
  const claim = (name: string, taken: Set<string>) => {
    const unique = makeUniqueName(name, taken);

    taken.add(unique.toLowerCase());
    return unique;
  };

  const objectEdits = clipboard.objects.map((object): MapEdit => {
    const read = (key: string) => object.properties.find((entry) => entry.key === key)?.value;
    const name = read('objectName');
    const waypointName = read('waypointName');
    const isPastedWaypoint = object.template.toLowerCase() === '*waypoints/waypoint';
    const properties = object.properties.filter((entry) => !RENAMED_KEYS.has(entry.key.toLowerCase())).map(({ key, value }) => {
      if (key === 'originalOwner' && value.type === 'string' && !isOwnerOnMap(value.value)) {
        neutralised++;
        return { key, value: { type: 'string', value: NEUTRAL_OWNER } as DictValue };
      }
      return { key, value };
    });
    const [x, y] = placeClipboardPoint([object.dx, object.dy], at, turn);

    properties.push({ key: 'uniqueID', value: { type: 'string', value: `${object.template} ${nextUnique++}` } });
    if (name?.type === 'string' && name.value) {
      properties.push({ key: 'objectName', value: { type: 'string', value: claim(name.value, takenNames) } });
    }
    if (isPastedWaypoint) {
      newIds.push(nextWaypoint);
      properties.push({ key: 'waypointID', value: { type: 'int', value: nextWaypoint++ } });
      properties.push({
        key: 'waypointName',
        value: { type: 'string', value: claim(waypointName?.type === 'string' && waypointName.value ? waypointName.value : l10n.t('Waypoint'), takenWaypoints) },
      });
    } else {
      newIds.push(undefined);
    }
    return {
      kind: 'objectAdd',
      template: object.template,
      x,
      y,
      z: object.z,
      angle: Math.atan2(Math.sin(object.angle + turn), Math.cos(object.angle + turn)),
      flags: object.flags,
      properties,
    };
  });
  const areaNames: string[] = [];
  const areaEdits = clipboard.areas.map((area): MapEdit => {
    const name = claim(area.name || 'Area', takenAreas);

    areaNames.push(name);
    return { kind: 'areaAdd', name, points: area.points.map((point) => placeClipboardPoint(point, at, turn)) };
  });
  const linkEdits = clipboard.links.flatMap((link): MapEdit[] => {
    const from = newIds[link.from];
    const to = newIds[link.to];

    return from !== undefined && to !== undefined ? [{ kind: 'waypointLink', from, to, present: true }] : [];
  });

  return {
    edits: [...objectEdits, ...areaEdits, ...linkEdits],
    label: labelPaste(objectEdits.length, areaNames),
    count: objectEdits.length,
    ...(neutralised && {
      note:
        neutralised === 1
          ? l10n.t('1 pasted object belonged to a team this map lacks, so it is neutral')
          : l10n.t('{0} pasted objects belonged to a team this map lacks, so they are neutral', neutralised),
    }),
  };
};
