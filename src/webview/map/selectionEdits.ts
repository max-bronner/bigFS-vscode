import type { MapEdit } from '../../formats/map/mapEdit';
import type { DictValue } from '../../formats/map/mapFile';
import { ROAD_POINT_FLAGS } from '../../game/terrain/objectBatches';
import {
  labelAddFromPlayground,
  labelChangeTemplate,
  labelDuplicate,
  labelMove,
  labelRaise,
  labelSetField,
  labelTurn,
} from './editLabels';
import { getObjectName, isWaypoint, roundTo, turnAngle } from './mapModel';
import type { DictEntryView, ObjectView } from './protocol';
import { l10n } from '../../core/l10n';

export type LabelledEdits = { edits: MapEdit[]; label: string };

export interface ObjectPlacementChange {
  index: number;
  x: number;
  y: number;
  z: number;
  angle: number;
}

export interface MoveOptions {
  groundHeight?(x: number, y: number): number;
  followGround: boolean;
}

export const SNAP_GRIDS = [1, 5, 10, 20, 50] as const;

export const TURN_SNAP = Math.PI / 12;

export const FINE_TURN = Math.PI / 180;

export const DUPLICATE_OFFSET: readonly [number, number] = [10, 10];

export const isRoadPoint = (object: Pick<ObjectView, 'flags'>): boolean => (object.flags & ROAD_POINT_FLAGS) !== 0;

export const listMovable = (objects: readonly ObjectView[], indexes: readonly number[]): number[] =>
  indexes.filter((index) => objects[index] && !isRoadPoint(objects[index]));

export const snapToGrid = (value: number, grid: number): number => (grid > 0 ? Math.round(value / grid) * grid : value);

export const snapDelta = (
  anchor: readonly [number, number],
  delta: readonly [number, number],
  grid: number,
): [number, number] => [
  snapToGrid(anchor[0] + delta[0], grid) - anchor[0],
  snapToGrid(anchor[1] + delta[1], grid) - anchor[1],
];

export const snapTurn = (turn: number, step: number): number => (step > 0 ? Math.round(turn / step) * step : turn);

export const getGroupCentre = (objects: readonly ObjectView[], indexes: readonly number[]): [number, number] => {
  const present = indexes.flatMap((index) => objects[index] ?? []);

  if (!present.length) {
    return [0, 0];
  }

  const [minX, minY, maxX, maxY] = present.reduce(
    ([a, b, c, d], object) => [Math.min(a, object.x), Math.min(b, object.y), Math.max(c, object.x), Math.max(d, object.y)],
    [Infinity, Infinity, -Infinity, -Infinity],
  );

  return [(minX + maxX) / 2, (minY + maxY) / 2];
};

export const moveObjects = (
  objects: readonly ObjectView[],
  indexes: readonly number[],
  [dx, dy]: readonly [number, number],
  options: MoveOptions,
): ObjectPlacementChange[] =>
  indexes.flatMap((index) => {
    const object = objects[index];

    if (!object) {
      return [];
    }

    const x = dx ? roundTo(object.x + dx) : object.x;
    const y = dy ? roundTo(object.y + dy) : object.y;
    const ground = options.groundHeight;
    const z = options.followGround || !ground ? object.z : roundTo(object.z + ground(object.x, object.y) - ground(x, y));

    return [{ index, x, y, z, angle: object.angle }];
  });

export const turnObjects = (
  objects: readonly ObjectView[],
  indexes: readonly number[],
  turn: number,
  centre: readonly [number, number],
): ObjectPlacementChange[] => {
  const present = indexes.filter((index) => objects[index]);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);

  return present.map((index) => {
    const object = objects[index];
    const isGroup = present.length > 1;
    const ox = object.x - centre[0];
    const oy = object.y - centre[1];

    return {
      index,
      x: isGroup ? roundTo(centre[0] + ox * cos - oy * sin) : object.x,
      y: isGroup ? roundTo(centre[1] + ox * sin + oy * cos) : object.y,
      z: object.z,
      angle: turnAngle(object.angle, turn),
    };
  });
};

