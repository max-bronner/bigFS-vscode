export const buildMap = () => {
  const names = [
    'WorldInfo',
    'HeightMapData',
    'GlobalLighting',
    'ObjectsList',
    'Object',
    'SidesList',
    'mapName',
    'weather',
    'objectName',
    'playerName',
    'isHuman',
    'Teams',
    'teamName',
    'TriggerAreas',
    'PlayerScriptsList',
    'ScriptList',
    'ScriptGroup',
    'Script',
    'OrCondition',
    'Condition',
    'ScriptAction',
    'CONDITION_TRUE',
    'DEBUG_STRING',
  ];
  const out: number[] = [];
  const u8 = (...values: number[]) => out.push(...values);
  const u16 = (value: number) => out.push(value & 255, value >> 8);
  const u32 = (value: number) =>
    out.push(
      value & 255,
      (value >>> 8) & 255,
      (value >>> 16) & 255,
      (value >>> 24) & 255,
    );
  const f32 = (value: number) =>
    out.push(...new Uint8Array(new Float32Array([value]).buffer));
  const str = (text: string) => {
    u16(text.length);
    out.push(...Array.from(text, (char) => char.charCodeAt(0)));
  };
  const key = (name: string, type: number) =>
    u32(((names.indexOf(name) + 1) << 8) | type);
  const chunk = (name: string, version: number, body: () => void) => {
    u32(names.indexOf(name) + 1);
    u16(version);

    const lengthAt = out.length;

    u32(0);

    const start = out.length;

    body();

    const length = out.length - start;

    out.splice(
      lengthAt,
      4,
      length & 255,
      (length >>> 8) & 255,
      (length >>> 16) & 255,
      length >>> 24,
    );
  };

  out.push(...Array.from('CkMp', (char) => char.charCodeAt(0)));
  u32(names.length);
  names.forEach((name, index) => {
    u8(name.length, ...Array.from(name, (char) => char.charCodeAt(0)));
    u32(index + 1);
  });
  chunk('HeightMapData', 5, () => {
    u32(3);
    u32(2);
    u32(1);
    u32(1);
    u32(1);
    u32(0);
    u32(6);
    [0, 10, 20, 30, 40, 50].forEach(u16);
  });
  chunk('WorldInfo', 1, () => {
    u16(2);
    key('mapName', 3);
    str('Fords');
    key('weather', 1);
    u32(0);
  });
  chunk('GlobalLighting', 8, () => {
    u32(2);
    for (let index = 0; index < 4 * 9 * 9; index++) {
      f32(index % 9 === 8 ? -1 : 0.5);
    }
    f32(1);
    for (let index = 0; index < 11 + 3; index++) {
      u32(0);
    }
  });
  chunk('ObjectsList', 3, () => {
    for (const [x, template] of [
      [10, 'GondorFarm'],
      [20, '*Waypoints/Waypoint'],
    ] as const) {
      chunk('Object', 3, () => {
        f32(x);
        f32(5);
        f32(0);
        f32(0);
        u32(0);
        str(template);
        u16(1);
        key('objectName', 3);
        str(`obj${x}`);
      });
    }
  });
  chunk('SidesList', 6, () => {
    u8(1);
    u32(1);
    u16(2);
    key('playerName', 3);
    str('Gondor');
    key('isHuman', 0);
    u8(1);
    u32(0);
  });
  chunk('Teams', 1, () => {
    u32(1);
    u16(1);
    key('teamName', 3);
    str('teamGondor');
  });
  chunk('TriggerAreas', 1, () => {
    u32(1);
    str('Ford');
    str('');
    u32(7);
    u32(3);
    [0, 0, 100, 0, 50, 80].forEach(f32);
    u32(0);
  });
  const call = (type: string, name: string, text: string) =>
    chunk(type, 1, () => {
      u32(0);
      key(name, 3);
      u32(1);
      u32(0);
      u32(0);
      f32(0);
      str(text);
    });

  chunk('PlayerScriptsList', 1, () => {
    chunk('ScriptList', 1, () => {
      chunk('ScriptGroup', 2, () => {
        str('Intro');
        u8(1, 0);
        chunk('Script', 2, () => {
          str('SayHello');
          str('greets');
          str('');
          str('');
          u8(1, 1, 1, 1, 0, 0);
          u32(0);
          chunk('OrCondition', 1, () =>
            call('Condition', 'CONDITION_TRUE', ''),
          );
          call('ScriptAction', 'DEBUG_STRING', 'hello');
        });
      });
    });
  });

  return Uint8Array.from(out);
};

const createWriter = () => {
  const out: number[] = [];

  return {
    out,
    u8: (...values: number[]) => out.push(...values),
    u16: (value: number) => out.push(value & 255, (value >>> 8) & 255),
    u32: (value: number) =>
      out.push(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255),
    f32: (value: number) => out.push(...new Uint8Array(new Float32Array([value]).buffer)),
    str: (text: string) => {
      out.push(text.length & 255, text.length >>> 8, ...Array.from(text, (char) => char.charCodeAt(0)));
    },
  };
};

