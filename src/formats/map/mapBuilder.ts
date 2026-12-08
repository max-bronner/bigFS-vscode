import { encodeWindows1252 } from '../../core/windows1252';
import { compressEar } from '../refpack/refpack';
import { createPayloadWriter, type PayloadWriter } from './createPayloadWriter';
import { MAX_MAP_CELLS, MAX_TEXTURE_TILES, WORLDBUILDER_BORDER, WORLDBUILDER_MAP_CELLS } from './mapCheck';
import { findChunk, writeDict, type DictValue, type MapFile } from './mapFile';
import { CELL_SIZE } from './mapGround';
import { DEFAULT_MP_POSITION, MP_POSITION_INFO_VERSION, MP_POSITION_LIST_VERSION } from './mapPositions';
import {
  CIVILIAN_FACTION,
  MP_POSITION_COUNT,
  MAX_SKIRMISH_PLAYERS,
  buildSideProperties,
  getDefaultTeamName,
  getPlayerName,
  getStartWaypointName,
  planSkirmishPlayers,
  type SideProperty,
  type SidesInput,
  type SkirmishFaction,
} from './mapSides';
import { STANDING_WATER_VERSION, writeRivers, writeStandingWater, writeStandingWaves, type MapRiver, type MapStandingWater, type MapStandingWave } from './mapWater';
import { l10n } from '../../core/l10n';
import { joinBytes } from '../../core/joinBytes';

export const DEFAULT_BORDER = 30;

export const DEFAULT_BASE_HEIGHT = 160;

const HEIGHT_STEP = 10 / 256;

export const MAX_BASE_HEIGHT = Math.floor(0xffff * HEIGHT_STEP);

export const MIN_PLAYABLE_CELLS = 40;

export const MAX_NAME_LENGTH = 64;

export interface BaseTexture {
  name: string;
  width: number;
}

export interface NewMapTemplate {
  lighting?: { version: number; payload: Uint8Array };
  environment?: { version: number; payload: Uint8Array };
  sides?: SidesInput;
}

export interface NewMapOptions {
  width: number;
  height: number;
  border: number;
  baseTexture: BaseTexture;
  baseHeight: number;
  players: number;
  weather: number;
  timeOfDay?: number;
  mapName: string;
  factions: readonly SkirmishFaction[];
  factionSides: ReadonlyMap<string, string>;
  template?: NewMapTemplate;
  heights?: ArrayLike<number>;
  starts?: readonly PlannedStart[];
  gollumSpawns?: readonly PlannedStart[];
  water?: { areas: readonly MapStandingWater[]; waves: readonly MapStandingWave[]; rivers?: readonly MapRiver[] };
  objects?: readonly PlannedObject[];
}

export interface PlannedObject {
  template: string;
  x: number;
  y: number;
  angle: number;
  owner: string;
  scale?: number;
  z?: number;
}

export interface SizeCheck {
  refusal?: string;
  warnings: string[];
}

export const checkMapSize = (width: number, height: number, border: number): SizeCheck => {
  const sides = [width, height, border];

  if (!sides.every((value) => Number.isInteger(value) && value >= 0)) {
    return { refusal: l10n.t('The size and border are whole numbers of cells'), warnings: [] };
  }
  if (width > MAX_MAP_CELLS || height > MAX_MAP_CELLS) {
    return { refusal: l10n.t('{0} by {1} cells is over the {2} a side bigFS builds, a limit that keeps generation within memory', width, height, MAX_MAP_CELLS), warnings: [] };
  }
  if (Math.min(width, height) - 2 * border < MIN_PLAYABLE_CELLS) {
    return { refusal: l10n.t('A border of {0} leaves fewer than {1} playable cells a side', border, MIN_PLAYABLE_CELLS), warnings: [] };
  }
  return {
    warnings: [
      ...(width > WORLDBUILDER_MAP_CELLS || height > WORLDBUILDER_MAP_CELLS
        ? [
            l10n.t(
              '{0} by {1} cells is over the {2} a side WorldBuilder makes: the game may load it slowly, run it slowly or have other trouble with it, and generating it takes longer',
              width,
              height,
              WORLDBUILDER_MAP_CELLS,
            ),
          ]
        : []),
      ...(border > WORLDBUILDER_BORDER ? [l10n.t('A border of {0} is over the {1} WorldBuilder makes: the game may have trouble with it', border, WORLDBUILDER_BORDER)] : []),
    ],
  };
};

