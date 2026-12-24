import {
  Dict,
  DictEntry,
  DictValue,
  MapChunk,
  MapFile,
  MapScriptNode,
  MapSplice,
  MapTriggerArea,
  MapWaypointLink,
  findChunk,
  spliceMapMany,
  writeDict,
} from './mapFile';
import { encodeWindows1252 } from '../../core/windows1252';
import { findRenameSites, type ScriptNameKind } from './mapScriptRefs';
import { applyTerrainPatch, type MapTerrain, type TerrainPatch } from './mapTerrain';
import { getMapTerrain, toTerrainPatch, withTerrain } from './mapTerrainEdit';
import { addTextureClass } from './mapTextureClasses';
import {
  DEFAULT_MP_POSITION,
  MP_POSITION_INFO_VERSION,
  MP_POSITION_LIST_VERSION,
  readMapPositions,
} from './mapPositions';
import { MAX_SIDES } from './mapSides';
import { addWaterEdit, toWaterSplices, type WaterDraft, type WaterEdit } from './mapWaterEdit';
import { getCornerFlags, getRoadPointProperties, ROAD_END, ROAD_START, withEndCap, type RoadCorner } from './mapRoads';
import { toScriptSplices, type ScriptEdit } from './mapScriptEdit';
import { l10n } from '../../core/l10n';
import { joinBytes } from '../../core/joinBytes';

export const WAYPOINT_ID_KEY = 'waypointID';

const UNIQUE_ID_KEY = 'uniqueID';

const MAX_BATCH_DEPTH = 8;

const MAX_BATCH_EDITS = 50000;

const SIDES_LIST_VERSION = 6;

const SCRIPT_LIST_VERSION = 1;

const LIBRARY_MAPS_VERSION = 1;

type DictOwner =
  | 'world'
  | { side: number }
  | { object: number }
  | { team: number };

type MapEditBody =
  | { kind: 'timeOfDay'; value: number }
  | {
      kind: 'dict';
      owner: DictOwner;
      key: string;
      value: DictValue;
    }
  | {
      kind: 'property';
      owner: DictOwner;
      key: string;
      value: DictValue | null;
    }
  | {
      kind: 'object';
      index: number;
      x?: number;
      y?: number;
      z?: number;
      angle?: number;
      template?: string;
      flags?: number;
    }
  | {
      kind: 'objectAdd';
      template: string;
      x: number;
      y: number;
      z?: number;
      angle?: number;
      flags?: number;
      properties?: { key: string; value: DictValue }[];
      isNumbered?: boolean;
    }
  | {
      kind: 'roadAdd';
      template: string;
      from: [number, number];
      to: [number, number];
      corner?: RoadCorner;
      endCaps?: [boolean, boolean];
    }
  | {
      kind: 'teamAdd';
      name: string;
      owner: string;
      singleton?: boolean;
      units?: { template: string; count: number }[];
    }
  | {
      kind: 'sideAdd';
      properties: { key: string; value: DictValue }[];
    }
  | {
      kind: 'sideDelete';
      index: number;
    }
  | {
      kind: 'teamDelete';
      index: number;
    }
  | {
      kind: 'mpPositions';
      count: number;
    }
  | {
      kind: 'objectDelete';
      index: number;
      uniqueID?: string;
    }
  | { kind: 'waypointLink'; from: number; to: number; present: boolean }
  | {
      kind: 'areaSet';
      index: number;
      name?: string;
      points?: [number, number][];
    }
  | { kind: 'areaAdd'; name: string; points: [number, number][] }
  | { kind: 'areaDelete'; index: number }
  | { kind: 'scriptActive'; at: number; active: boolean }
  | ScriptEdit
  | {
      kind: 'scriptRename';
      target: Exclude<ScriptNameKind, 'path'>;
      from: string;
      to: string;
      owner?: string;
      toOwner?: string;
    }
  | {
      kind: 'light';
      config: number;
      light?: number;
      field: 'ambient' | 'color' | 'direction';
      value: [number, number, number];
    }
  | ({
      kind: 'terrainPatch';
    } & TerrainPatch)
  | {
      kind: 'textureClassAdd';
      name: string;
      width: number;
      firstTile?: number;
    }
  | WaterEdit
  | {
      kind: 'batch';
      edits: MapEdit[];
    };

export type MapEdit = MapEditBody & { label?: string };

type EditOf<K extends MapEdit['kind']> = Extract<MapEdit, { kind: K }>;

const OUTSIDE_ANY_CHUNK = { start: -1, end: -1 };

const concatBytes = (...parts: Uint8Array[]): Uint8Array => joinBytes(parts);

const u16 = (value: number): Uint8Array =>
  Uint8Array.of(value & 255, (value >>> 8) & 255);

const u32 = (value: number): Uint8Array => {
  const bytes = new Uint8Array(4);

  new DataView(bytes.buffer).setUint32(0, value >>> 0, true);

  return bytes;
};

const f32s = (...values: number[]): Uint8Array =>
  new Uint8Array(new Float32Array(values).buffer);

const encodeMapString = (text: string): Uint8Array => {
  const bytes = encodeWindows1252(text);

  if (bytes.length > 0xffff) {
    throw new Error(l10n.t('A map string holds up to 65,535 characters'));
  }

  return concatBytes(u16(bytes.length), bytes);
};

const requireFinite = (label: string, ...values: number[]): void => {
  if (!values.every(Number.isFinite)) {
    throw new Error(l10n.t('{0} must be a number', label));
  }
};

const checkTemplateName = (text: string): string => {
  const template = text.trim();

  if (!template || /[^\x20-\x7e]/.test(template)) {
    throw new Error(l10n.t('A template name is plain ASCII'));
  }

  return template;
};

const checkFlags = (flags: number): number => {
  if (!Number.isInteger(flags) || flags < -0x80000000 || flags > 0x7fffffff) {
    throw new Error(l10n.t('An object\'s flags are a 32-bit whole number'));
  }
  return flags;
};

