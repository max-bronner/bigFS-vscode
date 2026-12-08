import { createByteReader, type ByteReader } from '../../core/byteReader';
import { decodeWindows1252 } from '../../core/windows1252';
import { l10n } from '../../core/l10n';
import { createPayloadWriter } from './createPayloadWriter';

export interface MapStandingWater {
  id: number;
  name: string;
  layerName: string;
  uvScrollSpeed: number;
  additiveBlend: boolean;
  bumpTexture: string;
  skyTexture: string;
  points: [number, number][];
  height: number;
  fxShader: string;
  depthColors: string;
}

export interface MapRiverLine {
  a: [number, number];
  b: [number, number];
}

export interface MapRiver {
  id: number;
  name: string;
  layerName: string;
  uvScrollSpeed: number;
  additiveBlend: boolean;
  riverTexture: string;
  noiseTexture: string;
  alphaEdgeTexture: string;
  sparkleTexture: string;
  color: [number, number, number];
  reserved: number;
  alpha: number;
  height: number;
  minimumWaterLod: string;
  lines: MapRiverLine[];
}

export const STANDING_WATER_VERSION = 2;

export const RIVER_VERSIONS: readonly number[] = [1, 2];

const AREA_MIN_BYTES = 29;

const RIVER_MIN_BYTES = 39;

const readString = (reader: ByteReader): string =>
  decodeWindows1252(reader.bytes(reader.u16()));

const readFlag = (reader: ByteReader): boolean => {
  const flag = reader.u8();

  if (flag > 1) {
    throw new Error(l10n.t('additive blend byte {0} at {1}', flag, reader.offset - 1));
  }
  return flag === 1;
};

const readCount = (reader: ByteReader, bytesEach: number, what: string): number => {
  const count = reader.u32();

  if (count * bytesEach > reader.remaining) {
    throw new Error(l10n.t('{0} {1} cannot fit in {2} bytes', count, what, reader.remaining));
  }
  return count;
};

const readAreas = <T>(
  body: Uint8Array,
  start: number,
  end: number,
  minBytes: number,
  readArea: (reader: ByteReader) => T,
): T[] => {
  const reader = createByteReader(body, true, {
    start,
    end,
    describeOverrun: (offset) => l10n.t('ends early at {0}', offset),
  });
  const count = readCount(reader, minBytes, 'areas');
  const areas = Array.from({ length: count }, () => readArea(reader));

  if (reader.remaining) {
    throw new Error(l10n.t('{0} bytes left at {1}', reader.remaining, reader.offset));
  }
  return areas;
};

export const readStandingWater = (
  body: Uint8Array,
  start: number,
  end: number,
  version: number,
): MapStandingWater[] => {
  if (version !== STANDING_WATER_VERSION) {
    throw new Error(l10n.t('version {0} is not one this reader knows', version));
  }
  return readAreas(body, start, end, AREA_MIN_BYTES, (reader) => {
    const id = reader.u32();
    const name = readString(reader);
    const layerName = readString(reader);
    const uvScrollSpeed = reader.f32();
    const additiveBlend = readFlag(reader);
    const bumpTexture = readString(reader);
    const skyTexture = readString(reader);
    const points = Array.from(
      { length: readCount(reader, 8, 'points') },
      (): [number, number] => [reader.f32(), reader.f32()],
    );
    const height = reader.u32();
    const fxShader = readString(reader);
    const depthColors = readString(reader);

    return {
      id,
      name,
      layerName,
      uvScrollSpeed,
      additiveBlend,
      bumpTexture,
      skyTexture,
      points,
      height,
      fxShader,
      depthColors,
    };
  });
};

export const readRivers = (
  body: Uint8Array,
  start: number,
  end: number,
  version: number,
): MapRiver[] => {
  if (!RIVER_VERSIONS.includes(version)) {
    throw new Error(l10n.t('version {0} is not one this reader knows', version));
  }
  return readAreas(body, start, end, RIVER_MIN_BYTES, (reader) => {
    const id = reader.u32();
    const name = readString(reader);
    const layerName = readString(reader);
    const uvScrollSpeed = reader.f32();
    const additiveBlend = readFlag(reader);
    const riverTexture = readString(reader);
    const noiseTexture = readString(reader);
    const alphaEdgeTexture = readString(reader);
    const sparkleTexture = readString(reader);
    const color: [number, number, number] = [reader.u8(), reader.u8(), reader.u8()];
    const reserved = reader.u8();
    const alpha = reader.f32();
    const height = reader.u32();
    const minimumWaterLod = readString(reader);
    const lines = Array.from(
      { length: readCount(reader, 16, 'cross-sections') },
      (): MapRiverLine => ({ a: [reader.f32(), reader.f32()], b: [reader.f32(), reader.f32()] }),
    );

    return {
      id,
      name,
      layerName,
      uvScrollSpeed,
      additiveBlend,
      riverTexture,
      noiseTexture,
      alphaEdgeTexture,
      sparkleTexture,
      color,
      reserved,
      alpha,
      height,
      minimumWaterLod,
      lines,
    };
  });
};