export const getNewMapPath = (folderName: string, name: string): string =>
  `${folderName.toLowerCase() === 'maps' ? '' : 'maps/'}${name}/${name}.map`;

export const checkMapName = (name: string): string | undefined => {
  const trimmed = name.trim();

  if (!trimmed) {
    return l10n.t('A map needs a name');
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    return l10n.t('A map\'s name holds up to {0} characters', MAX_NAME_LENGTH);
  }
  if (!/^[\x20-\x7e]+$/.test(trimmed) || /[<>:"/\\|?*]/.test(trimmed) || /[. ]$/.test(trimmed)) {
    return l10n.t('A map\'s name is plain ASCII without < > : " / \\ | ? * and does not end in a dot');
  }
  return undefined;
};

interface RigLight {
  color: [number, number, number];
  direction: [number, number, number];
}

interface LightingRig {
  ambient: [number, number, number];
  infantryAmbient: [number, number, number];
  sun: RigLight;
  accents: [RigLight, RigLight];
}

const DEFAULT_RIGS: LightingRig[] = [
  {
    ambient: [18, 17, 16],
    infantryAmbient: [82, 82, 78],
    sun: { color: [159, 154, 133], direction: [-0.6291, 0.3487, -0.6947] },
    accents: [
      { color: [88, 85, 88], direction: [0.807, 0.5864, -0.0698] },
      { color: [95, 106, 114], direction: [0.3288, -0.9033, -0.2756] },
    ],
  },
  {
    ambient: [20, 18, 20],
    infantryAmbient: [78, 88, 78],
    sun: { color: [159, 127, 115], direction: [0.4059, 0.6496, -0.6428] },
    accents: [
      { color: [44, 78, 99], direction: [-0.7698, -0.539, -0.342] },
      { color: [57, 85, 74], direction: [0.4995, -0.5953, -0.6293] },
    ],
  },
  {
    ambient: [23, 18, 11],
    infantryAmbient: [74, 78, 74],
    sun: { color: [213, 141, 95], direction: [0.673, 0.545, -0.5] },
    accents: [
      { color: [41, 64, 99], direction: [-0.9395, 0.0164, -0.342] },
      { color: [62, 64, 85], direction: [0.3037, -0.7154, -0.6293] },
    ],
  },
  {
    ambient: [0, 0, 0],
    infantryAmbient: [78, 79, 102],
    sun: { color: [120, 120, 159], direction: [-0.321, 0.321, -0.891] },
    accents: [
      { color: [32, 32, 48], direction: [0.9781, 0.2079, 0] },
      { color: [32, 32, 48], direction: [-0.0523, -0.9986, 0] },
    ],
  },
];

const DEFAULT_TIME_OF_DAY = 2;

const buildDefaultLighting = (timeOfDay = DEFAULT_TIME_OF_DAY): Uint8Array => {
  const writer = createPayloadWriter();
  const channel = (value: number) => value / 255;

  writer.u32(timeOfDay);
  for (const { ambient, infantryAmbient, sun, accents } of DEFAULT_RIGS) {
    const light = (lightAmbient: readonly number[], { color, direction }: RigLight) =>
      [...lightAmbient.map(channel), ...color.map(channel), ...direction].forEach((value) => writer.f32(value));
    const none = [0, 0, 0];

    light(ambient, sun);
    light(ambient, sun);
    accents.forEach((accent) => light(none, accent));
    accents.forEach((accent) => light(none, accent));
    light(infantryAmbient, sun);
    accents.forEach((accent) => light(none, accent));
  }
  writer.f32(2);
  writer.u32(0);
  for (let index = 0; index < 9; index++) {
    writer.f32(0.5);
  }
  writer.u32(0x7fa0a0a0);
  [1, 1, 1].forEach((value) => writer.f32(value));
  return writer.finish();
};

const buildDefaultEnvironment = (): Uint8Array => {
  const writer = createPayloadWriter();

  writer.f32(3);
  writer.f32(1);
  writer.u8(0);
  writer.string('TSNoiseUrb.tga');
  writer.string('TSCloudMed.tga');
  return writer.finish();
};

const createNameTable = () => {
  const indexes = new Map<string, number>();

  return {
    intern(name: string): number {
      let index = indexes.get(name);

      if (index === undefined) {
        if (!/^[\x20-\x7e]{1,255}$/.test(name)) {
          throw new Error(l10n.t('{0} is not a name a map can hold', name));
        }
        index = indexes.size + 1;
        indexes.set(name, index);
      }
      return index;
    },
    write(): Uint8Array {
      const writer = createPayloadWriter();

      writer.bytes(encodeWindows1252('CkMp'));
      writer.u32(indexes.size);
      for (const [name, index] of [...indexes].reverse()) {
        writer.u8(name.length);
        writer.bytes(encodeWindows1252(name));
        writer.u32(index);
      }
      return writer.finish();
    },
  };
};

type NameTable = ReturnType<typeof createNameTable>;

const writeChunk = (names: NameTable, name: string, version: number, build: Uint8Array | (() => Uint8Array)): Uint8Array => {
  const writer = createPayloadWriter();
  const index = names.intern(name);
  const payload = typeof build === 'function' ? build() : build;

  writer.u32(index);
  writer.u16(version);
  writer.u32(payload.length);
  writer.bytes(payload);
  return writer.finish();
};

const writeProperties = (names: NameTable, properties: readonly SideProperty[]): Uint8Array =>
  writeDict(properties.map(({ key, value }) => ({ key, keyIndex: names.intern(key), value })));

const getStampedTile = (width: number, x: number, y: number): number => {
  const halfColumn = x % (width * 2);
  const halfRow = y % (width * 2);

  return ((((halfRow >> 1) * width + (halfColumn >> 1)) << 2) | (halfColumn & 1) | ((halfRow & 1) << 1)) >>> 0;
};

const writeHeightMap = ({ width, height, border, baseHeight, heights }: NewMapOptions): Uint8Array => {
  const count = width * height;
  const payload = new Uint8Array(20 + 8 + count * 2);
  const view = new DataView(payload.buffer);
  const sample = Math.round(baseHeight / HEIGHT_STEP);

  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  view.setUint32(8, border, true);
  view.setUint32(12, 1, true);
  view.setInt32(16, width - 2 * border, true);
  view.setInt32(20, height - 2 * border, true);
  view.setUint32(24, count, true);
  for (let index = 0; index < count; index++) {
    view.setUint16(28 + index * 2, heights ? heights[index] : sample, true);
  }
  return payload;
};

const writeBlendTiles = ({ width, height, baseTexture }: NewMapOptions): Uint8Array => {
  const cells = width * height;
  const planeBytes = Math.ceil(width / 8) * height;
  const writer = createPayloadWriter();
  const tiles = new Uint8Array(cells * 2);
  const tileView = new DataView(tiles.buffer);
  const tileCount = baseTexture.width * baseTexture.width;

  writer.u32(cells);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      tileView.setUint16((y * width + x) * 2, getStampedTile(baseTexture.width, x, y), true);
    }
  }
  writer.bytes(tiles);
  writer.bytes(new Uint8Array(cells * 4 * 3 + planeBytes * 5 + cells));
  writer.bytes(new Uint8Array(planeBytes).fill(0xff));
  writer.u32(tileCount);
  writer.u32(1);
  writer.u32(1);
  writer.u32(1);
  writer.u32(0);
  writer.u32(tileCount);
  writer.u32(baseTexture.width);
  writer.u32(0);
  writer.string(baseTexture.name);
  writer.u32(0);
  writer.u32(0);
  return writer.finish();
};