const checkValue = (key: string, value: DictValue): void => {
  if (
    (value.type === 'bool' && typeof value.value !== 'boolean') ||
    ((value.type === 'int' || value.type === 'real') &&
      !Number.isFinite(value.value)) ||
    (value.type === 'int' && !Number.isInteger(value.value)) ||
    ((value.type === 'string' || value.type === 'wide') &&
      typeof value.value !== 'string')
  ) {
    throw new Error(l10n.t('{0} does not hold that {1}', key, value.type));
  }

  if (
    value.type === 'int' &&
    (value.value > 0x7fffffff || value.value < -0x80000000)
  ) {
    throw new Error(l10n.t('{0} is a 32-bit whole number', key));
  }
};

const checkArea = (name: string, points: [number, number][]): void => {
  if (!name.trim()) {
    throw new Error(l10n.t('A trigger area needs a name'));
  }

  if (points.length < 3) {
    throw new Error(l10n.t('A trigger area has at least three points'));
  }

  if (!points.every((point) => point.every(Number.isFinite))) {
    throw new Error(l10n.t('A point must be a number'));
  }
};

const readWaypointId = (entries: readonly DictEntry[]): number | undefined => {
  const entry = entries.find((candidate) => candidate.key === WAYPOINT_ID_KEY);

  return entry?.value.type === 'int' ? entry.value.value : undefined;
};

interface ObjectDraft {
  x: number;
  y: number;
  z: number;
  angle: number;
  flags: number;
  template: string;
  entries: DictEntry[];
  isTemplateChanged: boolean;
  isEntriesChanged: boolean;
  isDeleted: boolean;
}

interface AddedObject {
  x: number;
  y: number;
  z: number;
  angle: number;
  flags: number;
  template: string;
  entries: DictEntry[];
}

interface MapDraft {
  readonly map: MapFile;
  readonly addedNames: string[];
  nameIndexes: Map<string, number> | undefined;
  readonly fixed: Map<number, MapSplice>;
  readonly dicts: Map<string, { dict: Dict; entries: DictEntry[] }>;
  readonly objects: Map<number, ObjectDraft>;
  readonly added: AddedObject[];
  areas: (MapTriggerArea | null)[] | undefined;
  links: MapWaypointLink[] | undefined;
  readonly addedTeams: DictEntry[][];
  readonly addedSides: DictEntry[][];
  readonly deletedSides: Set<number>;
  readonly deletedTeams: Set<number>;
  positions: { added: number; isNewList: boolean } | undefined;
  readonly scriptNames: Map<number, MapSplice>;
  readonly scripts: ScriptEdit[];
  nextUniqueNumber: number | undefined;
  terrain: MapTerrain | undefined;
  readonly water: WaterDraft;
}

const createDraft = (map: MapFile): MapDraft => ({
  map,
  addedNames: [],
  nameIndexes: undefined,
  fixed: new Map(),
  dicts: new Map(),
  objects: new Map(),
  added: [],
  areas: undefined,
  links: undefined,
  addedTeams: [],
  addedSides: [],
  deletedSides: new Set(),
  deletedTeams: new Set(),
  positions: undefined,
  scriptNames: new Map(),
  scripts: [],
  nextUniqueNumber: undefined,
  terrain: undefined,
  water: {},
});

const internName = (draft: MapDraft, name: string): number => {
  if (!draft.nameIndexes) {
    draft.nameIndexes = new Map();
    for (const [index, existing] of draft.map.names) {
      if (!draft.nameIndexes.has(existing)) {
        draft.nameIndexes.set(existing, index);
      }
    }
  }

  const existing = draft.nameIndexes.get(name);

  if (existing !== undefined) {
    return existing;
  }

  if (!/^[\x20-\x7e]{1,255}$/.test(name)) {
    throw new Error(l10n.t('{0} is not a name a map can hold', name));
  }

  let highest = 0;

  for (const key of draft.map.names.keys()) {
    highest = Math.max(highest, key);
  }

  const index = highest + 1 + draft.addedNames.length;

  if (index >= 1 << 23) {
    throw new Error(l10n.t('The name table is full'));
  }
  draft.addedNames.push(name);
  draft.nameIndexes.set(name, index);

  return index;
};

const findObject = (draft: MapDraft, index: number): ObjectDraft | undefined => {
  let object = draft.objects.get(index);

  if (!object) {
    const read = draft.map.objects[index];

    if (!read) {
      return undefined;
    }
    object = {
      x: read.x,
      y: read.y,
      z: read.z,
      angle: read.angle,
      flags: read.flags,
      template: read.template,
      entries: read.properties.entries,
      isTemplateChanged: false,
      isEntriesChanged: false,
      isDeleted: false,
    };
    draft.objects.set(index, object);
  }

  return object.isDeleted ? undefined : object;
};

const requireObject = (draft: MapDraft, index: number): ObjectDraft => {
  const object = findObject(draft, index);

  if (!object) {
    throw new Error(l10n.t('There is no such object'));
  }

  return object;
};

const listObjectEntries = (draft: MapDraft): DictEntry[][] => [
  ...draft.map.objects.flatMap((_, index) => {
    const object = findObject(draft, index);

    return object ? [object.entries] : [];
  }),
  ...draft.added.map((object) => object.entries),
];

interface OwnedEntries {
  entries: DictEntry[];
  set(entries: DictEntry[]): void;
}

const findOwnerEntries = (draft: MapDraft, owner: DictOwner): OwnedEntries | undefined => {
  if (typeof owner === 'object' && 'object' in owner) {
    const object = findObject(draft, owner.object);

    return (
      object && {
        entries: object.entries,
        set(entries) {
          object.entries = entries;
          object.isEntriesChanged = true;
        },
      }
    );
  }

  const key = owner === 'world' ? 'world' : 'side' in owner ? `side:${owner.side}` : `team:${owner.team}`;
  const dict =
    owner === 'world' ? draft.map.worldInfo : 'side' in owner ? draft.map.sides[owner.side] : draft.map.teams[owner.team];

  if (!dict) {
    return undefined;
  }

  return {
    entries: draft.dicts.get(key)?.entries ?? dict.entries,
    set(entries) {
      draft.dicts.set(key, { dict, entries });
    },
  };
};

