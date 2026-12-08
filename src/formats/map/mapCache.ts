import { l10n } from '../../core/l10n';
import { encodeWindows1252, fromCodeUnits } from '../../core/windows1252';
import type { MapFile, MapObject } from './mapFile';
import { CELL_SIZE } from './mapGround';
import { MAX_SKIRMISH_PLAYERS, getStartWaypointName } from './mapSides';
import type { MapStrings } from './mapStrings';

export const MAX_MAP_CACHE_BYTES = 16 * 1024 * 1024;

const WAYPOINT_TEMPLATE = '*waypoints/waypoint';

const INITIAL_CAMERA_WAYPOINT = 'InitialCameraPosition';

const FILE_TIME_EPOCH_MS = 11_644_473_600_000;

export interface MapCacheEntry {
  path: string;
  fileSize: number;
  fileCrc: number;
  timestampLo: number;
  timestampHi: number;
  isOfficial: boolean;
  isMultiplayer: boolean;
  isScenarioMultiplayer: boolean;
  numPlayers: number;
  extentMax: [number, number];
  displayName: string;
  description: string;
  initialCamera?: [number, number];
  starts: [number, number][];
}

export interface MapCacheEntryInput {
  path: string;
  time: number;
  strings?: MapStrings;
  isOfficial?: boolean;
}

export const getMapCachePath = (name: string): string => `maps\\${name}\\${name}.map`;

export const computeMapFileCrc = (bytes: Uint8Array): number => {
  let crc = 0;

  for (const byte of bytes) {
    crc = ((crc << 1) + byte + (crc >>> 31)) >>> 0;
  }
  return crc;
};