const buildWorldInfo = ({ weather, mapName }: NewMapOptions): SideProperty[] => {
  const real = (value: number): DictValue => ({ type: 'real', value });

  return [
    { key: 'cameraMaxHeight', value: real(300) },
    { key: 'cameraPitchAngle', value: real(37.5) },
    { key: 'cameraYawAngle', value: real(0) },
    { key: 'cameraScrollSpeedScalar', value: real(1) },
    { key: 'isLivingWorldScriptHolder', value: { type: 'bool', value: false } },
    { key: 'weather', value: { type: 'int', value: weather } },
    { key: 'compression', value: { type: 'int', value: 1 } },
    { key: 'mapName', value: { type: 'string', value: mapName } },
    { key: 'mapDescription', value: { type: 'string', value: '' } },
    { key: 'cameraGroundMinHeight', value: real(0) },
    { key: 'cameraGroundMaxHeight', value: real(2560) },
    { key: 'isScenarioMultiplayer', value: { type: 'bool', value: false } },
  ];
};

const buildTeamProperties = (name: string, owner: string, isSingleton: boolean): SideProperty[] => [
  { key: 'teamName', value: { type: 'string', value: name } },
  { key: 'teamOwner', value: { type: 'string', value: owner } },
  { key: 'teamIsSingleton', value: { type: 'bool', value: isSingleton } },
];