const setProperty = (draft: MapDraft, edit: EditOf<'property'>): void => {
  const owned = findOwnerEntries(draft, edit.owner);

  if (!owned) {
    throw new Error(l10n.t('There is no such dictionary'));
  }

  const entry = owned.entries.find((candidate) => candidate.key === edit.key);

  if (edit.value === null) {
    if (entry) {
      owned.set(owned.entries.filter((candidate) => candidate !== entry));
    }
    return;
  }

  const value = edit.value;

  checkValue(edit.key, value);

  if (entry && entry.value.type !== value.type) {
    throw new Error(l10n.t('{0} holds a {1}, not a {2}', edit.key, entry.value.type, value.type));
  }

  if (entry) {
    owned.set(owned.entries.map((candidate) => (candidate === entry ? { ...entry, value } : candidate)));
    return;
  }

  owned.set([...owned.entries, { key: edit.key, keyIndex: internName(draft, edit.key), value }]);
};

const moveObject = (draft: MapDraft, edit: EditOf<'object'>): void => {
  const object = requireObject(draft, edit.index);
  const next = {
    x: edit.x ?? object.x,
    y: edit.y ?? object.y,
    z: edit.z ?? object.z,
    angle: edit.angle ?? object.angle,
  };

  requireFinite(l10n.t('A position'), next.x, next.y, next.z, next.angle);
  Object.assign(object, next);

  if (edit.flags !== undefined) {
    object.flags = checkFlags(edit.flags);
  }

  if (edit.template !== undefined) {
    object.template = checkTemplateName(edit.template);
    object.isTemplateChanged = true;
  }
};

const readWaypointName = (entries: readonly DictEntry[]): string | undefined => {
  const entry = entries.find((candidate) => candidate.key === 'waypointName');

  return entry?.value.type === 'string' ? entry.value.value : undefined;
};

const checkWaypointUnique = (draft: MapDraft, entries: readonly DictEntry[]): void => {
  const id = readWaypointId(entries);
  const name = readWaypointName(entries)?.toLowerCase() || undefined;

  if (id === undefined && name === undefined) {
    return;
  }

  for (const other of listObjectEntries(draft)) {
    if (id !== undefined && readWaypointId(other) === id) {
      throw new Error(l10n.t('A waypoint has the id {0} already', id));
    }
    if (name !== undefined && readWaypointName(other)?.toLowerCase() === name) {
      throw new Error(l10n.t('This name is taken by another waypoint.'));
    }
  }
};

const readUniqueNumber = (entries: readonly DictEntry[]): number => {
  const value = entries.find((entry) => entry.key === UNIQUE_ID_KEY)?.value;
  const number = value?.type === 'string' ? Number(/(\d+)$/.exec(value.value)?.[1]) : NaN;

  return Number.isFinite(number) ? number : 0;
};

const addObject = (draft: MapDraft, edit: EditOf<'objectAdd'>): void => {
  requireFinite(l10n.t('A position'), edit.x, edit.y, edit.z ?? 0, edit.angle ?? 0);

  const template = checkTemplateName(edit.template);
  const properties = edit.isNumbered
    ? [
        ...(edit.properties ?? []).filter((entry) => entry.key !== UNIQUE_ID_KEY),
        { key: UNIQUE_ID_KEY, value: { type: 'string', value: `${template} ${takeUniqueNumber(draft)}` } as DictValue },
      ]
    : (edit.properties ?? []);
  const entries = properties.map(({ key, value }): DictEntry => {
    checkValue(key, value);

    return { key, keyIndex: internName(draft, key), value };
  });

  const flags = checkFlags(edit.flags ?? 0);

  checkWaypointUnique(draft, entries);

  draft.added.push({
    x: edit.x,
    y: edit.y,
    z: edit.z ?? 0,
    angle: edit.angle ?? 0,
    flags,
    template,
    entries,
  });
};

const addRoad = (draft: MapDraft, edit: EditOf<'roadAdd'>): void => {
  const template = checkTemplateName(edit.template);
  const [x0, y0] = Array.isArray(edit.from) ? edit.from : [NaN, NaN];
  const [x1, y1] = Array.isArray(edit.to) ? edit.to : [NaN, NaN];
  const corner = getCornerFlags(edit.corner ?? 'broad');
  const [startCap, endCap] = edit.endCaps ?? [false, false];
  const endNumber = takeUniqueNumber(draft);
  const startNumber = takeUniqueNumber(draft);

  addObject(draft, {
    kind: 'objectAdd',
    template,
    x: x0,
    y: y0,
    flags: withEndCap(ROAD_START | corner, startCap === true),
    properties: getRoadPointProperties(template, startNumber),
  });
  addObject(draft, {
    kind: 'objectAdd',
    template,
    x: x1,
    y: y1,
    flags: withEndCap(ROAD_END | corner, endCap === true),
    properties: getRoadPointProperties(template, endNumber),
  });
};

const takeUniqueNumber = (draft: MapDraft): number => {
  draft.nextUniqueNumber ??= listObjectEntries(draft).reduce((highest, entries) => Math.max(highest, readUniqueNumber(entries) + 1), 1);
  return draft.nextUniqueNumber++;
};

const findDeleted = (map: MapFile, edit: EditOf<'objectDelete'>): number => {
  const holds = (index: number) => {
    const value = map.objects[index]?.properties.entries.find((entry) => entry.key === UNIQUE_ID_KEY)?.value;

    return value?.type === 'string' && value.value === edit.uniqueID;
  };

  if (Number.isInteger(edit.index) && holds(edit.index)) {
    return edit.index;
  }

  const found = map.objects.filter((object) => holds(object.index));

  if (found.length !== 1) {
    throw new Error(found.length ? l10n.t('{0} objects hold the uniqueID {1}', found.length, edit.uniqueID) : l10n.t('No object holds the uniqueID {0} any more', edit.uniqueID));
  }
  return found[0].index;
};

