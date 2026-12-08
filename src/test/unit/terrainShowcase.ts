import type { TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import {
  buildBlendTilePayload,
  buildEnvironmentPayload,
  buildGlobalLightingPayload,
  buildRiverPayload,
  buildStandingWaterPayload,
  buildTerrainMap,
  type SynthBlendRecord,
  type SynthLight,
} from './mapSynth';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints } from './w3dSynth';

export const SHOWCASE_CELLS = 128;
const VERTICAL_SCALE = 0.0390625;
export const SHOWCASE_LAKE = { x: 34, y: 34, radius: 16, height: 52 };
export const SHOWCASE_CLIFF = { x0: 86, x1: 90, y0: 20, y1: 70 };
export const SHOWCASE_RIVER_HEIGHT = 50;

const GRASS = 0;
const ROCK = 1;
const SAND = 2;
const CLASSES = [
  { firstTile: 0, tileCount: 4, width: 2, name: 'ShowGrass' },
  { firstTile: 4, tileCount: 4, width: 2, name: 'ShowRock' },
  { firstTile: 8, tileCount: 9, width: 3, name: 'ShowSand' },
];
const TERRAIN_FILES = ['TShowGrass.tga', 'TShowRock.tga', 'TShowSand.tga'];

const riverY = (x: number) => 96 + 6 * Math.sin(x / 10);

const getHeight = (x: number, y: number): number => {
  let height = 62 + 9 * Math.sin(x / 9) * Math.cos(y / 11);
  const lake = Math.hypot(x - SHOWCASE_LAKE.x, y - SHOWCASE_LAKE.y);

  if (lake < SHOWCASE_LAKE.radius + 4) {
    const t = Math.max(0, 1 - lake / (SHOWCASE_LAKE.radius + 4));

    height -= 38 * t * t * (3 - 2 * t);
  }

  const river = Math.abs(y - riverY(x));

  if (river < 6) {
    const t = 1 - river / 6;

    height = Math.min(height, 62 - 22 * t * t);
  }
  const peak = Math.hypot(x - SHOWCASE_LAKE.x, y - (SHOWCASE_LAKE.y + SHOWCASE_LAKE.radius + 7));

  if (peak < 7) {
    height += 80 * (1 - peak / 7);
  }
  if (y >= SHOWCASE_CLIFF.y0 && y <= SHOWCASE_CLIFF.y1) {
    height += 70 * Math.min(Math.max((x - 87) / 2, 0), 1);
  }
  return height;
};

const getClass = (x: number, y: number): number => {
  const lake = Math.hypot(x + 0.5 - SHOWCASE_LAKE.x, y + 0.5 - SHOWCASE_LAKE.y);

  if (x >= SHOWCASE_CLIFF.x0 && y >= SHOWCASE_CLIFF.y0 && y <= SHOWCASE_CLIFF.y1) {
    return ROCK;
  }
  if (lake < SHOWCASE_LAKE.radius + 2 || Math.abs(y + 0.5 - riverY(x + 0.5)) < 4) {
    return SAND;
  }
  return GRASS;
};

const getTileValue = (textureClass: number, x: number, y: number): number => {
  const entry = CLASSES[textureClass];
  const tile = entry.firstTile + (((x >> 1) + 3 * (y >> 1)) % entry.tileCount);

  return tile * 4 + (x & 1) + ((y & 1) << 1);
};

interface Image {
  width: number;
  height: number;
  pixels: Uint8Array;
}

const createImage = (width: number, height: number, paint: (x: number, y: number) => number[]): Image => {
  const pixels = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.set(paint(x, y).map((value) => Math.max(0, Math.min(255, Math.round(value)))), (y * width + x) * 4);
    }
  }
  return { width, height, pixels };
};

