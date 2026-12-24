import { compressEar, decompressEar, isEarWrapped } from '../refpack/refpack';
import { decodeWindows1252, encodeWindows1252 } from '../../core/windows1252';
import { createByteReader, type ByteReader } from '../../core/byteReader';
import { describeError } from '../../core/errors';
import { readBlendTiles, type MapBlendTiles } from './mapBlendTiles';
import { readEnvironment, type MapEnvironment } from './mapEnvironment';
import { writeBlendTileData, writeHeightMapData, type MapTerrain } from './mapTerrain';
import {
  readRivers,
  readStandingWater,
  readStandingWaves,
  type MapRiver,
  type MapStandingWater,
  type MapStandingWave,
} from './mapWater';
import { l10n } from '../../core/l10n';

export interface MapChunk {
  name: string;
  version: number;
  header: number;
  start: number;
  end: number;
  children?: MapChunk[];
}

export type DictValue =
  | { type: 'bool'; value: boolean }
  | { type: 'int'; value: number }
  | { type: 'real'; value: number }
  | { type: 'string'; value: string }
  | { type: 'wide'; value: string };

export interface DictEntry {
  key: string;
  keyIndex: number;
  value: DictValue;
}

export interface Dict {
  start: number;
  end: number;
  entries: DictEntry[];
}

export interface MapObject {
  index: number;
  chunk: MapChunk;
  x: number;
  y: number;
  z: number;
  angle: number;
  flags: number;
  template: string;
  templateSpan: [number, number];
  properties: Dict;
}

export interface MapLight {
  ambient: number[];
  color: number[];
  direction: number[];
}

export interface MapLighting {
  timeOfDay: number;
  timeOfDayAt: number;
  terrainSuns: MapLight[];
  terrainLights: MapLight[][];
  objectLights: MapLight[][];
  allLights: MapLight[][];
  overbright: number | undefined;
  noCloudFactor: [number, number, number] | undefined;
  shadowColor?: number;
}

export interface MapHeights {
  width: number;
  height: number;
  border: number;
  boundaries: [number, number][];
  samples: Uint16Array;
  sampleBytes: 1 | 2;
}

export interface MapFile {
  compression: 'ear' | 'none';
  body: Uint8Array;
  source?: Uint8Array;
  names: Map<number, string>;
  namesEnd: number;
  chunks: MapChunk[];
  worldInfo?: Dict;
  heights?: MapHeights;
  blendTiles?: MapBlendTiles;
  terrain?: MapTerrain;
  standingWater?: MapStandingWater[];
  rivers?: MapRiver[];
  waves?: MapStandingWave[];
  environment?: MapEnvironment;
  lighting?: MapLighting;
  objects: MapObject[];
  sides: Dict[];
  sideEnds?: number[];
  teams: Dict[];
  scripts: MapScriptNode[][];
  triggerAreas: MapTriggerArea[];
  triggerAreaSpan?: [number, number];
  waypointLinks: MapWaypointLink[];
  waypointLinksChunk?: MapChunk;
  problems: string[];
}

export interface MapWaypointLink {
  from: number;
  to: number;
}

export interface MapTriggerArea {
  name: string;
  layerName: string;
  id: number;
  points: [number, number][];
  trailing: number;
}

export interface MapScriptParameter {
  type: number;
  int: number;
  real: number;
  text: string;
  position?: [number, number, number];
}

export interface MapScriptCallRecord {
  version: number;
  ordinal: number;
  nameKey: number;
  values: MapScriptParameter[];
  trailer: number[];
}

export interface MapScriptCall {
  name: string;
  parameters: string[];
  enabled?: boolean;
  record?: MapScriptCallRecord;
}

export interface MapScriptSequence {
  runSequentially: boolean;
  loop: boolean;
  loopCount: number;
  targetIsUnit: boolean;
  target: string;
  phases?: string;
}

export interface MapScriptRecord {
  version: number;
  orVersions?: number[];
}