export interface SynthBlendRecord {
  tile: number;
  horizontal?: boolean;
  vertical?: boolean;
  rightDiagonal?: boolean;
  leftDiagonal?: boolean;
  inverted?: boolean;
  longDiagonal?: number;
}

export interface SynthBlendTiles {
  width: number;
  height: number;
  tiles?: number[];
  blends?: number[];
  extraBlends?: number[];
  cliffs?: number[];
  classes?: { firstTile: number; tileCount: number; width: number; name: string }[];
  blendRecords?: SynthBlendRecord[];
  cliffRecords?: { tile: number; uvs: number[] }[];
  declaredBlends?: number;
  declaredCliffs?: number;
  cellCount?: number;
  marker?: number;
}

const SYNTH_LAYOUTS: Record<number, [number, number]> = {
  8: [8, 1], 9: [8, 1], 11: [8, 3], 14: [14, 4], 15: [14, 5], 16: [15, 5], 17: [15, 6], 18: [15, 6],
};

export const buildBlendTilePayload = (version: number, params: SynthBlendTiles): Uint8Array => {
  const writer = createWriter();
  const cells = params.width * params.height;
  const [cellBytes, planes] = SYNTH_LAYOUTS[version] ?? [8, 1];
  const index = cellBytes === 8 ? writer.u16 : writer.u32;
  const planeBytes = Math.ceil(params.width / 8) * params.height;
  const cellsOf = (values: number[] | undefined) =>
    Array.from({ length: cells }, (_, at) => values?.[at] ?? 0);

  writer.u32(params.cellCount ?? cells);
  cellsOf(params.tiles).forEach(writer.u16);
  cellsOf(params.blends).forEach(index);
  cellsOf(params.extraBlends).forEach(index);
  cellsOf(params.cliffs).forEach(index);
  const fill = (count: number, byte: number) => {
    for (let at = 0; at < count; at++) {
      writer.u8(byte);
    }
  };

  for (let plane = 0; plane < Math.min(planes, 5); plane++) {
    fill(planeBytes, 0xa5);
  }
  if (cellBytes === 15) {
    fill(cells, 2);
  }
  for (let plane = 5; plane < planes; plane++) {
    fill(planeBytes, 0x5a);
  }

  const classes = params.classes ?? [];
  const blendRecords = params.blendRecords ?? [];
  const cliffRecords = params.cliffRecords ?? [];

  writer.u32(classes.reduce((sum, entry) => sum + entry.tileCount, 0));
  writer.u32(params.declaredBlends ?? blendRecords.length + 1);
  writer.u32(params.declaredCliffs ?? cliffRecords.length + 1);
  writer.u32(classes.length);
  for (const entry of classes) {
    writer.u32(entry.firstTile);
    writer.u32(entry.tileCount);
    writer.u32(entry.width);
    writer.u32(0);
    writer.str(entry.name);
  }
  writer.u32(0);
  writer.u32(0);
  for (const record of blendRecords) {
    writer.u32(record.tile);
    writer.u8(
      record.horizontal ? 1 : 0,
      record.vertical ? 1 : 0,
      record.rightDiagonal ? 1 : 0,
      record.leftDiagonal ? 1 : 0,
      record.inverted ? 1 : 0,
      record.longDiagonal ?? 0,
    );
    writer.u32(0xffffffff);
    writer.u32(params.marker ?? 0x7ada0000);
  }
  for (const record of cliffRecords) {
    writer.u32(record.tile);
    record.uvs.forEach(writer.f32);
    writer.u8(0, 0);
  }
  return Uint8Array.from(writer.out);
};

export interface SynthWaterArea {
  name: string;
  height: number;
  points: [number, number][];
  pointCount?: number;
  flag?: number;
  bumpTexture?: string;
  skyTexture?: string;
  fxShader?: string;
  depthColors?: string;
  uvScrollSpeed?: number;
}

export const buildStandingWaterPayload = (areas: SynthWaterArea[], declared = areas.length): Uint8Array => {
  const writer = createWriter();

  writer.u32(declared);
  areas.forEach((area, id) => {
    writer.u32(id);
    writer.str(area.name);
    writer.str('');
    writer.f32(area.uvScrollSpeed ?? 0);
    writer.u8(area.flag ?? 0);
    writer.str(area.bumpTexture ?? 'WaterRippleBump.tga');
    writer.str(area.skyTexture ?? '');
    writer.u32(area.pointCount ?? area.points.length);
    area.points.flat().forEach(writer.f32);
    writer.u32(area.height);
    writer.str(area.fxShader ?? '');
    writer.str(area.depthColors ?? '');
  });
  return Uint8Array.from(writer.out);
};

export interface SynthRiver {
  name: string;
  height: number;
  lines: [[number, number], [number, number]][];
  additive?: boolean;
  textures?: [string, string, string, string];
  color?: [number, number, number];
  alpha?: number;
  uvScrollSpeed?: number;
  lineCount?: number;
}