const readText = (properties: readonly SideProperty[], key: string): string | undefined => {
  const value = properties.find((property) => property.key === key)?.value;

  return value?.type === 'string' || value?.type === 'wide' ? value.value : undefined;
};

interface NewMapSides {
  sides: SideProperty[][];
  teams: SideProperty[][];
}

const listNewMapSides = ({ players, factions, template }: NewMapOptions): NewMapSides => {
  const sides: SideProperty[][] = template?.sides ? template.sides.sides.map((side) => [...side]) : [];
  const teams: SideProperty[][] = template?.sides ? template.sides.teams.map((team) => [...team]) : [];

  if (players >= 2) {
    const plan = planSkirmishPlayers({ sides, teams }, players, factions);

    if ('refusal' in plan) {
      throw new Error(plan.refusal);
    }
    for (const edit of plan.edit.edits) {
      if (edit.kind === 'sideAdd') {
        sides.push(edit.properties);
      } else if (edit.kind === 'teamAdd') {
        teams.push(buildTeamProperties(edit.name, edit.owner, edit.singleton));
      }
    }
  } else if (!sides.length) {
    sides.push(buildSideProperties({ name: '', faction: '' }), buildSideProperties({ name: 'PlyrCivilian', faction: CIVILIAN_FACTION }));
  }

  const teamNames = new Set(teams.map((team) => readText(team, 'teamName')?.toLowerCase()));

  for (const side of sides) {
    const owner = getPlayerName(side) ?? '';
    const name = getDefaultTeamName(owner);

    if (!teamNames.has(name.toLowerCase())) {
      teams.push(buildTeamProperties(name, owner, true));
      teamNames.add(name.toLowerCase());
    }
  }
  return { sides, teams };
};

const getFactionSide = (faction: string, factionSides: ReadonlyMap<string, string>): string => {
  if (!faction) {
    return 'UNKNOWN';
  }
  return factionSides.get(faction.toLowerCase()) ?? { factioncivilian: 'Civilian', factionneutral: 'Neutral' }[faction.toLowerCase()] ?? 'UNKNOWN';
};

export interface PlannedStart {
  name: string;
  x: number;
  y: number;
}

export const planStarts = (width: number, height: number, border: number, players: number): PlannedStart[] => {
  const sizeX = (width - 2 * border) * CELL_SIZE;
  const sizeY = (height - 2 * border) * CELL_SIZE;
  const centreX = sizeX / 2;
  const centreY = sizeY / 2;
  const margin = 450;
  const radius = Math.min(centreX, centreY) * 0.7;
  const clamp = (value: number, size: number) => {
    const low = Math.min(margin, size / 4);

    return Math.round(Math.min(Math.max(value, low), size - low));
  };

  return Array.from({ length: players }, (_, at) => {
    const angle = players === 1 ? 0 : (-3 * Math.PI) / 4 + (2 * Math.PI * at) / players;
    const distance = players === 1 ? 0 : radius;

    return {
      name: getStartWaypointName(at + 1),
      x: clamp(centreX + Math.cos(angle) * distance, sizeX),
      y: clamp(centreY + Math.sin(angle) * distance, sizeY),
    };
  });
};

export const GOLLUM_LIBRARY = 'Libraries\\Lib_GollumSpawn\\Lib_GollumSpawn.map';

export const MAX_GOLLUM_SPAWNS = 8;

export const getGollumSpawnName = (n: number): string => `SpawnPoint_SkirmishGollum_${n}`;

export const isGollumSpawnName = (name: string): boolean => /^SpawnPoint_SkirmishGollum_\d+$/i.test(name);