const setLinks = (draft: MapDraft, links: MapWaypointLink[]): void => {
  if (!draft.map.waypointLinksChunk && findChunk(draft.map.chunks, 'WaypointsList')) {
    throw new Error(l10n.t('The waypoint links could not be read, so they are kept'));
  }
  draft.links = links;
};

const getLinks = (draft: MapDraft): MapWaypointLink[] => draft.links ?? draft.map.waypointLinks;

const deleteObject = (draft: MapDraft, index: number): void => {
  const object = requireObject(draft, index);
  const id = readWaypointId(object.entries);

  object.isDeleted = true;

  if (
    id !== undefined &&
    !listObjectEntries(draft).some((entries) => readWaypointId(entries) === id) &&
    getLinks(draft).some((link) => link.from === id || link.to === id)
  ) {
    setLinks(
      draft,
      getLinks(draft).filter((link) => link.from !== id && link.to !== id),
    );
  }
};

const setLink = (draft: MapDraft, edit: EditOf<'waypointLink'>): void => {
  const links = getLinks(draft);
  const same = (link: MapWaypointLink) => link.from === edit.from && link.to === edit.to;
  const present = links.some(same);

  if (!edit.present) {
    if (present) {
      setLinks(draft, links.filter((link) => !same(link)));
    }
    return;
  }

  if (edit.from === edit.to) {
    throw new Error(l10n.t('A waypoint cannot link to itself'));
  }

  const ids = new Set(listObjectEntries(draft).map(readWaypointId));

  if (!ids.has(edit.from) || !ids.has(edit.to)) {
    throw new Error(l10n.t('A link joins two waypoints that are in the map'));
  }

  if (!present) {
    setLinks(draft, [...links, { from: edit.from, to: edit.to }]);
  }
};

const editArea = (draft: MapDraft, edit: EditOf<'areaSet' | 'areaAdd' | 'areaDelete'>): void => {
  if (!draft.map.triggerAreaSpan && findChunk(draft.map.chunks, 'TriggerAreas')) {
    throw new Error(l10n.t('The trigger areas could not be read, so they are kept'));
  }

  const areas = (draft.areas ??= [...draft.map.triggerAreas]);

  if (edit.kind === 'areaAdd') {
    checkArea(edit.name, edit.points);

    const id = areas.reduce((highest, area) => Math.max(highest, area?.id ?? -1), -1) + 1;

    areas.push({ name: edit.name, layerName: '', id, points: edit.points, trailing: 0 });
    return;
  }

  const area = edit.index < draft.map.triggerAreas.length ? areas[edit.index] : undefined;

  if (!area) {
    throw new Error(l10n.t('There is no such trigger area'));
  }

  if (edit.kind === 'areaDelete') {
    areas[edit.index] = null;
    return;
  }

  const changed = {
    ...area,
    name: edit.name ?? area.name,
    points: edit.points ?? area.points,
  };

  checkArea(changed.name, changed.points);
  areas[edit.index] = changed;
};

const readTeamName = (entries: readonly DictEntry[]): string | undefined => {
  const value = entries.find((entry) => entry.key === 'teamName')?.value;

  return value?.type === 'string' ? value.value : undefined;
};

const addTeam = (draft: MapDraft, edit: EditOf<'teamAdd'>): void => {
  requireTeamsRead(draft.map);

  const name = edit.name.trim();

  if (!/^[\x20-\x2e\x30-\x7e]{1,255}$/.test(name)) {
    throw new Error(l10n.t('A team name is plain ASCII, without a slash'));
  }

  const taken = [...draft.map.teams.map((team) => readTeamName(team.entries)), ...draft.addedTeams.map(readTeamName)];

  if (taken.some((other) => other?.toLowerCase() === name.toLowerCase())) {
    throw new Error(l10n.t('A team is called {0} already', name));
  }
  if (!listSideEntries(draft).some((entries) => readPlayerName(entries) === edit.owner)) {
    throw new Error(l10n.t('No player is called {0}', edit.owner));
  }
  const entries: [string, DictValue][] = [
    ['teamName', { type: 'string', value: name }],
    ['teamOwner', { type: 'string', value: edit.owner }],
    ['teamIsSingleton', { type: 'bool', value: edit.singleton === true }],
    ...(edit.units ? listTeamUnitEntries(edit.units) : []),
  ];

  draft.addedTeams.push(entries.map(([key, value]) => ({ key, keyIndex: internName(draft, key), value })));
};

const TEAM_UNIT_SLOTS = 7;

const listTeamUnitEntries = (units: NonNullable<EditOf<'teamAdd'>['units']>): [string, DictValue][] => {
  if (!units.length || units.length > TEAM_UNIT_SLOTS) {
    throw new Error(l10n.t('A team holds one to {0} kinds of unit', TEAM_UNIT_SLOTS));
  }
  for (const { template, count } of units) {
    if (typeof template !== 'string' || !template.trim() || !Number.isInteger(count) || count < 1 || count > 999) {
      throw new Error(l10n.t('Each kind of unit needs a template and a count of 1 to 999'));
    }
  }

  const int = (value: number): DictValue => ({ type: 'int', value });
  const text = (value: string): DictValue => ({ type: 'string', value });

  return [
    ['teamProductionPriority', int(0)],
    ...Array.from({ length: TEAM_UNIT_SLOTS }, (_, at): [string, DictValue][] => [
      [`teamUnitMaxCount${at + 1}`, int(units[at]?.count ?? 0)],
      [`teamUnitMinCount${at + 1}`, int(units[at]?.count ?? 0)],
    ]).flat(),
    ['teamDescription', text('')],
    ['teamMaxInstances', int(1)],
    ['teamProductionPrioritySuccessIncrease', int(0)],
    ['teamProductionPriorityFailureDecrease', int(0)],
    ['teamInitialIdleSeconds', int(0)],
    ['teamExecutesActionsOnCreate', { type: 'bool', value: false }],
    ['teamDestroyedThreshold', { type: 'real', value: 0.5 }],
    ...units.flatMap(({ template }, at): [string, DictValue][] => [
      [`teamUnitType${at + 1}`, text(template.trim())],
      [`teamUnitUpgradeList${at + 1}`, text('')],
      [`teamUnitExperienceLevel${at + 1}`, int(1)],
    ]),
  ];
};