export const buildRiverPayload = (rivers: SynthRiver[], declared = rivers.length): Uint8Array => {
  const writer = createWriter();

  writer.u32(declared);
  rivers.forEach((river, id) => {
    writer.u32(id + 1);
    writer.str(river.name);
    writer.str('');
    writer.f32(river.uvScrollSpeed ?? 0.06);
    writer.u8(river.additive ? 1 : 0);
    (river.textures ?? ['TWWater01.tga', 'Noise0000.tga', 'TWAlphaEdge.tga', 'WaterSurfaceBubbles.tga']).forEach(writer.str);
    writer.u8(...(river.color ?? [255, 255, 255]), 0);
    writer.f32(river.alpha ?? 1);
    writer.u32(river.height);
    writer.str('');
    writer.u32(river.lineCount ?? river.lines.length);
    river.lines.flat(2).forEach(writer.f32);
  });
  return Uint8Array.from(writer.out);
};

export interface SynthWave {
  name: string;
  points: [number, number][];
  settings?: number[];
  waveTexture?: string;
  pcaWave?: number;
}

export const COMMON_WAVE_SETTINGS = [28, 18, 50, 100, 5, 2000, 1000, 3000, 40];

export const buildWavePayload = (waves: SynthWave[], version: number): Uint8Array => {
  const writer = createWriter();

  writer.u32(waves.length);
  waves.forEach((wave, id) => {
    writer.u32(id + 1);
    writer.str(wave.name);
    writer.str('');
    writer.f32(0.06);
    writer.u8(0);
    writer.u32(wave.points.length);
    wave.points.flat().forEach(writer.f32);
    writer.u32(0);
    (wave.settings ?? COMMON_WAVE_SETTINGS).forEach(writer.u32);
    writer.str(wave.waveTexture ?? 'wave256.tga');
    if (version >= 2) {
      writer.u32(wave.pcaWave ?? 1);
    }
  });
  return Uint8Array.from(writer.out);
};

export const buildEnvironmentPayload = (
  env: { maxAlphaDepth?: number; deepAlpha?: number; stretched?: number; macro?: string; cloud?: string },
  version = 3,
): Uint8Array => {
  const writer = createWriter();

  if (version >= 3) {
    writer.f32(env.maxAlphaDepth ?? 3);
    writer.f32(env.deepAlpha ?? 1);
  }
  writer.u8(env.stretched ?? 0);
  writer.str(env.macro ?? '');
  writer.str(env.cloud ?? '');
  return Uint8Array.from(writer.out);
};

export interface SynthLight {
  ambient: [number, number, number];
  color: [number, number, number];
  direction: [number, number, number];
}

export const buildGlobalLightingPayload = (
  timeOfDay: number,
  terrain: SynthLight[][],
  version = 8,
  overbright = 2,
  noCloud: [number, number, number] = [0.9, 0.8, 0.7],
  objects: SynthLight[][] = [],
  shadowColor = 0,
): Uint8Array => {
  const writer = createWriter();
  const zero: SynthLight = { ambient: [0, 0, 0], color: [0, 0, 0], direction: [0, 0, -1] };

  writer.u32(timeOfDay);
  for (let config = 0; config < 4; config++) {
    const lights = terrain[config] ?? [];
    const objectLights = objects[config] ?? [];

    for (let slot = 0; slot < 9; slot++) {
      const light =
        (slot === 0 ? lights[0] : slot === 4 ? lights[1] : slot === 5 ? lights[2] : objectLights[slot - 1]) ?? zero;

      [...light.ambient, ...light.color, ...light.direction].forEach(writer.f32);
    }
  }
  if (version >= 7) {
    writer.f32(overbright);
    for (let at = 0; at < 40; at++) {
      writer.u8(0);
    }
    writer.u32(shadowColor);
    if (version >= 8) {
      noCloud.forEach(writer.f32);
    }
  }
  return Uint8Array.from(writer.out);
};

export const buildTerrainMap = (
  width: number,
  height: number,
  samples: number[],
  chunks: { name: string; version: number; payload: Uint8Array }[],
): Uint8Array => {
  const names = ['HeightMapData', ...chunks.map((chunk) => chunk.name)];
  const writer = createWriter();
  const chunk = (name: string, version: number, payload: number[] | Uint8Array) => {
    writer.u32(names.indexOf(name) + 1);
    writer.u16(version);
    writer.u32(payload.length);
    payload.forEach((byte) => writer.out.push(byte));
  };
  const heights = createWriter();

  heights.u32(width);
  heights.u32(height);
  heights.u32(0);
  heights.u32(1);
  heights.u32(width);
  heights.u32(height);
  heights.u32(width * height);
  Array.from({ length: width * height }, (_, at) => samples[at] ?? 0).forEach(heights.u16);

  writer.out.push(...Array.from('CkMp', (char) => char.charCodeAt(0)));
  writer.u32(names.length);
  names.forEach((name, at) => {
    writer.u8(name.length, ...Array.from(name, (char) => char.charCodeAt(0)));
    writer.u32(at + 1);
  });
  chunk('HeightMapData', 5, heights.out);
  for (const { name, version, payload } of chunks) {
    chunk(name, version, payload);
  }
  return Uint8Array.from(writer.out);
};