export type MapScriptNode =
  | {
      kind: 'group';
      name: string;
      active: boolean;
      activeAt: number;
      subroutine: boolean;
      children: MapScriptNode[];
      record?: MapScriptRecord;
    }
  | {
      kind: 'script';
      name: string;
      comment: string;
      conditionComment?: string;
      actionComment?: string;
      active: boolean;
      activeAt: number;
      oneShot: boolean;
      difficulties: string[];
      subroutine: boolean;
      delaySeconds?: number;
      sequence?: MapScriptSequence;
      conditions: MapScriptCall[][];
      actions: MapScriptCall[];
      actionsFalse: MapScriptCall[];
      record?: MapScriptRecord;
    };

const CONTAINERS = new Set([
  'ObjectsList',
  'LibraryMapLists',
  'PlayerScriptsList',
  'ScriptList',
  'OrCondition',
]);

const COORD3D = 16;

const PREFIXED = new Set(['ScriptGroup', 'Script']);

const createMapReader = (
  bytes: Uint8Array,
  start = 0,
  end = bytes.length,
): ByteReader =>
  createByteReader(bytes, true, {
    start,
    end,
    describeOverrun: (offset) => l10n.t('Map data ends early at {0}', offset),
  });

const readString = (reader: ByteReader): string =>
  decodeWindows1252(reader.bytes(reader.u16()));

const readWide = (reader: ByteReader): string => {
  const raw = reader.bytes(reader.u16() * 2);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let text = '';

  for (let index = 0; index < raw.length; index += 2) {
    text += String.fromCharCode(view.getUint16(index, true));
  }

  return text;
};

const skipScriptFields = (reader: ByteReader, name: string, version: number) => {
  readString(reader);

  if (name === 'ScriptGroup') {
    reader.u8();
    reader.u8();

    return;
  }

  readString(reader);
  readString(reader);
  readString(reader);
  reader.skip(6 + 4);

  if (version >= 3) {
    reader.skip(2 + 4 + 1);
    readString(reader);

    if (version >= 4) {
      readString(reader);
    }
  }
};

const readChunks = (
  body: Uint8Array,
  reader: ByteReader,
  names: Map<number, string>,
  end: number,
  depth: number,
): MapChunk[] => {
  const chunks: MapChunk[] = [];

  while (reader.offset < end) {
    const header = reader.offset;
    const index = reader.u32();
    const version = reader.u16();
    const length = reader.u32();
    const start = reader.offset;

    if (length > end - start) {
      throw new Error(
        l10n.t('Chunk at {0} claims {1} bytes, past its parent', header, length),
      );
    }

    const name = names.get(index) ?? `#${index}`;
    const chunk: MapChunk = {
      name,
      version,
      header,
      start,
      end: start + length,
    };

    try {
      if (CONTAINERS.has(name) && depth < 64) {
        chunk.children = readChunks(
          body,
          createMapReader(body, start, start + length),
          names,
          start + length,
          depth + 1,
        );
      } else if (PREFIXED.has(name) && depth < 64) {
        const fields = createMapReader(body, start, start + length);

        skipScriptFields(fields, name, version);
        chunk.children = readChunks(body, fields, names, start + length, depth + 1);
      }
    } catch {
      chunk.children = undefined;
    }

    reader.seek(start + length);
    chunks.push(chunk);
  }

  return chunks;
};

const readDict = (reader: ByteReader, names: Map<number, string>): Dict => {
  const start = reader.offset;
  const count = reader.u16();
  const entries: DictEntry[] = [];

  for (let index = 0; index < count; index++) {
    const word = reader.u32();
    const keyIndex = word >>> 8;
    const key = names.get(keyIndex) ?? `#${keyIndex}`;
    let value: DictValue;

    switch (word & 255) {
      case 0:
        value = { type: 'bool', value: reader.u8() !== 0 };
        break;
      case 1:
        value = { type: 'int', value: reader.i32() };
        break;
      case 2:
        value = { type: 'real', value: reader.f32() };
        break;
      case 3:
        value = { type: 'string', value: readString(reader) };
        break;
      case 4:
        value = { type: 'wide', value: readWide(reader) };
        break;
      default:
        throw new Error(
          l10n.t('Dictionary value of unknown type {0} at {1}', word & 255, reader.offset - 4),
        );
    }

    entries.push({ key, keyIndex, value });
  }

  return { start, end: reader.offset, entries };
};