const requireTeamsRead = (map: MapFile): MapChunk => {
  const chunk = findChunk(map.chunks, 'Teams');
  const last = map.teams[map.teams.length - 1];

  if (!chunk || (last ? last.end !== chunk.end : chunk.end !== chunk.start + 4)) {
    throw new Error(l10n.t('The teams could not be read, so they are kept'));
  }
  return chunk;
};

const deleteTeam = (draft: MapDraft, edit: EditOf<'teamDelete'>): void => {
  requireTeamsRead(draft.map);
  if (!Number.isInteger(edit.index) || !draft.map.teams[edit.index]) {
    throw new Error(l10n.t('There is no such team'));
  }
  draft.deletedTeams.add(edit.index);
};

const readPlayerName = (entries: readonly DictEntry[]): string | undefined => {
  const value = entries.find((entry) => entry.key === 'playerName')?.value;

  return value?.type === 'string' ? value.value : undefined;
};

const listSideEntries = (draft: MapDraft): DictEntry[][] => [
  ...draft.map.sides.flatMap((side, index) => (draft.deletedSides.has(index) ? [] : [side.entries])),
  ...draft.addedSides,
];

const requireSidesRead = (map: MapFile, action: string): void => {
  const sides = findChunk(map.chunks, 'SidesList');
  const scripts = findChunk(map.chunks, 'PlayerScriptsList');

  if ((sides && map.problems.some((problem) => problem.startsWith('SidesList'))) || (scripts && map.problems.some((problem) => problem.startsWith('PlayerScriptsList')))) {
    throw new Error(l10n.t('The players could not be read, so they are kept'));
  }
  if (scripts && (scripts.children ?? []).length !== map.sides.length) {
    throw new Error(l10n.t('The script lists do not pair with the players, so no player is {0}', action));
  }
};

const deleteSide = (draft: MapDraft, edit: EditOf<'sideDelete'>): void => {
  const { map } = draft;

  requireSidesRead(map, 'removed');

  const side = Number.isInteger(edit.index) ? map.sides[edit.index] : undefined;

  if (!side || !map.sideEnds || map.sideEnds.length !== map.sides.length) {
    throw new Error(l10n.t('There is no such player'));
  }
  if (!readPlayerName(side.entries)) {
    throw new Error(l10n.t('The neutral player stays: every map holds it'));
  }
  draft.deletedSides.add(edit.index);
};

const readTeamOwner = (entries: readonly DictEntry[]): string | undefined => {
  const value = entries.find((entry) => entry.key === 'teamOwner')?.value;

  return value?.type === 'string' ? value.value : undefined;
};

const checkTeamOwners = (draft: MapDraft): void => {
  if (!draft.deletedSides.size) {
    return;
  }

  const removed = new Set([...draft.deletedSides].map((index) => readPlayerName(draft.map.sides[index].entries)?.toLowerCase()));
  const sideEntries = (index: number) => draft.dicts.get(`side:${index}`)?.entries ?? draft.map.sides[index].entries;
  const left = new Set([
    ...draft.map.sides.flatMap((_, index) => (draft.deletedSides.has(index) ? [] : [readPlayerName(sideEntries(index))?.toLowerCase()])),
    ...draft.addedSides.map((entries) => readPlayerName(entries)?.toLowerCase()),
  ]);
  const teams = [
    ...draft.map.teams.flatMap((team, index) => (draft.deletedTeams.has(index) ? [] : [draft.dicts.get(`team:${index}`)?.entries ?? team.entries])),
    ...draft.addedTeams,
  ];

  for (const entries of teams) {
    const owner = readTeamOwner(entries)?.toLowerCase();

    if (owner !== undefined && removed.has(owner) && !left.has(owner)) {
      throw new Error(l10n.t('Team {0} belongs to {1}, whom this edit removes', readTeamName(entries) ?? '', readTeamOwner(entries)));
    }
  }
};

const addSide = (draft: MapDraft, edit: EditOf<'sideAdd'>): void => {
  const { map } = draft;

  requireSidesRead(map, 'added');
  if (!Array.isArray(edit.properties)) {
    throw new Error(l10n.t('This player is not one the map editor sends'));
  }

  const entries = edit.properties.map(({ key, value }): DictEntry => {
    checkValue(key, value);

    return { key, keyIndex: internName(draft, key), value };
  });
  const name = readPlayerName(entries);

  if (name === undefined || (name !== '' && !/^[\x21-\x2e\x30-\x7e]{1,255}$/.test(name))) {
    throw new Error(l10n.t('A player name is plain ASCII, without a space or a slash'));
  }
  if (listSideEntries(draft).some((other) => readPlayerName(other)?.toLowerCase() === name.toLowerCase())) {
    throw new Error(l10n.t('A player is called {0} already', name || 'neutral'));
  }
  if (map.sides.length - draft.deletedSides.size + draft.addedSides.length >= MAX_SIDES) {
    throw new Error(l10n.t('A map holds up to {0} players', MAX_SIDES));
  }
  draft.addedSides.push(entries);
};

const fillPositions = (draft: MapDraft, edit: EditOf<'mpPositions'>): void => {
  if (!Number.isInteger(edit.count) || edit.count < 0 || edit.count > 64) {
    throw new Error(l10n.t('The multiplayer positions are 0 to 64'));
  }

  const read = readMapPositions(draft.map);
  const held = (read?.count ?? 0) + (draft.positions?.added ?? 0);

  if (held < edit.count) {
    draft.positions = { added: (draft.positions?.added ?? 0) + edit.count - held, isNewList: !read };
  }
};