export const planGollumSpawns = (
  width: number,
  height: number,
  border: number,
  starts: readonly PlannedStart[],
  isUsable: (x: number, y: number) => boolean = () => true,
): PlannedStart[] => {
  const sizeX = (width - 2 * border) * CELL_SIZE;
  const sizeY = (height - 2 * border) * CELL_SIZE;
  const count = Math.min(MAX_GOLLUM_SPAWNS, Math.max(2, Math.round(Math.sqrt(sizeX * sizeY) / 600)));
  const diagonal = Math.hypot(sizeX, sizeY);
  const margin = Math.min(400, Math.min(sizeX, sizeY) / 6);
  const step = Math.max(CELL_SIZE, Math.min(sizeX, sizeY) / 24);
  const fromStarts = (x: number, y: number) => Math.min(Infinity, ...starts.map((start) => Math.hypot(start.x - x, start.y - y)));
  const candidates: [number, number][] = [];

  for (let y = margin; y <= sizeY - margin; y += step) {
    for (let x = margin; x <= sizeX - margin; x += step) {
      if (isUsable(x, y) && fromStarts(x, y) >= diagonal / 12) {
        candidates.push([Math.round(x), Math.round(y)]);
      }
    }
  }

  const placed: [number, number][] = [];

  while (placed.length < count && candidates.length) {
    let best = -1;
    let bestScore = -Infinity;

    candidates.forEach(([x, y], at) => {
      const score = Math.min(fromStarts(x, y) / 2, ...placed.map(([px, py]) => Math.hypot(px - x, py - y)));

      if (score > bestScore) {
        bestScore = score;
        best = at;
      }
    });
    placed.push(...candidates.splice(best, 1));
  }
  return placed.map(([x, y], at) => ({ name: getGollumSpawnName(at + 1), x, y }));
};

const writeWaypoint = (names: NameTable, { name, x, y }: PlannedStart, id: number): Uint8Array => {
  const writer = createPayloadWriter();
  const bool = (value: boolean): DictValue => ({ type: 'bool', value });
  const int = (value: number): DictValue => ({ type: 'int', value });
  const text = (value: string): DictValue => ({ type: 'string', value });

  [x, y, 0, 0].forEach((value) => writer.f32(value));
  writer.u32(0);
  writer.string('*Waypoints/Waypoint');
  writer.bytes(
    writeProperties(names, [
      { key: 'objectInitialHealth', value: int(100) },
      { key: 'objectEnabled', value: bool(true) },
      { key: 'objectIndestructible', value: bool(false) },
      { key: 'objectUnsellable', value: bool(false) },
      { key: 'objectPowered', value: bool(true) },
      { key: 'objectRecruitableAI', value: bool(true) },
      { key: 'objectTargetable', value: bool(false) },
      { key: 'objectBasePriority', value: int(40) },
      { key: 'objectBasePhase', value: int(1) },
      { key: 'originalOwner', value: text('/team') },
      { key: 'uniqueID', value: text(name) },
      { key: 'objectLayer', value: text('') },
      { key: 'waypointID', value: int(id) },
      { key: 'waypointName', value: text(name) },
      { key: 'waypointTypeOption', value: text('') },
    ]),
  );
  return writer.finish();
};

const writePlacedObject = (names: NameTable, object: PlannedObject, uniqueNumber: number): Uint8Array => {
  const writer = createPayloadWriter();
  const bool = (value: boolean): DictValue => ({ type: 'bool', value });
  const int = (value: number): DictValue => ({ type: 'int', value });
  const text = (value: string): DictValue => ({ type: 'string', value });

  [object.x, object.y, object.z ?? 0, object.angle].forEach((value) => writer.f32(value));
  writer.u32(0);
  writer.string(object.template);
  writer.bytes(
    writeProperties(names, [
      { key: 'objectInitialHealth', value: int(100) },
      { key: 'objectEnabled', value: bool(true) },
      { key: 'objectIndestructible', value: bool(false) },
      { key: 'objectUnsellable', value: bool(false) },
      { key: 'objectPowered', value: bool(true) },
      { key: 'objectRecruitableAI', value: bool(true) },
      { key: 'objectTargetable', value: bool(false) },
      { key: 'originalOwner', value: text(object.owner) },
      { key: 'uniqueID', value: text(`${object.template} ${uniqueNumber}`) },
      { key: 'objectLayer', value: text('') },
      ...(object.scale !== undefined && object.scale !== 1 ? [{ key: 'objectPrototypeScale', value: { type: 'real', value: object.scale } as DictValue }] : []),
    ]),
  );
  return writer.finish();
};