export const writeDict = (entries: DictEntry[]): Uint8Array => {
  const out: number[] = [];
  const u16 = (value: number) => out.push(value & 255, (value >>> 8) & 255);
  const u32 = (value: number) =>
    out.push(
      value & 255,
      (value >>> 8) & 255,
      (value >>> 16) & 255,
      (value >>> 24) & 255,
    );
  const types = { bool: 0, int: 1, real: 2, string: 3, wide: 4 };

  u16(entries.length);

  for (const { keyIndex, value } of entries) {
    u32((keyIndex << 8) | types[value.type]);

    switch (value.type) {
      case 'bool':
        out.push(value.value ? 1 : 0);
        break;
      case 'int':
        u32(value.value | 0);
        break;
      case 'real':
        out.push(...new Uint8Array(new Float32Array([value.value]).buffer));
        break;
      case 'string':
        {
          const bytes = encodeWindows1252(value.value);

          if (bytes.length > 0xffff) {
            throw new Error(
              l10n.t('A map string holds up to 65,535 Windows-1252 characters'),
            );
          }
          u16(bytes.length);
          out.push(...bytes);
        }
        break;
      case 'wide':
        if (value.value.length > 0xffff) {
          throw new Error(l10n.t('A map string holds up to 65,535 characters'));
        }
        u16(value.value.length);
        for (let index = 0; index < value.value.length; index++) {
          u16(value.value.charCodeAt(index));
        }
        break;
    }
  }

  return Uint8Array.from(out);
};

const GLOBAL_LIGHTING_UNNAMED_BYTES = 44;

export const findChunk = (chunks: MapChunk[], name: string) =>
  chunks.find((chunk) => chunk.name === name);