export const encodeTga = ({ width, height, pixels }: Image): Uint8Array => {
  const out = new Uint8Array(18 + width * height * 4);

  out[2] = 2;
  out[12] = width & 255;
  out[13] = width >> 8;
  out[14] = height & 255;
  out[15] = height >> 8;
  out[16] = 32;
  out[17] = 0x28;
  for (let at = 0; at < width * height; at++) {
    out[18 + at * 4] = pixels[at * 4 + 2];
    out[18 + at * 4 + 1] = pixels[at * 4 + 1];
    out[18 + at * 4 + 2] = pixels[at * 4];
    out[18 + at * 4 + 3] = pixels[at * 4 + 3];
  }
  return out;
};

const DIGITS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];

const isOnNumber = (text: string, left: number, top: number, scale: number, x: number, y: number): boolean => {
  const column = Math.floor((x - left) / scale);
  const row = Math.floor((y - top) / scale);
  const digit = Math.floor(column / 4);

  return (
    row >= 0 && row < 5 && column >= 0 && digit < text.length && column % 4 < 3 &&
    DIGITS[Number(text[digit])][row * 3 + (column % 4)] === '1'
  );
};

const isOnArrow = (cx: number, cy: number, size: number, x: number, y: number): boolean => {
  const dx = x - cx;
  const dy = y - cy;

  return (Math.abs(dx) <= size * 0.08 && dy > -size * 0.1 && dy < size * 0.45) ||
    (dy <= -size * 0.1 && dy > -size * 0.45 && Math.abs(dx) <= (dy + size * 0.45) * 0.8);
};

const drawClassTexture = (tilesAcross: number, tileCount: number, colour: number[]): Image => {
  const tile = 64;
  const rows = Math.ceil(tileCount / tilesAcross);

  return createImage(tilesAcross * tile, rows * tile, (x, y) => {
    const local = [x % tile, y % tile];
    const index = Math.floor(y / tile) * tilesAcross + Math.floor(x / tile);
    const shade = 0.85 + 0.15 * ((index % 3) / 2);
    let rgb = colour.map((value) => value * shade);

    if (local[0] % 8 === 0 || local[1] % 8 === 0) {
      rgb = rgb.map((value) => value * 0.8);
    }
    if (local[0] === 32 || local[1] === 32) {
      rgb = rgb.map((value) => value * 0.6);
    }
    if (local[0] < 2 || local[1] < 2 || local[0] > tile - 3 || local[1] > tile - 3) {
      rgb = [30, 30, 30];
    }
    if (isOnArrow(16, 16, 28, local[0], local[1])) {
      rgb = [250, 250, 250];
    }
    if (isOnNumber(String(index), 36, 38, 3, local[0], local[1])) {
      rgb = [200, 20, 20];
    }
    return [...rgb, 128];
  });
};

const drawBumps = (size: number): Image =>
  createImage(size, size, (x, y) => {
    const u = ((x % 16) - 8) / 8;
    const v = ((y % 16) - 8) / 8;
    const inside = u * u + v * v < 1;

    return [128 + (inside ? u * 90 : 0), 128 + (inside ? -v * 90 : 0), 255, 255];
  });

const smoothNoise = (x: number, y: number, seed: number) =>
  0.5 + 0.25 * Math.sin(x * 0.11 + seed) * Math.cos(y * 0.07 - seed) + 0.25 * Math.sin((x + y) * 0.05 + seed * 2);