const setFixed = (draft: MapDraft, start: number, bytes: Uint8Array): void => {
  draft.fixed.set(start, { start, end: start + bytes.length, bytes });
};

const hasScriptAt = (map: MapFile, at: number): boolean => {
  const nodes = (list: MapScriptNode[]): MapScriptNode[] =>
    list.flatMap((node) => [node, ...(node.kind === 'group' ? nodes(node.children) : [])]);

  return map.scripts.some((list) => nodes(list).some((node) => node.activeAt === at));
};

const RENAME_TARGETS: ReadonlySet<string> = new Set(['team', 'waypoint', 'area', 'unit', 'player']);

const renameInScripts = (draft: MapDraft, edit: EditOf<'scriptRename'>): void => {
  if (
    !RENAME_TARGETS.has(edit.target) ||
    typeof edit.from !== 'string' ||
    typeof edit.to !== 'string' ||
    (edit.target === 'team' ? typeof edit.owner !== 'string' : edit.owner !== undefined) ||
    (edit.toOwner !== undefined && (edit.target !== 'team' || typeof edit.toOwner !== 'string' || edit.toOwner.includes('/')))
  ) {
    throw new Error(l10n.t('This rename is not one the map editor sends'));
  }
  if (!edit.from || !edit.to.trim()) {
    throw new Error(l10n.t('A name cannot be empty'));
  }
  if (edit.target === 'team' && edit.to.includes('/')) {
    throw new Error(l10n.t('A team name is plain ASCII, without a slash'));
  }

  for (const { start, end, text } of findRenameSites(draft.map, { kind: edit.target, name: edit.from, owner: edit.owner }, edit.to, edit.toOwner)) {
    if (draft.scriptNames.has(start)) {
      throw new Error(l10n.t('Two renames change the same script parameter'));
    }
    draft.scriptNames.set(start, { start, end, bytes: encodeMapString(text) });
  }
};

const addEdit = (draft: MapDraft, edit: Exclude<MapEdit, { kind: 'batch' }>): void => {
  const { map } = draft;

  switch (edit.kind) {
    case 'timeOfDay': {
      if (!map.lighting) {
        throw new Error(l10n.t('This map has no lighting'));
      }

      if (![1, 2, 3, 4].includes(edit.value)) {
        throw new Error(l10n.t('The time of day is 1 to 4'));
      }

      setFixed(draft, map.lighting.timeOfDayAt, u32(edit.value));
      return;
    }
    case 'scriptActive':
      if (!hasScriptAt(map, edit.at)) {
        throw new Error(l10n.t('There is no script there'));
      }
      setFixed(draft, edit.at, Uint8Array.of(edit.active ? 1 : 0));
      return;
    case 'light': {
      const light = edit.light ?? 0;
      const offset = ({ ambient: 0, color: 12, direction: 24 } as Record<string, number>)[edit.field];

      if (
        !map.lighting ||
        !(edit.config >= 0 && edit.config <= 3) ||
        !Number.isInteger(edit.config) ||
        !Number.isInteger(light) ||
        light < 0 ||
        light > 8 ||
        offset === undefined
      ) {
        throw new Error(l10n.t('There is no such lighting'));
      }

      if (!Array.isArray(edit.value) || edit.value.length !== 3 || !edit.value.every(Number.isFinite)) {
        throw new Error(l10n.t('A light holds three numbers'));
      }

      const at =
        map.lighting.timeOfDayAt +
        4 +
        edit.config * 9 * 9 * 4 +
        light * 9 * 4 +
        offset;

      setFixed(draft, at, f32s(...edit.value));
      return;
    }
    case 'dict': {
      const owned = findOwnerEntries(draft, edit.owner);

      if (!owned) {
        throw new Error(l10n.t('There is no such dictionary'));
      }

      if (!owned.entries.some((candidate) => candidate.key === edit.key)) {
        throw new Error(l10n.t('There is no {0} to change', edit.key));
      }

      setProperty(draft, { ...edit, kind: 'property' });
      return;
    }
    case 'property':
      setProperty(draft, edit);
      return;
    case 'object':
      moveObject(draft, edit);
      return;
    case 'objectAdd':
      addObject(draft, edit);
      return;
    case 'roadAdd':
      addRoad(draft, edit);
      return;
    case 'objectDelete':
      deleteObject(draft, edit.index);
      return;
    case 'waypointLink':
      setLink(draft, edit);
      return;
    case 'areaSet':
    case 'areaAdd':
    case 'areaDelete':
      editArea(draft, edit);
      return;
    case 'teamAdd':
      addTeam(draft, edit);
      return;
    case 'sideAdd':
      addSide(draft, edit);
      return;
    case 'sideDelete':
      deleteSide(draft, edit);
      return;
    case 'teamDelete':
      deleteTeam(draft, edit);
      return;
    case 'mpPositions':
      fillPositions(draft, edit);
      return;
    case 'scriptSet':
    case 'scriptInsert':
    case 'scriptDelete':
    case 'scriptMove':
      draft.scripts.push(edit);
      return;
    case 'scriptRename':
      renameInScripts(draft, edit);
      return;
    case 'terrainPatch':
      draft.terrain = applyTerrainPatch(draft.terrain ?? getMapTerrain(map), toTerrainPatch(edit));
      return;
    case 'textureClassAdd':
      draft.terrain = addTextureClass(draft.terrain ?? getMapTerrain(map), edit.name, edit.width, edit.firstTile);
      return;
    case 'waterAdd':
    case 'waterSet':
    case 'waterDelete':
      addWaterEdit(draft.water, map, edit);
      return;
  }
};

const buildChunk = (draft: MapDraft, name: string, version: number, payload: Uint8Array): Uint8Array =>
  concatBytes(u32(internName(draft, name)), u16(version), u32(payload.length), payload);