export const parseMapBody = (
  body: Uint8Array,
  compression: MapFile['compression'],
  kept?: Pick<MapFile, 'heights' | 'blendTiles'>,
): MapFile => {
  if (decodeWindows1252(body.subarray(0, 4)) !== 'CkMp') {
    throw new Error(l10n.t('Not a map: the body does not start with CkMp'));
  }

  const reader = createMapReader(body, 4);
  const names = new Map<number, string>();

  for (let count = reader.u32(); count > 0; count--) {
    const length = reader.u8();

    const name = decodeWindows1252(reader.bytes(length));

    names.set(reader.u32(), name);
  }

  const namesEnd = reader.offset;
  const chunks = readChunks(body, reader, names, body.length, 0);
  const map: MapFile = {
    compression,
    body,
    names,
    namesEnd,
    chunks,
    objects: [],
    sides: [],
    teams: [],
    scripts: [],
    triggerAreas: [],
    waypointLinks: [],
    problems: [],
  };
  const attempt = (what: string, read: () => void) => {
    try {
      read();
    } catch (error) {
      map.problems.push(
        `${what}: ${describeError(error)}`,
      );
    }
  };
  const payload = (chunk: MapChunk) =>
    createMapReader(body, chunk.start, chunk.end);

  const worldInfo = findChunk(chunks, 'WorldInfo');

  if (worldInfo) {
    attempt('WorldInfo', () => {
      map.worldInfo = readDict(payload(worldInfo), names);
    });
  }

  const heightMap = findChunk(chunks, 'HeightMapData');

  if (kept) {
    map.heights = kept.heights;
    map.blendTiles = kept.blendTiles;
  } else if (heightMap) {
    attempt('HeightMapData', () => {
      const data = payload(heightMap);
      const width = data.u32();
      const height = data.u32();
      const border = data.u32();
      const boundaries: [number, number][] = [];

      for (let count = data.u32(); count > 0; count--) {
        boundaries.push([data.i32(), data.i32()]);
      }

      const count = data.u32();
      const sampleBytes = heightMap.version >= 5 ? 2 : 1;

      const raw = data.bytes(count * sampleBytes);

      if (count !== width * height) {
        throw new Error(l10n.t('{0} samples for {1}×{2} cells', count, width, height));
      }

      const rawView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const samples = new Uint16Array(count);

      for (let index = 0; index < count; index++) {
        samples[index] =
          sampleBytes === 2
            ? rawView.getUint16(index * 2, true)
            : raw[index];
      }

      map.heights = { width, height, border, boundaries, samples, sampleBytes };
    });
  }

  const blendTiles = findChunk(chunks, 'BlendTileData');
  const { heights } = map;

  if (blendTiles && heights && !kept) {
    attempt('BlendTileData', () => {
      map.blendTiles = readBlendTiles(
        body,
        blendTiles.start,
        blendTiles.end,
        blendTiles.version,
        heights.width,
        heights.height,
      );
    });
  }

  const water = findChunk(chunks, 'StandingWaterAreas');

  if (water) {
    attempt('StandingWaterAreas', () => {
      map.standingWater = readStandingWater(body, water.start, water.end, water.version);
    });
  }

  const rivers = findChunk(chunks, 'RiverAreas');

  if (rivers) {
    attempt('RiverAreas', () => {
      map.rivers = readRivers(body, rivers.start, rivers.end, rivers.version);
    });
  }

  const waves = findChunk(chunks, 'StandingWaveAreas');

  if (waves) {
    attempt('StandingWaveAreas', () => {
      map.waves = readStandingWaves(body, waves.start, waves.end, waves.version);
    });
  }

  const environment = findChunk(chunks, 'EnvironmentData');

  if (environment) {
    attempt('EnvironmentData', () => {
      map.environment = readEnvironment(body, environment.start, environment.end, environment.version);
    });
  }

  const lighting = findChunk(chunks, 'GlobalLighting');

  if (lighting) {
    attempt('GlobalLighting', () => {
      const data = payload(lighting);
      const timeOfDay = data.u32();
      const terrainLights: MapLight[][] = [];
      const objectLights: MapLight[][] = [];
      const allLights: MapLight[][] = [];

      for (let config = 0; config < 4; config++) {
        const lights = Array.from({ length: 9 }, (): MapLight => {
          const values = Array.from({ length: 9 }, () => data.f32());

          return {
            ambient: values.slice(0, 3),
            color: values.slice(3, 6),
            direction: values.slice(6, 9),
          };
        });

        allLights.push(lights);
        terrainLights.push([lights[0], lights[4], lights[5]]);
        objectLights.push([lights[1], lights[2], lights[3]]);
      }

      const tailBytes = 4 + GLOBAL_LIGHTING_UNNAMED_BYTES + (lighting.version >= 8 ? 12 : 0);
      const hasTail = lighting.version >= 7 && lighting.version <= 8 && data.remaining >= tailBytes;
      const overbright = hasTail ? data.f32() : undefined;
      let shadowColor: number | undefined;

      if (hasTail) {
        data.skip(GLOBAL_LIGHTING_UNNAMED_BYTES - 4);
        shadowColor = data.u32();
      }

      const noCloudFactor: [number, number, number] | undefined =
        hasTail && lighting.version >= 8 ? [data.f32(), data.f32(), data.f32()] : undefined;

      map.lighting = {
        timeOfDay,
        timeOfDayAt: lighting.start,
        terrainSuns: terrainLights.map(([sun]) => sun),
        terrainLights,
        objectLights,
        allLights,
        overbright,
        noCloudFactor,
        shadowColor,
      };
    });
  }

  const objects = findChunk(chunks, 'ObjectsList');

  attempt('ObjectsList', () => {
    for (const chunk of objects?.children ?? []) {
      if (chunk.name !== 'Object') {
        continue;
      }

      const data = payload(chunk);
      const x = data.f32();
      const y = data.f32();
      const z = data.f32();
      const angle = data.f32();
      const flags = data.i32();
      const templateStart = data.offset;
      const template = readString(data);
      const templateSpan: [number, number] = [templateStart, data.offset];

      map.objects.push({
        index: map.objects.length,
        chunk,
        x,
        y,
        z,
        angle,
        flags,
        template,
        templateSpan,
        properties: readDict(data, names),
      });
    }
  });

  const sides = findChunk(chunks, 'SidesList');

  if (sides) {
    attempt('SidesList', () => {
      const data = payload(sides);

      const ends: number[] = [];

      if (sides.version >= 6) {
        data.u8();
      }

      for (let count = data.u32(); count > 0; count--) {
        map.sides.push(readDict(data, names));

        for (let entries = data.u32(); entries > 0; entries--) {
          readString(data);
          readString(data);
          data.skip(4 * 4 + 1 + 4);
          if (sides.version >= 3) {
            readString(data);
          }
          data.skip(4 + 3);
        }
        ends.push(data.offset);
      }
      map.sideEnds = ends;
    });
  }

  const teams = findChunk(chunks, 'Teams');

  if (teams) {
    attempt('Teams', () => {
      const data = payload(teams);

      for (let count = data.u32(); count > 0; count--) {
        map.teams.push(readDict(data, names));
      }
    });
  }

  const areas = findChunk(chunks, 'TriggerAreas');

  if (areas) {
    attempt('TriggerAreas', () => {
      const data = payload(areas);
      const found: MapTriggerArea[] = [];

      for (let count = data.u32(); count > 0; count--) {
        const name = readString(data);
        const layerName = readString(data);
        const id = data.u32();
        const points: [number, number][] = [];

        for (let point = data.u32(); point > 0; point--) {
          points.push([data.f32(), data.f32()]);
        }

        found.push({ name, layerName, id, points, trailing: data.u32() });
      }

      map.triggerAreas = found;
      map.triggerAreaSpan = [areas.start, data.offset];
    });
  }

  const links = findChunk(chunks, 'WaypointsList');

  if (links) {
    attempt('WaypointsList', () => {
      const data = payload(links);
      const count = data.u32();

      if (count * 8 !== links.end - links.start - 4) {
        throw new Error(l10n.t('{0} links do not fill the chunk', count));
      }

      for (let link = 0; link < count; link++) {
        map.waypointLinks.push({ from: data.i32(), to: data.i32() });
      }

      map.waypointLinksChunk = links;
    });
  }

  const scripts = findChunk(chunks, 'PlayerScriptsList');

  if (scripts) {
    attempt('PlayerScriptsList', () => {
      map.scripts = (scripts.children ?? []).map((list) =>
        readScriptNodes(list.children ?? [], body, names),
      );
    });
  }

  return map;
};