const buildFiles = (): Map<string, Uint8Array> => {
  const files = new Map<string, Uint8Array>();
  const add = (name: string, bytes: Uint8Array) => files.set(name.toLowerCase(), bytes);

  add('TShowGrass.tga', encodeTga(drawClassTexture(2, 4, [70, 150, 60])));
  add('TShowRock.tga', encodeTga(drawClassTexture(2, 4, [140, 130, 120])));
  add('TShowRock_nrm.tga', encodeTga(drawBumps(128)));
  add('TShowSand.tga', encodeTga(drawClassTexture(3, 9, [210, 190, 120])));
  add('TSShowMacro.tga', encodeTga(createImage(256, 256, (x, y) => {
    const value = 200 + 55 * smoothNoise(x, y, 1);

    return [value, value, value, 255];
  })));
  add('TSShowCloud.tga', encodeTga(createImage(256, 256, (x, y) => {
    const value = 150 + 105 * Math.min(1, smoothNoise(x * 2, y * 2, 3) * 1.3);

    return [value, value, value, 255];
  })));
  add('WtrEnvShow.tga', encodeTga(createImage(128, 128, (x, y) => {
    const cloud = smoothNoise(x * 3, y * 3, 5);

    return [120 + 100 * cloud, 160 + 80 * cloud, 220, 255];
  })));
  add('WaterBumpShow.tga', encodeTga(createImage(128, 128, (x, y) => {
    const a = Math.sin((x / 128) * Math.PI * 8);
    const b = Math.cos((y / 128) * Math.PI * 6);

    return [128 + 24 * a, 128 + 24 * b, 250, 255];
  })));
  add('WaveShow.tga', encodeTga(createImage(128, 128, (x, y) =>
    (x * 7 + y * 13) % 97 === 0 ? [255, 255, 255, 255] : [16, 16, 16, 255])));
  add('SkyShow.tga', encodeTga(createImage(256, 256, (x, y) => {
    const cloud = smoothNoise(x * 2, y * 2, 7);

    return cloud > 0.6 ? [240, 240, 245, 255] : [90, 140, 210, 255];
  })));
  add('TWWaterShow.tga', encodeTga(createImage(64, 64, (x, y) => {
    const streak = (x + y * 3) % 16 < 2 ? 40 : 0;
    const arrow = isOnArrow(32, 32, 40, x, y) ? 80 : 0;

    return [60 + streak + arrow, 110 + streak + arrow, 170 + streak, 200];
  })));
  add('TWAlphaEdgeShow.tga', encodeTga(createImage(64, 64, (x) => {
    const edge = Math.min(x, 63 - x) / 12;

    return [0, 0, 0, 255 * Math.min(edge, 1)];
  })));
  add('NoiseShow.tga', encodeTga(createImage(64, 64, (x, y) => {
    const value = 255 * smoothNoise(x * 4, y * 4, 9);

    return [value, value, value, 255];
  })));
  add('SparkleShow.tga', encodeTga(createImage(64, 64, (x, y) =>
    (x * 5 + y * 11) % 31 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255])));
  add('data/ini/water.ini'.split('/').pop()!, new TextEncoder().encode(WATER_INI));
  add('wtr_Show.w3d', buildWaterModel());
  return files;
};

const WATER_INI = ['MORNING', 'AFTERNOON', 'EVENING', 'NIGHT']
  .map((name, index) =>
    [
      `WaterSet ${name}`,
      '  SkyTexture = SkyShow.tga',
      `  Vertex00Color = R:${[200, 220, 180, 90][index]} G:200 B:200`,
      `  UScrollPerMS = ${index === 3 ? 0 : 0.002}`,
      '  SkyTexelsPerUnit = 0.8',
      'End',
    ].join('\n'),
  )
  .concat(['WaterTransparency', '  TransparentWaterDepth = 3.0', '  TransparentWaterMinOpacity = 1.0', 'End'])
  .join('\n');

export const buildWaterModel = (): Uint8Array => {
  const property = (type: number, name: string, value: Uint8Array) =>
    buildChunk(0x053, concatBytes(encodeUints(type, name.length + 1), encodeName(name, name.length + 1), value));
  const text = (value: string) => concatBytes(encodeUints(value.length + 1), encodeName(value, value.length + 1));
  const header = new Uint8Array(37);

  header[0] = 1;
  header.set(encodeName('WaterShader.FX', 32), 1);

  const material = buildChunk(
    0x051,
    concatBytes(
      buildChunk(0x052, header),
      property(1, 'WaterEnvTexture', text('WtrEnvShow.tga')),
      property(1, 'WaterBumpTexture', text('WaterBumpShow.tga')),
      property(1, 'WaveTexture', text('WaveShow.tga')),
      property(2, 'ReflectionStrength', encodeFloats(0.6)),
      property(2, 'WindSpeed', encodeFloats(0.01)),
      property(2, 'WindAngle', encodeFloats(0.8)),
      property(2, 'WaveAngle', encodeFloats(0.6)),
      property(2, 'BumpSpeed', encodeFloats(0.01)),
      property(2, 'WaveSpeed', encodeFloats(0.005)),
      property(3, 'BumpUVScale', encodeFloats(6, 6)),
      property(3, 'WaveUVScale', encodeFloats(3, 3)),
      property(5, 'EnvUVScale', encodeFloats(2, 2, 0, 0)),
      property(5, 'MaterialColorDiffuse', encodeFloats(0.3, 0.5, 0.6, 0.8)),
    ),
    true,
  );

  return buildChunk(0x000, buildChunk(0x050, material, true), true);
};