export const escapeMapCacheBytes = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => {
    const char = String.fromCharCode(byte);

    return /[A-Za-z0-9]/.test(char) ? char : `_${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }).join('');

export const unescapeMapCacheText = (text: string): Uint8Array => {
  const bytes: number[] = [];

  for (let at = 0; at < text.length; at++) {
    const hex = text[at] === '_' ? text.slice(at + 1, at + 3) : '';

    if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16));
      at += 2;
    } else {
      bytes.push(text.charCodeAt(at) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
};

export const escapeWideText = (text: string): string => {
  const bytes = new Uint8Array(text.length * 2);

  for (let at = 0; at < text.length; at++) {
    bytes[at * 2] = text.charCodeAt(at) & 0xff;
    bytes[at * 2 + 1] = text.charCodeAt(at) >> 8;
  }
  return escapeMapCacheBytes(bytes);
};

export const getMapCacheNames = (mapName: string, stem: string, strings: MapStrings = { name: undefined, description: undefined }): { displayName: string; description: string } => {
  const label = `Map:${stem.replace(/ /g, '')}`;

  if (!mapName) {
    return { displayName: `$${label}`, description: `${label}/Desc` };
  }
  if (/^map:/i.test(mapName)) {
    return { displayName: strings.name || stem, description: strings.description ?? '' };
  }
  return { displayName: mapName, description: `${label}/Desc` };
};

const toFileTime = (time: number): { timestampLo: number; timestampHi: number } => {
  const ticks = BigInt(Math.max(0, Math.round(time + FILE_TIME_EPOCH_MS))) * 10_000n;

  return { timestampLo: Number(BigInt.asIntN(32, ticks)), timestampHi: Number(BigInt.asIntN(32, ticks >> 32n)) };
};

const readWaypointName = (object: MapObject): string | undefined => {
  if (object.template.toLowerCase() !== WAYPOINT_TEMPLATE) {
    return undefined;
  }
  const value = object.properties.entries.find((entry) => entry.key === 'waypointName')?.value;

  return value?.type === 'string' ? value.value : undefined;
};

export const computeMapCacheEntry = (bytes: Uint8Array, map: MapFile, { path, time, strings, isOfficial = true }: MapCacheEntryInput): MapCacheEntry => {
  if (!map.heights) {
    throw new Error(l10n.t('The map has no height map, so its map cache entry cannot be computed'));
  }
  const waypoints = new Map<string, MapObject>();

  for (const object of map.objects) {
    const name = readWaypointName(object);

    if (name !== undefined && !waypoints.has(name.toLowerCase())) {
      waypoints.set(name.toLowerCase(), object);
    }
  }
  const starts: [number, number][] = [];

  for (let player = 1; player <= MAX_SKIRMISH_PLAYERS; player++) {
    const start = waypoints.get(getStartWaypointName(player).toLowerCase());

    if (!start) {
      break;
    }
    starts.push([start.x, start.y]);
  }
  const world = new Map((map.worldInfo?.entries ?? []).map((entry) => [entry.key, entry.value]));
  const mapName = world.get('mapName');
  const scenario = world.get('isScenarioMultiplayer');
  const camera = waypoints.get(INITIAL_CAMERA_WAYPOINT.toLowerCase());
  const { width, height, border } = map.heights;
  const stem = (path.split(/[\\/]/).pop() ?? '').replace(/\.map$/i, '');

  return {
    path,
    fileSize: bytes.length,
    fileCrc: computeMapFileCrc(bytes),
    ...toFileTime(time),
    isOfficial,
    isMultiplayer: starts.length >= 2,
    isScenarioMultiplayer: scenario?.type === 'bool' && scenario.value,
    numPlayers: Math.max(1, starts.length),
    extentMax: [(width - 2 * border) * CELL_SIZE, (height - 2 * border) * CELL_SIZE],
    ...getMapCacheNames(mapName?.type === 'string' ? mapName.value.trim() : '', stem, strings),
    initialCamera: camera && [camera.x, camera.y],
    starts,
  };
};

const formatPoint = ([x, y]: [number, number]): string => `X:${x.toFixed(2)} Y:${y.toFixed(2)} Z:0.00`;

const formatFlag = (value: boolean): string => (value ? 'yes' : 'no');

export const formatMapCacheEntry = (entry: MapCacheEntry, eol = '\r\n'): string =>
  [
    `MapCache ${escapeMapCacheBytes(encodeWindows1252(entry.path.toLowerCase(), 0x3f))}`,
    `  fileSize = ${entry.fileSize}`,
    `  fileCRC = ${entry.fileCrc}`,
    `  timestampLo = ${entry.timestampLo}`,
    `  timestampHi = ${entry.timestampHi}`,
    `  isOfficial = ${formatFlag(entry.isOfficial)}`,
    `  isMultiplayer = ${formatFlag(entry.isMultiplayer)}`,
    `  isScenarioMP = ${formatFlag(entry.isScenarioMultiplayer)}`,
    `  numPlayers = ${entry.numPlayers}`,
    `  extentMin = ${formatPoint([0, 0])}`,
    `  extentMax = ${formatPoint(entry.extentMax)}`,
    `  displayName = ${escapeWideText(entry.displayName)}`,
    ...(entry.description ? [`  description = ${escapeWideText(entry.description)}`] : []),
    ...(entry.initialCamera ? [`  InitialCameraPosition = ${formatPoint(entry.initialCamera)}`] : []),
    ...entry.starts.map((start, at) => `  Player_${at + 1}_Start = ${formatPoint(start)}`),
    'END',
    '',
    '',
  ].join(eol);

const HEADER_LINES = ['; FILE: Maps\\MapCache.ini', '; This INI file is auto-generated - do not modify', ''];

interface BlockSpan {
  path: string;
  start: number;
  end: number;
}

const listBlocks = (text: string): BlockSpan[] => {
  const blocks: BlockSpan[] = [];
  const starts = /^[ \t]*MapCache[ \t]+(\S+)[^\n]*(?:\n|$)/gim;

  for (let found = starts.exec(text); found; found = starts.exec(text)) {
    const end = /^[ \t]*END[ \t]*\r?(?:\n|$)/gim;

    end.lastIndex = starts.lastIndex;

    const closing = end.exec(text);

    if (!closing) {
      throw new Error(l10n.t('MapCache.ini has a record without END: {0}', found[1]));
    }
    blocks.push({ path: fromCodeUnits(unescapeMapCacheText(found[1])), start: found.index, end: closing.index + closing[0].length });
    starts.lastIndex = closing.index + closing[0].length;
  }
  return blocks;
};

const readCacheText = (bytes: Uint8Array): string => {
  if (bytes.length > MAX_MAP_CACHE_BYTES) {
    throw new Error(l10n.t('MapCache.ini is over {0} MB, more than bigFS reads', MAX_MAP_CACHE_BYTES / 1024 / 1024));
  }
  return fromCodeUnits(bytes);
};

export const listMapCachePaths = (bytes: Uint8Array): string[] => listBlocks(readCacheText(bytes)).map((block) => block.path);

export const writeMapCacheEntry = (cache: Uint8Array | undefined, entry: MapCacheEntry): Uint8Array => {
  const text = cache ? readCacheText(cache) : HEADER_LINES.join('\r\n') + '\r\n';
  const eol = /\r\n/.test(text) || !text ? '\r\n' : '\n';
  const record = formatMapCacheEntry(entry, eol);
  const path = entry.path.toLowerCase();
  const held = listBlocks(text).filter((block) => block.path.toLowerCase() === path);
  let result: string;

  if (held.length) {
    result = text;
    for (const block of held.slice(1).reverse()) {
      result = result.slice(0, block.start) + result.slice(block.end).replace(/^(?:\r?\n)+/, '');
    }
    const [first] = held;
    const after = result.slice(first.end);

    result = result.slice(0, first.start) + record + after.replace(/^\r?\n/, '');
  } else {
    result = text + (text && !text.endsWith('\n') ? eol : '') + record;
  }
  return Uint8Array.from(result, (char) => char.charCodeAt(0));
};