const readCall = (
  chunk: MapChunk,
  body: Uint8Array,
  names: Map<number, string>,
): MapScriptCall => {
  const data = createMapReader(body, chunk.start, chunk.end);
  const ordinal = data.u32() | 0;
  const nameKey = data.u32() >>> 8;
  const parameters: string[] = [];
  const values: MapScriptParameter[] = [];

  for (let count = data.u32() | 0; count > 0; count--) {
    const type = data.u32() | 0;

    if (type === COORD3D) {
      const position: [number, number, number] = [data.f32(), data.f32(), data.f32()];

      values.push({ type, int: 0, real: 0, text: '', position });
      parameters.push(`(${position.map((value) => Math.round(value * 10) / 10).join(', ')})`);
    } else {
      const int = data.i32();
      const real = data.f32();
      const text = readString(data);

      values.push({ type, int, real, text });
      parameters.push(
        text || (real ? String(Math.round(real * 1000) / 1000) : String(int)),
      );
    }
  }

  const trailer = Array.from(data.bytes(data.remaining));

  return {
    name: names.get(nameKey) ?? `#${nameKey}`,
    parameters,
    enabled: trailer.length < 4 || trailer.slice(0, 4).some((byte) => byte !== 0),
    record: { version: chunk.version, ordinal, nameKey, values, trailer },
  };
};

const readSequence = (data: ByteReader, version: number): MapScriptSequence | undefined => {
  if (version < 3) {
    return undefined;
  }
  const runSequentially = data.u8() !== 0;
  const loop = data.u8() !== 0;
  const loopCount = data.i32();
  const targetIsUnit = data.u8() !== 0;
  const target = readString(data);

  return { runSequentially, loop, loopCount, targetIsUnit, target, ...(version >= 4 ? { phases: readString(data) } : {}) };
};