export const SHOWCASE_LIGHTS: SynthLight[][] = [
  [
    { ambient: [0.16, 0.14, 0.13], color: [0.45, 0.38, 0.3], direction: [-0.75, -0.2, -0.45] },
    { ambient: [0.02, 0.02, 0.03], color: [0.08, 0.09, 0.12], direction: [0.6, 0.3, -0.5] },
    { ambient: [0, 0, 0], color: [0, 0, 0], direction: [0, 0, -1] },
  ],
  [
    { ambient: [0.18, 0.18, 0.18], color: [0.5, 0.5, 0.46], direction: [0.4, 0.5, -0.75] },
    { ambient: [0.02, 0.02, 0.02], color: [0.1, 0.1, 0.12], direction: [-0.5, -0.4, -0.6] },
    { ambient: [0, 0, 0], color: [0.05, 0.05, 0.05], direction: [0, 0.8, -0.6] },
  ],
  [
    { ambient: [0.13, 0.09, 0.1], color: [0.55, 0.3, 0.15], direction: [0.8, 0.15, -0.35] },
    { ambient: [0.02, 0.02, 0.04], color: [0.06, 0.06, 0.12], direction: [-0.6, -0.3, -0.5] },
    { ambient: [0, 0, 0], color: [0, 0, 0], direction: [0, 0, -1] },
  ],
  [
    { ambient: [0.04, 0.05, 0.09], color: [0.12, 0.15, 0.26], direction: [0.3, -0.4, -0.8] },
    { ambient: [0.01, 0.01, 0.02], color: [0.03, 0.03, 0.06], direction: [-0.3, 0.4, -0.8] },
    { ambient: [0, 0, 0], color: [0, 0, 0], direction: [0, 0, -1] },
  ],
];

export interface TerrainShowcase {
  bytes: Uint8Array;
  sources: TerrainTextureSources;
}