const writeAreas = (areas: MapTriggerArea[]): Uint8Array =>
  joinBytes([
    u32(areas.length),
    ...areas.map((area) =>
      joinBytes([
        encodeMapString(area.name),
        encodeMapString(area.layerName),
        u32(area.id),
        u32(area.points.length),
        ...area.points.map(([x, y]) => f32s(x, y)),
        u32(area.trailing),
      ]),
    ),
  ]);

const writeLinks = (links: MapWaypointLink[]): Uint8Array =>
  concatBytes(u32(links.length), ...links.map(({ from, to }) => concatBytes(u32(from), u32(to))));

const writeObjectPayload = (object: AddedObject): Uint8Array =>
  concatBytes(
    f32s(object.x, object.y, object.z, object.angle),
    u32(object.flags),
    encodeMapString(object.template),
    writeDict(object.entries),
  );

const toSplices = (draft: MapDraft): MapSplice[] => {
  const { map } = draft;
  const splices: MapSplice[] = [
    ...draft.fixed.values(),
    ...draft.scriptNames.values(),
    ...toScriptSplices({ map, names: map.names, intern: (name) => internName(draft, name) }, draft.scripts),
  ];
  const appended: Uint8Array[] = [];

  for (const { dict, entries } of draft.dicts.values()) {
    splices.push({ start: dict.start, end: dict.end, bytes: writeDict(entries) });
  }

  for (const [index, object] of draft.objects) {
    const read = map.objects[index];

    if (object.isDeleted) {
      splices.push({ start: read.chunk.header, end: read.chunk.end, bytes: new Uint8Array(0) });
      continue;
    }
    if (object.x !== read.x || object.y !== read.y || object.z !== read.z || object.angle !== read.angle) {
      splices.push({ start: read.chunk.start, end: read.chunk.start + 16, bytes: f32s(object.x, object.y, object.z, object.angle) });
    }
    if (object.flags !== read.flags) {
      splices.push({ start: read.chunk.start + 16, end: read.chunk.start + 20, bytes: u32(object.flags) });
    }
    if (object.isTemplateChanged) {
      splices.push({ start: read.templateSpan[0], end: read.templateSpan[1], bytes: encodeMapString(object.template) });
    }
    if (object.isEntriesChanged) {
      splices.push({ start: read.properties.start, end: read.properties.end, bytes: writeDict(object.entries) });
    }
  }

  if (draft.added.length) {
    const records = joinBytes(draft.added.map((object) => buildChunk(draft, 'Object', 3, writeObjectPayload(object))));
    const list = findChunk(map.chunks, 'ObjectsList');

    if (list) {
      splices.push({ start: list.end, end: list.end, bytes: records, inside: list });
    } else {
      appended.push(buildChunk(draft, 'ObjectsList', 3, records));
    }
  }

  if (draft.areas) {
    const areas = draft.areas.filter((area): area is MapTriggerArea => area !== null);
    const span = map.triggerAreaSpan;

    if (span) {
      splices.push({ start: span[0], end: span[1], bytes: writeAreas(areas) });
    } else {
      appended.push(buildChunk(draft, 'TriggerAreas', 1, writeAreas(areas)));
    }
  }

  if (draft.links) {
    const chunk = map.waypointLinksChunk;

    if (chunk) {
      splices.push({ start: chunk.start, end: chunk.end, bytes: writeLinks(draft.links) });
    } else if (draft.links.length) {
      appended.push(buildChunk(draft, 'WaypointsList', 1, writeLinks(draft.links)));
    }
  }

  const water = toWaterSplices(map, draft.water, (name, version, payload) => buildChunk(draft, name, version, payload));

  splices.push(...water.splices);
  appended.push(...water.appended);

  const removals: MapSplice[] = [];
  const remove = (start: number, end: number) => removals.push({ start, end, bytes: new Uint8Array(0) });

  if (draft.addedTeams.length || draft.deletedTeams.size) {
    const chunk = findChunk(map.chunks, 'Teams')!;

    for (const index of draft.deletedTeams) {
      remove(map.teams[index].start, map.teams[index].end);
    }
    splices.push({ start: chunk.start, end: chunk.start + 4, bytes: u32(map.teams.length - draft.deletedTeams.size + draft.addedTeams.length) });
    if (draft.addedTeams.length) {
      splices.push({ start: chunk.end, end: chunk.end, bytes: joinBytes(draft.addedTeams.map(writeDict)), inside: chunk });
    }
  }

  if (draft.deletedSides.size) {
    const sides = findChunk(map.chunks, 'SidesList')!;
    const scripts = findChunk(map.chunks, 'PlayerScriptsList');
    const libraries = findChunk(map.chunks, 'LibraryMapLists');
    const countAt = sides.start + (sides.version >= 6 ? 1 : 0);

    for (const index of draft.deletedSides) {
      const script = scripts?.children?.[index];
      const library = libraries?.children?.[index];

      remove(map.sides[index].start, map.sideEnds![index]);
      if (script) {
        remove(script.header, script.end);
      }
      if (library) {
        remove(library.header, library.end);
      }
    }
    if (!draft.addedSides.length) {
      splices.push({ start: countAt, end: countAt + 4, bytes: u32(map.sides.length - draft.deletedSides.size) });
    }
  }

  if (draft.addedSides.length) {
    const sides = findChunk(map.chunks, 'SidesList');
    const records = joinBytes(draft.addedSides.map((entries) => concatBytes(writeDict(entries), u32(0))));
    const count = map.sides.length - draft.deletedSides.size + draft.addedSides.length;

    if (sides) {
      const countAt = sides.start + (sides.version >= 6 ? 1 : 0);

      splices.push(
        { start: countAt, end: countAt + 4, bytes: u32(count) },
        { start: sides.end, end: sides.end, bytes: records, inside: sides },
      );
    } else {
      appended.push(buildChunk(draft, 'SidesList', SIDES_LIST_VERSION, concatBytes(Uint8Array.of(1), u32(count), records)));
    }

    const scripts = findChunk(map.chunks, 'PlayerScriptsList');
    const emptyList = () => buildChunk(draft, 'ScriptList', SCRIPT_LIST_VERSION, new Uint8Array(0));

    if (scripts) {
      splices.push({ start: scripts.end, end: scripts.end, bytes: joinBytes(draft.addedSides.map(emptyList)), inside: scripts });
    } else {
      appended.push(buildChunk(draft, 'PlayerScriptsList', SCRIPT_LIST_VERSION, joinBytes(Array.from({ length: count }, emptyList))));
    }

    const libraries = findChunk(map.chunks, 'LibraryMapLists');

    if (libraries && (libraries.children ?? []).length === map.sides.length) {
      const emptyLibraries = () => buildChunk(draft, 'LibraryMaps', LIBRARY_MAPS_VERSION, u32(0));

      splices.push({ start: libraries.end, end: libraries.end, bytes: joinBytes(draft.addedSides.map(emptyLibraries)), inside: libraries });
    }
  }

  if (draft.positions) {
    const records = joinBytes(
      Array.from({ length: draft.positions.added }, () =>
        buildChunk(draft, 'MPPositionInfo', MP_POSITION_INFO_VERSION, DEFAULT_MP_POSITION),
      ),
    );
    const list = findChunk(map.chunks, 'MPPositionList');

    if (list) {
      splices.push({ start: list.end, end: list.end, bytes: records, inside: list });
    } else {
      appended.push(buildChunk(draft, 'MPPositionList', MP_POSITION_LIST_VERSION, records));
    }
  }

  const isRemoved = (splice: MapSplice) =>
    removals.some((removal) =>
      splice.end > splice.start
        ? removal.start <= splice.start && splice.end <= removal.end
        : removal.start < splice.start && splice.start < removal.end,
    );
  const kept = splices.filter((splice) => !isRemoved(splice));

  splices.length = 0;
  splices.push(...kept, ...removals);

  if (appended.length) {
    splices.push({ start: map.body.length, end: map.body.length, bytes: joinBytes(appended), inside: OUTSIDE_ANY_CHUNK });
  }

  if (draft.addedNames.length) {
    const count = new DataView(map.body.buffer, map.body.byteOffset, map.body.byteLength).getUint32(4, true);
    let index = Math.max(0, ...map.names.keys());

    splices.push(
      { start: 4, end: 8, bytes: u32(count + draft.addedNames.length) },
      {
        start: map.namesEnd,
        end: map.namesEnd,
        bytes: joinBytes(
          draft.addedNames.map((name) =>
            concatBytes(
              Uint8Array.of(name.length),
              Uint8Array.from(name, (char) => char.charCodeAt(0)),
              u32(++index),
            ),
          ),
        ),
        inside: OUTSIDE_ANY_CHUNK,
      },
    );
  }

  return splices;
};