const readScriptNodes = (
  chunks: MapChunk[],
  body: Uint8Array,
  names: Map<number, string>,
): MapScriptNode[] =>
  chunks.flatMap((chunk): MapScriptNode[] => {
    const data = createMapReader(body, chunk.start, chunk.end);

    if (chunk.name === 'ScriptGroup') {
      const name = readString(data);
      const activeAt = data.offset;
      const active = data.u8() !== 0;
      const subroutine = data.u8() !== 0;

      return [
        {
          kind: 'group',
          name,
          active,
          activeAt,
          subroutine,
          children: readScriptNodes(chunk.children ?? [], body, names),
          record: { version: chunk.version },
        },
      ];
    }

    if (chunk.name !== 'Script') {
      return [];
    }

    const name = readString(data);
    const comment = readString(data);
    const conditionComment = readString(data);
    const actionComment = readString(data);
    const activeAt = data.offset;
    const [active, oneShot, easy, normal, hard, subroutine] = [
      0, 1, 2, 3, 4, 5,
    ].map(() => data.u8() !== 0);
    const delaySeconds = data.i32();
    const sequence = readSequence(data, chunk.version);
    const children = chunk.children ?? [];
    const orChunks = children.filter((child) => child.name === 'OrCondition');

    return [
      {
        kind: 'script',
        name,
        comment,
        conditionComment,
        actionComment,
        active,
        activeAt,
        oneShot,
        difficulties: [
          easy && 'easy',
          normal && 'normal',
          hard && 'hard',
        ].filter((value): value is string => Boolean(value)),
        subroutine,
        delaySeconds,
        ...(sequence ? { sequence } : {}),
        conditions: orChunks.map((or) =>
          (or.children ?? [])
            .filter((child) => child.name === 'Condition')
            .map((child) => readCall(child, body, names)),
        ),
        actions: children
          .filter((child) => child.name === 'ScriptAction')
          .map((child) => readCall(child, body, names)),
        actionsFalse: children
          .filter((child) => child.name === 'ScriptActionFalse')
          .map((child) => readCall(child, body, names)),
        record: { version: chunk.version, orVersions: orChunks.map((or) => or.version) },
      },
    ];
  });

export const parseMap = (bytes: Uint8Array): MapFile => ({
  ...(isEarWrapped(bytes) ? parseMapBody(decompressEar(bytes), 'ear') : parseMapBody(bytes, 'none')),
  source: bytes,
});

export const writeMap = (map: MapFile): Uint8Array => {
  if (map.source) {
    return map.source;
  }

  const body = writeTerrain(map);

  return map.compression === 'ear' ? compressEar(body) : body;
};

const writeTerrain = ({ body, chunks, terrain }: MapFile): Uint8Array => {
  if (!terrain) {
    return body;
  }

  const heightMap = findChunk(chunks, 'HeightMapData');
  const blendTiles = findChunk(chunks, 'BlendTileData');
  const splices = [
    heightMap && { start: heightMap.start, end: heightMap.end, bytes: writeHeightMapData(terrain) },
    blendTiles && terrain.blend && { start: blendTiles.start, end: blendTiles.end, bytes: writeBlendTileData(terrain) },
  ].filter((splice): splice is MapSplice => !!splice);

  return splices.length ? applySplices(body, chunks, splices) : body;
};

export const listAllChunks = (chunks: MapChunk[]): MapChunk[] =>
  chunks.flatMap((chunk) => [chunk, ...listAllChunks(chunk.children ?? [])]);

export interface MapSplice {
  start: number;
  end: number;
  bytes: Uint8Array;
  inside?: { start: number; end: number };
}

const orderSplices = (splices: readonly MapSplice[]): MapSplice[] =>
  splices
    .map((splice, order) => ({ splice, order }))
    .sort((a, b) => a.splice.start - b.splice.start || a.order - b.order)
    .map(({ splice }) => splice);