export const buildTerrainShowcase = (): TerrainShowcase => {
  const size = SHOWCASE_CELLS + 1;
  const samples: number[] = [];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      samples.push(Math.round(getHeight(x, y) / VERTICAL_SCALE));
    }
  }

  const tiles: number[] = [];
  const blends: number[] = [];
  const extraBlends: number[] = [];
  const cliffs: number[] = [];
  const blendRecords: SynthBlendRecord[] = [];
  const cliffRecords: { tile: number; uvs: number[] }[] = [];
  const recordOf = (record: SynthBlendRecord) => {
    const key = JSON.stringify(record);
    const found = blendRecords.findIndex((each) => JSON.stringify(each) === key);

    if (found >= 0) {
      return found + 1;
    }
    blendRecords.push(record);
    return blendRecords.length;
  };
  const rank = [0, 2, 1];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const own = getClass(x, y);
      const overlays: SynthBlendRecord[] = [];

      for (const [dx, dy, flags] of [
        [1, 0, { horizontal: true }],
        [-1, 0, { horizontal: true, inverted: true }],
        [0, 1, { vertical: true }],
        [0, -1, { vertical: true, inverted: true }],
      ] as const) {
        const other = getClass(x + dx, y + dy);

        if (rank[other] > rank[own] && overlays.length < 2) {
          overlays.push({ tile: getTileValue(other, x, y), ...flags });
        }
      }
      tiles.push(getTileValue(own, x, y));
      blends.push(overlays[0] ? recordOf(overlays[0]) : 0);
      extraBlends.push(overlays[1] ? recordOf(overlays[1]) : 0);

      const isWall =
        x >= SHOWCASE_CLIFF.x0 && x < SHOWCASE_CLIFF.x1 && y >= SHOWCASE_CLIFF.y0 && y < SHOWCASE_CLIFF.y1;

      if (isWall) {
        const corner = (cx: number, cy: number) => [-cy * 0.25, -getHeight(cx, cy) / 40];

        cliffRecords.push({
          tile: getTileValue(ROCK, x, y),
          uvs: [...corner(x, y), ...corner(x + 1, y), ...corner(x + 1, y + 1), ...corner(x, y + 1)],
        });
        cliffs.push(cliffRecords.length);
      } else {
        cliffs.push(0);
      }
    }
  }

  const cell = 10;
  const lakePoints: [number, number][] = Array.from({ length: 14 }, (_, at) => {
    const angle = (at / 14) * Math.PI * 2;
    const radius = (SHOWCASE_LAKE.radius + 1 + 2 * Math.sin(angle * 3)) * cell;

    return [SHOWCASE_LAKE.x * cell + Math.cos(angle) * radius, SHOWCASE_LAKE.y * cell + Math.sin(angle) * radius];
  });
  const riverLines: [[number, number], [number, number]][] = [];

  for (let x = -2; x <= SHOWCASE_CELLS + 2; x += 3) {
    const y = riverY(x);
    const slope = (riverY(x + 0.5) - riverY(x - 0.5));
    const length = Math.hypot(1, slope);
    const [nx, ny] = [-slope / length, 1 / length];

    riverLines.push([
      [(x - nx * 2.6) * cell, (y - ny * 2.6) * cell],
      [(x + nx * 2.6) * cell, (y + ny * 2.6) * cell],
    ]);
  }

  const bytes = buildTerrainMap(size, size, samples, [
    {
      name: 'BlendTileData',
      version: 18,
      payload: buildBlendTilePayload(18, {
        width: size,
        height: size,
        tiles,
        blends,
        extraBlends,
        cliffs,
        classes: CLASSES,
        blendRecords,
        cliffRecords,
      }),
    },
    {
      name: 'StandingWaterAreas',
      version: 2,
      payload: buildStandingWaterPayload([
        { name: 'Lake', height: SHOWCASE_LAKE.height, points: lakePoints, fxShader: 'wtr_Show.w3d', bumpTexture: 'WaterBumpShow.tga' },
      ]),
    },
    {
      name: 'RiverAreas',
      version: 2,
      payload: buildRiverPayload([
        {
          name: 'River',
          height: SHOWCASE_RIVER_HEIGHT,
          lines: riverLines,
          textures: ['TWWaterShow.tga', 'NoiseShow.tga', 'TWAlphaEdgeShow.tga', 'SparkleShow.tga'],
          color: [200, 220, 240],
          alpha: 0.85,
          uvScrollSpeed: 0.5,
        },
      ]),
    },
    {
      name: 'GlobalLighting',
      version: 8,
      payload: buildGlobalLightingPayload(2, SHOWCASE_LIGHTS, 8, 2, [0.9, 0.8, 0.7], SHOWCASE_LIGHTS),
    },
    {
      name: 'EnvironmentData',
      version: 3,
      payload: buildEnvironmentPayload({ maxAlphaDepth: 20, deepAlpha: 0.85, macro: 'TSShowMacro.tga', cloud: 'TSShowCloud.tga' }),
    },
  ]);
  const files = buildFiles();

  return {
    bytes,
    sources: {
      readTerrainBlock: async (name) => {
        const index = CLASSES.findIndex((entry) => entry.name.toLowerCase() === name.toLowerCase());

        return index < 0 ? undefined : [`  Texture = ${TERRAIN_FILES[index]}`, '  Class = Showcase'];
      },
      readFile: async (path) => files.get(path.slice(path.lastIndexOf('/') + 1).toLowerCase()),
    },
  };
};