const checkOptions = (options: NewMapOptions): void => {
  const { refusal } = checkMapSize(options.width, options.height, options.border);

  if (refusal) {
    throw new Error(refusal);
  }
  if (!Number.isInteger(options.players) || options.players < 0 || options.players > MAX_SKIRMISH_PLAYERS) {
    throw new Error(l10n.t('A new map has 0 to {0} players', MAX_SKIRMISH_PLAYERS));
  }
  if (!(options.baseHeight >= 0 && options.baseHeight <= MAX_BASE_HEIGHT)) {
    throw new Error(l10n.t('The ground stands at 0 to {0}', MAX_BASE_HEIGHT));
  }
  if (options.heights && (options.heights.length !== options.width * options.height || !Array.prototype.every.call(options.heights, (value: number) => Number.isInteger(value) && value >= 0 && value <= 0xffff))) {
    throw new Error(l10n.t('The height map needs {0} samples of 0 to 65535', options.width * options.height));
  }
  if (options.starts && options.starts.length !== options.players) {
    throw new Error(l10n.t('{0} starts for {1} players', options.starts.length, options.players));
  }
  for (const object of options.objects ?? []) {
    if (!object.template || ![object.x, object.y, object.angle, object.scale ?? 1].every(Number.isFinite) || !object.owner) {
      throw new Error(l10n.t('The object {0} needs a place, a facing and an owner', object.template || '(unnamed)'));
    }
  }
  if (![0, 1].includes(options.weather)) {
    throw new Error(l10n.t('The weather is normal (0) or snowy (1)'));
  }
  if (options.timeOfDay !== undefined && ![1, 2, 3, 4].includes(options.timeOfDay)) {
    throw new Error(l10n.t('The time of day is morning (1), afternoon (2), evening (3) or night (4)'));
  }

  const { width, name } = options.baseTexture;

  if (!Number.isInteger(width) || width < 1 || width * width > MAX_TEXTURE_TILES || !name) {
    throw new Error(l10n.t('The base texture needs a terrain type and a width of 1 or more tiles'));
  }
};