const BATCH_STAGE: Partial<Record<MapEdit['kind'], number>> = {
  objectDelete: 1,
  areaDelete: 1,
  waterDelete: 1,
  objectAdd: 2,
  roadAdd: 2,
  waterAdd: 2,
  areaAdd: 2,
  sideAdd: 2,
  sideDelete: 1,
  teamDelete: 1,
  teamAdd: 3,
  waypointLink: 4,
};

const flattenBatch = (map: MapFile, edit: MapEdit): Exclude<MapEdit, { kind: 'batch' }>[] => {
  const flat: Exclude<MapEdit, { kind: 'batch' }>[] = [];
  const walk = (next: MapEdit, depth: number) => {
    if (next.kind !== 'batch') {
      if (flat.length >= MAX_BATCH_EDITS) {
        throw new Error(l10n.t('A batch holds up to {0} edits', MAX_BATCH_EDITS));
      }
      flat.push(next.kind === 'objectDelete' && next.uniqueID !== undefined ? { ...next, index: findDeleted(map, next) } : next);
      return;
    }
    if (depth >= MAX_BATCH_DEPTH || !Array.isArray(next.edits)) {
      throw new Error(l10n.t('This batch of edits is not one the map editor sends'));
    }
    next.edits.forEach((inner) => walk(inner, depth + 1));
  };

  walk(edit, 0);

  const stage = (candidate: MapEdit) => BATCH_STAGE[candidate.kind] ?? 0;
  const deleteIndex = (candidate: MapEdit) =>
    candidate.kind === 'objectDelete' || candidate.kind === 'areaDelete' || candidate.kind === 'waterDelete' || candidate.kind === 'sideDelete' || candidate.kind === 'teamDelete'
      ? candidate.index
      : 0;

  return flat
    .map((candidate, order) => ({ candidate, order }))
    .sort(
      (a, b) =>
        stage(a.candidate) - stage(b.candidate) ||
        deleteIndex(b.candidate) - deleteIndex(a.candidate) ||
        a.order - b.order,
    )
    .map(({ candidate }) => candidate);
};

const isUnchanged = (body: Uint8Array, { start, end, bytes }: MapSplice): boolean =>
  bytes.length === end - start && bytes.every((byte, offset) => byte === body[start + offset]);

export const applyMapEdit = (map: MapFile, edit: MapEdit): MapFile => applyMapEditSplices(map, edit).map;

export const applyMapEditSplices = (map: MapFile, edit: MapEdit): { map: MapFile; splices: MapSplice[] } => {
  const draft = createDraft(map);

  for (const each of flattenBatch(map, edit)) {
    addEdit(draft, each);
  }
  checkTeamOwners(draft);

  const splices = toSplices(draft).filter((splice) => !isUnchanged(map.body, splice));
  const isTerrainChanged = !!draft.terrain && draft.terrain !== getMapTerrain(map);

  if (!splices.length && !isTerrainChanged) {
    return { map, splices };
  }

  const spliced = splices.length ? spliceMapMany(map, splices) : map;
  const terrain = isTerrainChanged ? draft.terrain : map.terrain;

  return { map: terrain ? withTerrain(spliced, terrain) : spliced, splices };
};