const applySplices = (source: Uint8Array, chunks: MapChunk[], splices: readonly MapSplice[]): Uint8Array => {
  const ordered = orderSplices(splices);
  let cursor = 0;

  for (const { start, end } of ordered) {
    if (start < cursor || end < start || end > source.length) {
      throw new Error(l10n.t('Two changes to the map overlap'));
    }
    cursor = end;
  }

  const delta = (splice: MapSplice) => splice.bytes.length - (splice.end - splice.start);
  const body = new Uint8Array(ordered.reduce((length, splice) => length + delta(splice), source.length));
  let read = 0;
  let write = 0;

  for (const splice of ordered) {
    body.set(source.subarray(read, splice.start), write);
    write += splice.start - read;
    body.set(splice.bytes, write);
    write += splice.bytes.length;
    read = splice.end;
  }
  body.set(source.subarray(read), write);

  const view = new DataView(body.buffer);

  for (const chunk of listAllChunks(chunks)) {
    let grown = 0;
    let shift = 0;
    let isReplaced = false;

    for (const splice of ordered) {
      const holder = splice.inside ?? splice;

      if (chunk.start <= holder.start && holder.end <= chunk.end) {
        grown += delta(splice);
      }
      if (splice.end <= chunk.header) {
        shift += delta(splice);
      }
      isReplaced ||= splice.start <= chunk.header && chunk.header < splice.end;
    }
    if (grown && !isReplaced) {
      view.setUint32(chunk.header + shift + 6, chunk.end - chunk.start + grown, true);
    }
  }

  return body;
};

export interface MapBodyDelta {
  length: number;
  parts: (readonly [number, number] | Uint8Array)[];
}

export const diffSplicedBodies = (
  source: Uint8Array,
  chunks: MapChunk[],
  splices: readonly MapSplice[],
  spliced: Uint8Array,
): { forward: MapBodyDelta; backward: MapBodyDelta } => {
  const forward: MapBodyDelta = { length: spliced.length, parts: [] };
  const backward: MapBodyDelta = { length: source.length, parts: [] };
  const lengths = listAllChunks(chunks)
    .map((chunk) => chunk.header + 6)
    .sort((a, b) => a - b);
  let next = 0;

  const addShared = (from: number, to: number, at: number) => {
    let copied = from;
    const copy = (end: number) => {
      if (end > copied) {
        forward.parts.push([copied, end]);
        backward.parts.push([at + copied - from, at + end - from]);
      }
    };

    while (next < lengths.length && lengths[next] + 4 <= from) {
      next++;
    }
    for (let field = next; field < lengths.length && lengths[field] < to; field++) {
      const start = Math.max(lengths[field], copied);
      const end = Math.min(lengths[field] + 4, to);
      let isChanged = false;

      for (let offset = start; offset < end; offset++) {
        isChanged ||= source[offset] !== spliced[at + offset - from];
      }
      if (isChanged) {
        copy(start);
        forward.parts.push(spliced.slice(at + start - from, at + end - from));
        backward.parts.push(source.slice(start, end));
        copied = end;
      }
    }
    copy(to);
  };
  let read = 0;
  let write = 0;

  for (const splice of orderSplices(splices)) {
    addShared(read, splice.start, write);
    write += splice.start - read;
    forward.parts.push(splice.bytes);
    backward.parts.push(source.slice(splice.start, splice.end));
    write += splice.bytes.length;
    read = splice.end;
  }
  addShared(read, source.length, write);
  return { forward, backward };
};

export const rebuildBody = (other: Uint8Array, delta: MapBodyDelta): Uint8Array => {
  const body = new Uint8Array(delta.length);
  let at = 0;

  for (const part of delta.parts) {
    if (part instanceof Uint8Array) {
      body.set(part, at);
      at += part.length;
    } else {
      if (part[1] > other.length) {
        throw new Error(l10n.t('The map is not the one this change was made against'));
      }
      body.set(other.subarray(part[0], part[1]), at);
      at += part[1] - part[0];
    }
  }
  if (at !== delta.length) {
    throw new Error(l10n.t('The map is not the one this change was made against'));
  }
  return body;
};

export const spliceMapMany = (map: MapFile, splices: readonly MapSplice[]): MapFile =>
  parseMapBody(applySplices(map.body, map.chunks, splices), map.compression, map.terrain && map);