export interface MapWaveSettings {
  finalWidth: number;
  finalHeight: number;
  initialWidthFraction: number;
  initialHeightFraction: number;
  initialVelocity: number;
  timeToFade: number;
  timeToCompress: number;
  timeOffsetSecondWave: number;
  distanceFromShore: number;
}

export interface MapStandingWave {
  id: number;
  name: string;
  layerName: string;
  uvScrollSpeed: number;
  additiveBlend: boolean;
  points: [number, number][];
  reserved: number;
  settings: MapWaveSettings;
  waveTexture: string;
  pcaWave: number | undefined;
}

export const WAVE_VERSIONS: readonly number[] = [1, 2];

const WAVE_MIN_BYTES = 55;

export const readStandingWaves = (
  body: Uint8Array,
  start: number,
  end: number,
  version: number,
): MapStandingWave[] => {
  if (!WAVE_VERSIONS.includes(version)) {
    throw new Error(l10n.t('version {0} is not one this reader knows', version));
  }
  return readAreas(body, start, end, WAVE_MIN_BYTES, (reader) => {
    const id = reader.u32();
    const name = readString(reader);
    const layerName = readString(reader);
    const uvScrollSpeed = reader.f32();
    const additiveBlend = readFlag(reader);
    const points = Array.from(
      { length: readCount(reader, 8, 'points') },
      (): [number, number] => [reader.f32(), reader.f32()],
    );
    const reserved = reader.u32();

    const settings: MapWaveSettings = {
      finalWidth: reader.u32(),
      finalHeight: reader.u32(),
      initialWidthFraction: reader.u32(),
      initialHeightFraction: reader.u32(),
      initialVelocity: reader.u32(),
      timeToFade: reader.u32(),
      timeToCompress: reader.u32(),
      timeOffsetSecondWave: reader.u32(),
      distanceFromShore: reader.u32(),
    };
    const waveTexture = readString(reader);
    const pcaWave = version >= 2 ? reader.u32() : undefined;

    return { id, name, layerName, uvScrollSpeed, additiveBlend, points, reserved, settings, waveTexture, pcaWave };
  });
};

export const WAVE_SETTING_KEYS: readonly (keyof MapWaveSettings)[] = [
  'finalWidth',
  'finalHeight',
  'initialWidthFraction',
  'initialHeightFraction',
  'initialVelocity',
  'timeToFade',
  'timeToCompress',
  'timeOffsetSecondWave',
  'distanceFromShore',
];

export const writeStandingWater = (areas: readonly MapStandingWater[]): Uint8Array => {
  const writer = createPayloadWriter();

  writer.u32(areas.length);
  for (const area of areas) {
    writer.u32(area.id);
    writer.string(area.name);
    writer.string(area.layerName);
    writer.f32(area.uvScrollSpeed);
    writer.u8(area.additiveBlend ? 1 : 0);
    writer.string(area.bumpTexture);
    writer.string(area.skyTexture);
    writer.points(area.points);
    writer.u32(area.height);
    writer.string(area.fxShader);
    writer.string(area.depthColors);
  }
  return writer.finish();
};

export const writeRivers = (areas: readonly MapRiver[]): Uint8Array => {
  const writer = createPayloadWriter();

  writer.u32(areas.length);
  for (const area of areas) {
    writer.u32(area.id);
    writer.string(area.name);
    writer.string(area.layerName);
    writer.f32(area.uvScrollSpeed);
    writer.u8(area.additiveBlend ? 1 : 0);
    writer.string(area.riverTexture);
    writer.string(area.noiseTexture);
    writer.string(area.alphaEdgeTexture);
    writer.string(area.sparkleTexture);
    area.color.forEach((channel) => writer.u8(channel));
    writer.u8(area.reserved);
    writer.f32(area.alpha);
    writer.u32(area.height);
    writer.string(area.minimumWaterLod);
    writer.u32(area.lines.length);
    for (const { a, b } of area.lines) {
      [...a, ...b].forEach((value) => writer.f32(value));
    }
  }
  return writer.finish();
};

export const writeStandingWaves = (areas: readonly MapStandingWave[], version: number): Uint8Array => {
  const writer = createPayloadWriter();

  writer.u32(areas.length);
  for (const area of areas) {
    writer.u32(area.id);
    writer.string(area.name);
    writer.string(area.layerName);
    writer.f32(area.uvScrollSpeed);
    writer.u8(area.additiveBlend ? 1 : 0);
    writer.points(area.points);
    writer.u32(area.reserved);
    WAVE_SETTING_KEYS.forEach((key) => writer.u32(area.settings[key]));
    writer.string(area.waveTexture);
    if (version >= 2) {
      writer.u32(area.pcaWave ?? 0);
    }
  }
  return writer.finish();
};