export const toObjectEdits = (objects: readonly ObjectView[], changes: readonly ObjectPlacementChange[]): MapEdit[] =>
  changes.flatMap((change) => {
    const object = objects[change.index];
    const edit: MapEdit & { kind: 'object' } = { kind: 'object', index: change.index };

    if (!object) {
      return [];
    }
    if (change.x !== object.x) {
      edit.x = change.x;
    }
    if (change.y !== object.y) {
      edit.y = change.y;
    }
    if (change.z !== object.z) {
      edit.z = change.z;
    }
    if (change.angle !== object.angle) {
      edit.angle = change.angle;
    }
    return Object.keys(edit).length > 2 ? [edit] : [];
  });

export const buildMoveBatch = (
  objects: readonly ObjectView[],
  indexes: readonly number[],
  delta: readonly [number, number],
  options: MoveOptions,
): LabelledEdits => {
  const movable = listMovable(objects, indexes);

  return { edits: toObjectEdits(objects, moveObjects(objects, movable, delta, options)), label: labelMove(movable.length) };
};

export const buildTurnBatch = (objects: readonly ObjectView[], indexes: readonly number[], turn: number): LabelledEdits => {
  const movable = listMovable(objects, indexes);

  return {
    edits: toObjectEdits(objects, turnObjects(objects, movable, turn, getGroupCentre(objects, movable))),
    label: labelTurn(movable.length),
  };
};

export const buildRaiseBatch = (objects: readonly ObjectView[], indexes: readonly number[], dz: number): LabelledEdits => {
  const present = indexes.filter((index) => objects[index]);

  return {
    edits: present.map((index) => ({ kind: 'object', index, z: roundTo(objects[index].z + dz) })),
    label: labelRaise(present.length, dz),
  };
};

const UNIQUE_KEYS = new Set(['objectname', 'waypointname', 'waypointid', 'uniqueid']);

