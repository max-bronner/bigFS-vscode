import type { DictValue } from '../../formats/map/mapFile';
import type { DictEntryView, HeightsView, ObjectView } from './protocol';
import { l10n } from '../../core/l10n';

export const roundTo = (value: number): number => Math.round(value * 100) / 100;

export const isWaypoint = (object: ObjectView): boolean =>
  object.template.toLowerCase() === '*waypoints/waypoint';

export const getObjectName = (object: ObjectView): string => {
  const entry = object.properties.find(
    (candidate) =>
      candidate.key === 'waypointName' || candidate.key === 'objectName',
  );

  return entry && entry.value.value ? String(entry.value.value) : '';
};

export const isStart = (object: ObjectView): boolean =>
  isWaypoint(object) && /^Player_\d+_Start$/i.test(getObjectName(object));

export const getWaypointId = (object: ObjectView): number | undefined => {
  const entry = object.properties.find(
    (candidate) => candidate.key === 'waypointID',
  );

  return entry && typeof entry.value.value === 'number'
    ? entry.value.value
    : undefined;
};

export const waypointsById = (
  objects: readonly ObjectView[],
): Map<number, ObjectView> => {
  const found = new Map<number, ObjectView>();

  for (const object of objects) {
    const id = isWaypoint(object) ? getWaypointId(object) : undefined;

    if (id !== undefined && !found.has(id)) {
      found.set(id, object);
    }
  }
  return found;
};

export const formatWaypointLabel = (object: ObjectView): string =>
  getObjectName(object) || `#${getWaypointId(object)}`;

export const isObjectLayerShown = (
  object: ObjectView,
  layers: { objects: boolean; waypoints: boolean; starts: boolean },
): boolean => (isStart(object) ? layers.starts : isWaypoint(object) ? layers.waypoints : layers.objects);

export const getOwner = (object: ObjectView): string => {
  const entry = object.properties.find(
    (candidate) => candidate.key === 'originalOwner',
  );

  return entry ? String(entry.value.value) : '';
};

export interface OwnerParts {
  player: string;
  team: string;
}

export const splitOwner = (owner: string): OwnerParts => {
  const slash = owner.indexOf('/');

  return slash < 0 ? { player: '', team: owner } : { player: owner.slice(0, slash), team: owner.slice(slash + 1) };
};

export const joinOwner = ({ player, team }: OwnerParts): string => `${player}/${team}`;

const readEntry = (dict: readonly DictEntryView[], key: string) =>
  dict.find((entry) => entry.key.toLowerCase() === key.toLowerCase())?.value.value;

export const getOwnerColour = (
  object: ObjectView,
  sides: readonly (readonly DictEntryView[])[],
  teams: readonly (readonly DictEntryView[])[],
): [number, number, number] | undefined => {
  const owner = splitOwner(getOwner(object));
  const teamName = owner.team.toLowerCase();
  const team = teamName ? teams.find((each) => String(readEntry(each, 'teamName') ?? '').toLowerCase() === teamName) : undefined;
  const player = String(team ? (readEntry(team, 'teamOwner') ?? '') : owner.player || owner.team).toLowerCase();

  if (!player) {
    return undefined;
  }

  const side = sides.find((each) => String(readEntry(each, 'playerName') ?? '').toLowerCase() === player);
  const colour = side && readEntry(side, 'playerColor');

  return typeof colour === 'number' && Number.isFinite(colour)
    ? [((colour >>> 16) & 255) / 255, ((colour >>> 8) & 255) / 255, (colour & 255) / 255]
    : undefined;
};

export const readNumber = (text: string): number => Number(text.includes('.') ? text : text.replace(',', '.'));

export const describeValueType = (type: DictValue['type']): string =>
  type === 'int' ? l10n.t('a whole number') : type === 'real' ? l10n.t('a number') : type === 'bool' ? l10n.t('true or false') : 'text';

export const parseValue = (
  type: DictValue['type'],
  text: string,
): DictValue | undefined => {
  if (type === 'bool') {
    if (['true', '1', 'yes'].includes(text.toLowerCase())) {
      return { type, value: true };
    }
    if (['false', '0', 'no'].includes(text.toLowerCase())) {
      return { type, value: false };
    }
    return undefined;
  }
  if (type === 'int' || type === 'real') {
    const number = readNumber(text);

    if (
      text.trim() === '' ||
      !Number.isFinite(number) ||
      (type === 'int' && !Number.isInteger(number))
    ) {
      return undefined;
    }
    return { type, value: number };
  }
  return { type, value: text };
};

export interface CanvasSize {
  width: number;
  height: number;
}

export const projectToCanvas = (
  heights: HeightsView,
  size: CanvasSize,
  x: number,
  y: number,
): [number, number] => {
  const scale = size.width / heights.width;
  const cellX = x / 10 + heights.border;
  const cellY = y / 10 + heights.border;

  return [cellX * scale, size.height - cellY * scale];
};

export const unprojectFromCanvas = (
  heights: HeightsView,
  size: CanvasSize,
  px: number,
  py: number,
): [number, number] => {
  const scale = size.width / heights.width;

  return [
    (px / scale - heights.border) * 10,
    ((size.height - py) / scale - heights.border) * 10,
  ];
};

export interface Relief {
  pixels: Uint8ClampedArray;
  low: number;
  high: number;
}

export const shadeRelief = (heights: HeightsView): Relief => {
  const { width, height, samples } = heights;
  const pixels = new Uint8ClampedArray(width * height * 4);
  let low = Infinity;
  let high = -Infinity;

  for (let at = 0; at < samples.length; at++) {
    const sample = samples[at];

    if (sample < low) {
      low = sample;
    }
    if (sample > high) {
      high = sample;
    }
  }
  const range = Math.max(1, high - low);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const here = samples[y * width + x];
      const west = samples[y * width + Math.max(0, x - 1)];
      const north = samples[Math.min(height - 1, y + 1) * width + x];
      const slope = (((here - west) + (here - north)) / range) * 6;
      const level = 70 + ((here - low) / range) * 150 + slope * 60;
      const value = Math.max(0, Math.min(255, level));
      const pixel = ((height - 1 - y) * width + x) * 4;

      pixels[pixel] = value * 0.85;
      pixels[pixel + 1] = value * 0.95;
      pixels[pixel + 2] = value * 0.75;
      pixels[pixel + 3] = 255;
    }
  }
  return { pixels, low, high };
};

export const turnAngle = (angle: number, step: number): number => {
  const turned = angle + step;

  if (turned >= -Math.PI && turned <= Math.PI) {
    return turned;
  }
  return ((((turned + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
};