export const buildNewMapBody = (options: NewMapOptions): Uint8Array => {
  checkOptions(options);

  const names = createNameTable();
  const chunk = (name: string, version: number, build: Uint8Array | (() => Uint8Array)) => writeChunk(names, name, version, build);
  const { sides, teams } = listNewMapSides(options);
  const starts = options.starts ?? planStarts(options.width, options.height, options.border, options.players);
  const isSkirmish = options.players >= 2;
  const waypoints = [
    ...starts,
    ...(isSkirmish ? (options.gollumSpawns ?? planGollumSpawns(options.width, options.height, options.border, starts)) : []),
  ];
  const emptyList = Uint8Array.of(0, 0, 0, 0);
  const gollumLibrary = (() => {
    const writer = createPayloadWriter();

    writer.u32(1);
    writer.string(GOLLUM_LIBRARY);
    return writer.finish();
  })();
  const listLibraries = (side: SideProperty[]) =>
    isSkirmish && getPlayerName(side)?.toLowerCase() === 'plyrcreeps' ? gollumLibrary : emptyList;
  const lighting = options.template?.lighting;
  const environment = options.template?.environment;
  const parts: Uint8Array[] = [];
  const list = (count: number, write: (writer: PayloadWriter) => void) => {
    const writer = createPayloadWriter();

    writer.u32(count);
    write(writer);
    return writer.finish();
  };

  parts.push(chunk('HeightMapData', 5, writeHeightMap(options)));
  parts.push(chunk('BlendTileData', 18, writeBlendTiles(options)));
  parts.push(chunk('WorldInfo', 1, () => writeProperties(names, buildWorldInfo(options))));
  parts.push(
    chunk(
      'MPPositionList',
      MP_POSITION_LIST_VERSION,
      () => joinBytes(Array.from({ length: MP_POSITION_COUNT }, () => chunk('MPPositionInfo', MP_POSITION_INFO_VERSION, DEFAULT_MP_POSITION))),
    ),
  );
  parts.push(
    chunk(
      'SidesList',
      6,
      () => joinBytes([
        Uint8Array.of(1),
        list(sides.length, (writer) =>
          sides.forEach((side) => {
            writer.bytes(writeProperties(names, side));
            writer.u32(0);
          }),
        ),
      ]),
    ),
  );
  parts.push(chunk('LibraryMapLists', 1, () => joinBytes(sides.map((side) => chunk('LibraryMaps', 1, listLibraries(side))))));
  parts.push(chunk('Teams', 1, () => list(teams.length, (writer) => teams.forEach((team) => writer.bytes(writeProperties(names, team))))));
  parts.push(chunk('PlayerScriptsList', 1, () => joinBytes(sides.map(() => chunk('ScriptList', 1, new Uint8Array(0))))));
  parts.push(
    chunk(
      'BuildLists',
      1,
      () => list(sides.length, (writer) =>
        sides.forEach((side) => {
          writer.u32(3 | (names.intern(getFactionSide(readText(side, 'playerFaction') ?? '', options.factionSides)) << 8));
          writer.u32(0);
        }),
      ),
    ),
  );
  parts.push(
    chunk('ObjectsList', 3, () =>
      joinBytes([
        ...waypoints.map((waypoint, at) => chunk('Object', 3, () => writeWaypoint(names, waypoint, at + 1))),
        ...(options.objects ?? []).map((object, at) => chunk('Object', 3, () => writePlacedObject(names, object, at + 1))),
      ]),
    ),
  );
  parts.push(chunk('TriggerAreas', 1, emptyList));
  parts.push(chunk('StandingWaterAreas', STANDING_WATER_VERSION, writeStandingWater(options.water?.areas ?? [])));
  parts.push(chunk('RiverAreas', 2, writeRivers(options.water?.rivers ?? [])));
  parts.push(chunk('StandingWaveAreas', 2, writeStandingWaves(options.water?.waves ?? [], 2)));
  parts.push(chunk('GlobalLighting', lighting?.version ?? 8, lighting?.payload ?? buildDefaultLighting(options.timeOfDay)));
  parts.push(chunk('PostEffectsChunk', 1, Uint8Array.of(0)));
  parts.push(chunk('EnvironmentData', environment?.version ?? 3, environment?.payload ?? buildDefaultEnvironment()));
  parts.push(chunk('NamedCameras', 2, emptyList));
  parts.push(chunk('CameraAnimationList', 3, emptyList));
  parts.push(chunk('WaypointsList', 1, emptyList));

  return joinBytes([names.write(), ...parts]);
};

export const buildNewMap = (options: NewMapOptions): Uint8Array => compressEar(buildNewMapBody(options));

const TEMPLATE_LIGHTING_VERSIONS = [7, 8];

const TEMPLATE_ENVIRONMENT_VERSIONS = [2, 3];

export const readNewMapTemplate = (map: MapFile): NewMapTemplate => {
  const take = (name: string, versions: readonly number[], isRead: boolean) => {
    const chunk = findChunk(map.chunks, name);

    return chunk && isRead && versions.includes(chunk.version)
      ? { version: chunk.version, payload: map.body.slice(chunk.start, chunk.end) }
      : undefined;
  };
  const isSidesRead = !map.problems.some((problem) => /^(SidesList|Teams)/.test(problem)) && map.sides.length > 0;
  const toProperties = (entries: readonly { key: string; value: DictValue }[]) => entries.map(({ key, value }) => ({ key, value }));

  return {
    lighting: take('GlobalLighting', TEMPLATE_LIGHTING_VERSIONS, !!map.lighting),
    environment: take('EnvironmentData', TEMPLATE_ENVIRONMENT_VERSIONS, !!map.environment),
    sides: isSidesRead
      ? {
          sides: map.sides.map((side) => toProperties(side.entries)),
          teams: map.teams
            .filter((team) => team.entries.some((entry) => entry.key === 'teamIsSingleton' && entry.value.type === 'bool' && entry.value.value))
            .map((team) => toProperties(team.entries)),
        }
      : undefined,
  };
};