export const makeUniqueName = (name: string, taken: ReadonlySet<string>): string => {
  if (!taken.has(name.toLowerCase())) {
    return name;
  }

  const base = name.replace(/[ _]\d+$/, '');

  for (let number = 2; ; number++) {
    const candidate = `${base} ${number}`;

    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
};

const listTaken = (objects: readonly ObjectView[], key: string): Set<string> =>
  new Set(
    objects.flatMap((object) => {
      const value = object.properties.find((entry) => entry.key === key)?.value;

      return value?.type === 'string' ? [value.value.toLowerCase()] : [];
    }),
  );

export const getNextUniqueNumber = (objects: readonly ObjectView[]): number =>
  objects.reduce((highest, object) => {
    const value = object.properties.find((entry) => entry.key === 'uniqueID')?.value;
    const number = value?.type === 'string' ? Number(/(\d+)$/.exec(value.value)?.[1]) : NaN;

    return Number.isFinite(number) ? Math.max(highest, number + 1) : highest;
  }, 1);

const getNextWaypointId = (objects: readonly ObjectView[]): number =>
  objects.reduce((highest, object) => {
    const value = object.properties.find((entry) => entry.key === 'waypointID')?.value;

    return value?.type === 'int' ? Math.max(highest, value.value + 1) : highest;
  }, 1);

export interface DuplicateBatch extends LabelledEdits {
  count: number;
}

export const buildDuplicateBatch = (
  objects: readonly ObjectView[],
  indexes: readonly number[],
  offset: readonly [number, number] = DUPLICATE_OFFSET,
): DuplicateBatch => {
  const sources = listMovable(objects, indexes).map((index) => objects[index]);
  const takenNames = listTaken(objects, 'objectName');
  const takenWaypoints = listTaken(objects, 'waypointName');
  let nextUnique = getNextUniqueNumber(objects);
  let nextWaypoint = getNextWaypointId(objects);

  const edits = sources.map((source): MapEdit => {
    const properties: { key: string; value: DictValue }[] = source.properties
      .filter((entry) => !UNIQUE_KEYS.has(entry.key.toLowerCase()))
      .map(({ key, value }) => ({ key, value }));
    const read = (key: string) => source.properties.find((entry) => entry.key === key)?.value;
    const name = read('objectName');
    const waypointName = read('waypointName');

    properties.push({ key: 'uniqueID', value: { type: 'string', value: `${source.template} ${nextUnique++}` } });
    if (name?.type === 'string' && name.value) {
      const unique = makeUniqueName(name.value, takenNames);

      takenNames.add(unique.toLowerCase());
      properties.push({ key: 'objectName', value: { type: 'string', value: unique } });
    }
    if (isWaypoint(source)) {
      properties.push({ key: 'waypointID', value: { type: 'int', value: nextWaypoint++ } });
      if (waypointName?.type === 'string') {
        const unique = makeUniqueName(waypointName.value || 'Waypoint', takenWaypoints);

        takenWaypoints.add(unique.toLowerCase());
        properties.push({ key: 'waypointName', value: { type: 'string', value: unique } });
      }
    }
    return {
      kind: 'objectAdd',
      template: source.template,
      x: roundTo(source.x + offset[0]),
      y: roundTo(source.y + offset[1]),
      z: source.z,
      angle: source.angle,
      flags: source.flags,
      properties,
    };
  });

  return { edits, label: labelDuplicate(sources.length), count: sources.length };
};

export const getPlacedProperties = (
  template: string,
  owner: string,
  uniqueNumber: number,
): { key: string; value: DictValue }[] => [
  { key: 'objectInitialHealth', value: { type: 'int', value: 100 } },
  { key: 'objectEnabled', value: { type: 'bool', value: true } },
  { key: 'objectIndestructible', value: { type: 'bool', value: false } },
  { key: 'objectUnsellable', value: { type: 'bool', value: false } },
  { key: 'objectPowered', value: { type: 'bool', value: true } },
  { key: 'objectRecruitableAI', value: { type: 'bool', value: true } },
  { key: 'objectTargetable', value: { type: 'bool', value: false } },
  { key: 'originalOwner', value: { type: 'string', value: owner } },
  { key: 'uniqueID', value: { type: 'string', value: `${template} ${uniqueNumber}` } },
  { key: 'objectLayer', value: { type: 'string', value: '' } },
];

export const NEUTRAL_OWNER = '/team';

export interface Placement {
  template: string;
  x: number;
  y: number;
  angle: number;
}

export const buildPlaceEdit = (placement: Placement, owner: string, uniqueNumber: number): MapEdit => ({
  kind: 'objectAdd',
  template: placement.template,
  x: roundTo(placement.x),
  y: roundTo(placement.y),
  z: 0,
  angle: placement.angle,
  flags: 0,
  properties: getPlacedProperties(placement.template, owner, uniqueNumber),
});

export const buildAddFromPlayground = (
  objects: readonly ObjectView[],
  placements: readonly Placement[],
  owner: string,
): DuplicateBatch => {
  const first = getNextUniqueNumber(objects);

  return {
    edits: placements.map((placement, at) => buildPlaceEdit(placement, owner, first + at)),
    label: labelAddFromPlayground(placements.length),
    count: placements.length,
  };
};

export interface MapPlayer {
  name: string;
  colour: readonly [number, number, number] | undefined;
}

const readEntry = (dict: readonly DictEntryView[], key: string) => dict.find((entry) => entry.key === key)?.value.value;

export const listPlayers = (sides: readonly (readonly DictEntryView[])[]): MapPlayer[] =>
  sides.map((side) => {
    const colour = readEntry(side, 'playerColor');

    return {
      name: String(readEntry(side, 'playerName') ?? ''),
      colour:
        typeof colour === 'number' && Number.isFinite(colour)
          ? [((colour >>> 16) & 255) / 255, ((colour >>> 8) & 255) / 255, (colour & 255) / 255]
          : undefined,
    };
  });

export const listTeamsOf = (teams: readonly (readonly DictEntryView[])[], player: string): string[] =>
  teams
    .filter((team) => String(readEntry(team, 'teamOwner') ?? '').toLowerCase() === player.toLowerCase())
    .map((team) => String(readEntry(team, 'teamName') ?? ''))
    .filter(Boolean);

export const getDefaultTeam = (teams: readonly (readonly DictEntryView[])[], player: string): string => {
  const own = listTeamsOf(teams, player);

  return own.find((team) => team.toLowerCase() === `team${player}`.toLowerCase()) ?? own[0] ?? `team${player}`;
};

export const getDefaultOwner = (
  sides: readonly (readonly DictEntryView[])[],
  teams: readonly (readonly DictEntryView[])[],
  colour: readonly [number, number, number] | null | undefined,
): string => {
  const near = (a: number, b: number) => Math.abs(a - b) <= 1.5 / 255;
  const player = colour
    ? listPlayers(sides).find(
        (candidate) => candidate.name && candidate.colour && candidate.colour.every((channel, at) => near(channel, colour[at])),
      )
    : undefined;

  return player ? `${player.name}/${getDefaultTeam(teams, player.name)}` : NEUTRAL_OWNER;
};

export const pickTeamName = (teams: readonly (readonly DictEntryView[])[], player: string): string => {
  const taken = new Set(teams.map((team) => String(readEntry(team, 'teamName') ?? '').toLowerCase()));

  for (let number = 1; ; number++) {
    const name = `team${player}_${number}`;

    if (!taken.has(name.toLowerCase())) {
      return name;
    }
  }
};

export type SharedValue<T> = { kind: 'same'; value: T } | { kind: 'mixed' } | { kind: 'none' };

export const shareValue = <T>(values: readonly T[]): SharedValue<T> => {
  if (!values.length) {
    return { kind: 'none' };
  }
  return values.every((value) => value === values[0]) ? { kind: 'same', value: values[0] } : { kind: 'mixed' };
};

export interface ObjectSummary {
  template: SharedValue<string>;
  owner: SharedValue<string>;
  x: SharedValue<number>;
  y: SharedValue<number>;
  angle: SharedValue<number>;
  z: SharedValue<number>;
  health: SharedValue<number | undefined>;
  properties: { key: string; type: DictValue['type']; value: SharedValue<DictValue['value']> }[];
}

const readProperty = (object: ObjectView, key: string) => object.properties.find((entry) => entry.key === key)?.value;

export const summarizeObjects = (objects: readonly ObjectView[]): ObjectSummary => {
  const first = objects[0];
  const keys = first
    ? first.properties.filter((entry) =>
        objects.every((object) => readProperty(object, entry.key)?.type === entry.value.type),
      )
    : [];

  return {
    template: shareValue(objects.map((object) => object.template)),
    owner: shareValue(objects.map((object) => String(readProperty(object, 'originalOwner')?.value ?? ''))),
    x: shareValue(objects.map((object) => object.x)),
    y: shareValue(objects.map((object) => object.y)),
    angle: shareValue(objects.map((object) => roundTo((object.angle * 180) / Math.PI))),
    z: shareValue(objects.map((object) => object.z)),
    health: shareValue(
      objects.map((object) => {
        const value = readProperty(object, 'objectInitialHealth');

        return value?.type === 'int' ? value.value : undefined;
      }),
    ),
    properties: keys.map((entry) => ({
      key: entry.key,
      type: entry.value.type,
      value: shareValue(objects.map((object) => readProperty(object, entry.key)!.value)),
    })),
  };
};

const nameObjects = (objects: readonly ObjectView[]): string =>
  objects.length === 1 ? getObjectName(objects[0]) || objects[0].template : l10n.t('{0} objects', objects.length);

export const buildTemplateSwap = (objects: readonly ObjectView[], indexes: readonly number[], template: string): LabelledEdits => {
  const present = indexes.flatMap((index) => objects[index] ?? []);
  const name = template.trim();

  return {
    edits: present.filter((object) => object.template !== name).map((object) => ({ kind: 'object', index: object.index, template: name })),
    label: labelChangeTemplate(nameObjects(present), name),
  };
};

const FIELD_LABELS: Record<'angle' | 'x' | 'y' | 'z', string> = { angle: 'angle', x: 'X', y: 'Y', z: l10n.t('Z offset') };

export const buildFieldBatch = (
  objects: readonly ObjectView[],
  indexes: readonly number[],
  field: 'angle' | 'x' | 'y' | 'z',
  value: number,
): LabelledEdits => {
  const present = indexes.flatMap((index) => objects[index] ?? []);

  return {
    edits: present.map((object) => ({ kind: 'object', index: object.index, [field]: field === 'angle' ? turnAngle(0, (value * Math.PI) / 180) : value })),
    label: labelSetField(FIELD_LABELS[field], nameObjects(present)),
  };
};

export const buildPropertyBatch = (
  objects: readonly ObjectView[],
  indexes: readonly number[],
  key: string,
  value: DictValue | null,
  label = labelSetField(key, nameObjects(indexes.flatMap((index) => objects[index] ?? []))),
): LabelledEdits => ({
  edits: indexes.filter((index) => objects[index]).map((index) => ({ kind: 'property', owner: { object: index }, key, value })),
  label,
});
