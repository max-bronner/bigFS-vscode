import type { ObjectModelSources } from '../../features/map/objectModels';
import type { RoadStyleSources } from '../../features/map/roadStyles';
import type { ToolBox } from '../../core/toolRegistry';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import type { ObjectView } from '../../webview/map/protocol';
import { SHOWCASE_CELLS, SHOWCASE_LAKE, encodeTga } from './terrainShowcase';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints } from './w3dSynth';

export interface SynthPart {
  name: string;
  positions: number[];
  normals: number[];
  uvs: number[];
  triangles: number[];
  texture: string;
  alphaTest?: boolean;
  twoSided?: boolean;
  bone?: number;
}

export interface SynthBone {
  name: string;
  parent: number;
  translation: [number, number, number];
}

const MESH_FLAG_TWO_SIDED = 0x00002000;

const buildMesh = (container: string, part: SynthPart): Uint8Array => {
  const header = new Uint8Array(116);
  const view = new DataView(header.buffer);

  view.setUint32(4, part.twoSided ? MESH_FLAG_TWO_SIDED : 0, true);
  header.set(encodeName(part.name, 16), 8);
  header.set(encodeName(container, 16), 24);
  view.setUint32(40, part.triangles.length / 3, true);
  view.setUint32(44, part.positions.length / 3, true);

  const triangles: Uint8Array[] = [];

  for (let at = 0; at < part.triangles.length; at += 3) {
    triangles.push(concatBytes(encodeUints(part.triangles[at], part.triangles[at + 1], part.triangles[at + 2], 0), encodeFloats(0, 0, 1, 0)));
  }

  const info = new Uint8Array(32);
  const infoView = new DataView(info.buffer);

  info.set([255, 255, 255, 0, 255, 255, 255, 0], 4);
  infoView.setFloat32(24, 1, true);

  const shader = new Uint8Array(16);

  shader[0] = 3;
  shader[1] = 1;
  shader[3] = 0;
  shader[5] = 1;
  shader[7] = 1;
  shader[8] = 1;
  shader[12] = part.alphaTest ? 1 : 0;

  return buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, header),
      buildChunk(0x002, encodeFloats(...part.positions)),
      buildChunk(0x003, encodeFloats(...part.normals)),
      buildChunk(0x020, concatBytes(...triangles)),
      buildChunk(0x029, shader),
      buildChunk(0x02a, buildChunk(0x02b, buildChunk(0x02d, info), true), true),
      buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, encodeName(part.texture, part.texture.length + 1)), true), true),
      buildChunk(
        0x038,
        concatBytes(
          buildChunk(0x039, encodeUints(0)),
          buildChunk(0x03a, encodeUints(0)),
          buildChunk(0x048, concatBytes(buildChunk(0x049, encodeUints(0)), buildChunk(0x04a, encodeFloats(...part.uvs))), true),
        ),
        true,
      ),
    ),
    true,
  );
};

const encodePivot = (name: string, parent: number, translation: number[]) =>
  concatBytes(encodeName(name, 16), encodeUints(parent), encodeFloats(...translation, 0, 0, 0, 0, 0, 0, 1));

export const buildSynthModel = (container: string, parts: readonly SynthPart[], bones: readonly SynthBone[] = []): Uint8Array => {
  const skeleton = `${container}_SKL`;
  const pivots = [encodePivot('ROOTTRANSFORM', 0xffffffff, [0, 0, 0]), ...bones.map((bone) => encodePivot(bone.name, bone.parent, bone.translation))];
  const hierarchy = buildChunk(
    0x100,
    concatBytes(
      buildChunk(0x101, concatBytes(encodeUints(0), encodeName(skeleton, 16), encodeUints(pivots.length), encodeFloats(0, 0, 0))),
      buildChunk(0x102, concatBytes(...pivots)),
    ),
    true,
  );
  const hlod = buildChunk(
    0x700,
    concatBytes(
      buildChunk(0x701, concatBytes(encodeUints(0, 1), encodeName(container, 16), encodeName(skeleton, 16))),
      buildChunk(
        0x702,
        concatBytes(
          buildChunk(0x703, concatBytes(encodeUints(parts.length), encodeFloats(0))),
          ...parts.map((part) => buildChunk(0x704, concatBytes(encodeUints(part.bone ?? 0), encodeName(`${container}.${part.name}`, 32)))),
        ),
        true,
      ),
    ),
    true,
  );

  return concatBytes(...parts.map((part) => buildMesh(container, part)), hierarchy, hlod);
};

export const buildBox = (name: string, min: number[], max: number[], texture: string, extra: Partial<SynthPart> = {}): SynthPart => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const triangles: number[] = [];
  const corner = (mask: number) => [mask & 1 ? max[0] : min[0], mask & 2 ? max[1] : min[1], mask & 4 ? max[2] : min[2]];
  const faces: [number[], number[]][] = [
    [[1, 3, 7, 5], [1, 0, 0]],
    [[2, 0, 4, 6], [-1, 0, 0]],
    [[3, 2, 6, 7], [0, 1, 0]],
    [[0, 1, 5, 4], [0, -1, 0]],
    [[4, 5, 7, 6], [0, 0, 1]],
    [[2, 3, 1, 0], [0, 0, -1]],
  ];

  for (const [corners, normal] of faces) {
    const base = positions.length / 3;

    corners.forEach((mask, at) => {
      positions.push(...corner(mask));
      normals.push(...normal);
      uvs.push(at === 1 || at === 2 ? 1 : 0, at >= 2 ? 1 : 0);
    });
    triangles.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { name, positions, normals, uvs, triangles, texture, ...extra };
};

const buildPyramid = (name: string, half: number, height: number, texture: string, bone: number): SynthPart => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const triangles: number[] = [];
  const base = [[half, -half], [half, half], [-half, half], [-half, -half]];

  for (let side = 0; side < 4; side++) {
    const [ax, ay] = base[side];
    const [bx, by] = base[(side + 1) % 4];
    const mid = [(ax + bx) / 2, (ay + by) / 2];
    const length = Math.hypot(mid[0], mid[1], 0);
    const normal = [mid[0] * height, mid[1] * height, length * length].map((value, _, all) => value / Math.hypot(...all));
    const start = positions.length / 3;

    positions.push(ax, ay, 0, bx, by, 0, 0, 0, height);
    normals.push(...normal, ...normal, ...normal);
    uvs.push(0, 0, 1, 0, 0.5, 1);
    triangles.push(start, start + 1, start + 2);
  }
  return { name, positions, normals, uvs, triangles, texture, bone };
};

const buildPrism = (name: string, radius: number, z0: number, z1: number, sides: number, texture: string): SynthPart => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const triangles: number[] = [];

  for (let side = 0; side <= sides; side++) {
    const angle = (side / sides) * Math.PI * 2;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];

    positions.push(c * radius, s * radius, z0, c * radius, s * radius, z1);
    normals.push(c, s, 0, c, s, 0);
    uvs.push(side / sides, 0, side / sides, 1);
    if (side < sides) {
      const at = side * 2;

      triangles.push(at, at + 2, at + 3, at, at + 3, at + 1);
    }
  }
  return { name, positions, normals, uvs, triangles, texture };
};

const buildCrown = (name: string, radius: number, z0: number, z1: number, texture: string): SynthPart => {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const triangles: number[] = [];

  for (let blade = 0; blade < 3; blade++) {
    const angle = (blade / 3) * Math.PI;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const start = positions.length / 3;

    positions.push(-c * radius, -s * radius, z0, c * radius, s * radius, z0, c * radius, s * radius, z1, -c * radius, -s * radius, z1);
    for (let corner = 0; corner < 4; corner++) {
      normals.push(-s, c, 0);
    }
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    triangles.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  return { name, positions, normals, uvs, triangles, texture, alphaTest: true, twoSided: true };
};

interface Image {
  width: number;
  height: number;
  pixels: Uint8Array;
}

const paint = (width: number, height: number, colour: (x: number, y: number) => number[]): Image => {
  const pixels = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.set(colour(x, y).map((value) => Math.max(0, Math.min(255, Math.round(value)))), (y * width + x) * 4);
    }
  }
  return { width, height, pixels };
};

const drawRoadAtlas = (): Image =>
  paint(256, 256, (x, y) => {
    const u = x / 256;
    const v = y / 256;
    const asphalt = [70, 66, 62];
    const line = [235, 225, 120];

    if (v < 170 / 512) {
      const across = Math.abs(v - 85 / 512) / (85 / 512);
      const edge = across > 0.86 ? 255 * Math.max(0, (1 - across) / 0.14) : 255;
      const centre = across < 0.06 && (x % 32) < 18;
      const kerb = across > 0.78 && across < 0.86;

      return [...(centre ? line : kerb ? [200, 200, 200] : asphalt), edge];
    }
    if (u > 340 / 512) {
      const cy = v < 340 / 512 ? 255 / 512 : 425 / 512;
      const near = Math.max(Math.abs(u - 425 / 512), Math.abs(v - cy)) / (85 / 512);

      return [...(near < 0.08 ? [180, 60, 60] : asphalt), near > 1 ? 0 : 255];
    }
    if (v > 340 / 512) {
      const fade = Math.max(0, Math.min(1, (u - 40 / 512) / (130 / 512)));

      return [...asphalt, 255 * fade];
    }
    return [0, 0, 0, 0];
  });

const DEFINITIONS: Record<string, string[]> = {
  ShowTower: [
    'Object ShowTower',
    '  Draw = W3DModelDraw ModuleTag_Body',
    '    DefaultModelConditionState',
    '      Model = ShowTower',
    '    End',
    '  End',
    '  Draw = W3DFloorDraw ModuleTag_Floor',
    '    ModelName = ShowTowerBib',
    '  End',
    'End',
  ],
  ShowPine: ['Object ShowPine', '  Draw = W3DTreeDraw ModuleTag_Tree', '    ModelName = ShowPine', '  End', 'End'],
  ShowCrate: [
    'Object ShowCrate',
    '  Draw = W3DModelDraw ModuleTag_Body',
    '    DefaultModelConditionState',
    '      Model = ShowCrate',
    '    End',
    '  End',
    'End',
  ],
  ShowSpawnPoint: ['Object ShowSpawnPoint', '  KindOf = IMMOBILE', 'End'],
  ShowMissingModel: [
    'Object ShowMissingModel',
    '  Draw = W3DModelDraw ModuleTag_Body',
    '    DefaultModelConditionState',
    '      Model = ShowNoSuchFile',
    '    End',
    '  End',
    'End',
  ],
};

const ROADS: Record<string, string[]> = {
  ShowRoad: ['Road ShowRoad', '  Texture = ShowRoad.tga', '  RoadWidth = 34', '  RoadWidthInTexture = 0.9', 'End'],
};

export const buildObjectFiles = (): Map<string, Uint8Array> => {
  const files = new Map<string, Uint8Array>();
  const add = (name: string, bytes: Uint8Array) => files.set(name.toLowerCase(), bytes);

  add('ShowTower.w3d', buildSynthModel(
    'ShowTower',
    [
      buildBox('BODY', [-12, -12, 0], [12, 12, 30], 'ShowStone.tga'),
      buildBox('DOOR', [12, -4, 0], [13.2, 4, 11], 'ShowDoor.tga'),
      buildBox('BAND', [-12.6, -12.6, 18], [12.6, 12.6, 22], 'ShowBanner.tga'),
      buildPyramid('ROOF', 15, 16, 'ShowRoof.tga', 1),
    ],
    [{ name: 'ROOF', parent: 0, translation: [0, 0, 30] }],
  ));
  add('ShowTowerBib.w3d', buildSynthModel('ShowTowerBib', [buildBox('BIB', [-20, -20, -0.5], [20, 20, 0.6], 'ShowPaving.tga')]));
  add('ShowPine.w3d', buildSynthModel('ShowPine', [
    buildPrism('TRUNK', 1.6, 0, 14, 6, 'ShowBark.tga'),
    buildCrown('CROWN', 9, 6, 34, 'ShowNeedles.tga'),
  ]));
  add('ShowCrate.w3d', buildSynthModel('ShowCrate', [buildBox('CRATE', [-4, -4, 0], [4, 4, 8], 'ShowCrate.tga')]));

  add('ShowStone.tga', encodeTga(paint(64, 64, (x, y) => {
    const mortar = y % 16 < 2 || (x + (Math.floor(y / 16) % 2) * 8) % 16 < 2;

    return mortar ? [110, 105, 100, 255] : [172 + (x % 5) * 3, 168, 158, 255];
  })));
  add('ShowRoof.tga', encodeTga(paint(64, 64, (x, y) => (y % 8 < 2 ? [120, 20, 18, 255] : [196, 40 + (x % 7) * 2, 30, 255]))));
  add('ShowDoor.tga', encodeTga(paint(32, 32, (x) => (x % 8 < 1 ? [40, 25, 10, 255] : [92, 58, 28, 255]))));
  add('ShowBanner.tga', encodeTga(paint(64, 16, () => [230, 230, 220, 255])));
  add('ShowBanner_HC.tga', encodeTga(paint(64, 16, (x) => [255, 0, 0, x % 16 < 12 ? 255 : 0])));
  add('housecolor.ini', new TextEncoder().encode('HouseColor\n  BaseTexture = ShowBanner.tga\n  HouseTexture = ShowBanner_HC.tga\nEnd\n'));
  add('ShowPaving.tga', encodeTga(paint(64, 64, (x, y) => (x % 16 < 1 || y % 16 < 1 ? [90, 88, 80, 255] : [150, 146, 134, 255]))));
  add('ShowBark.tga', encodeTga(paint(32, 32, (x) => [96 + (x % 4) * 8, 66, 40, 255])));
  add('ShowNeedles.tga', encodeTga(paint(64, 64, (x, y) => {
    const half = 32 * (y / 64);
    const inside = Math.abs(x - 32) < half;
    const hole = (x * 7 + y * 3) % 11 < 2;

    return [36 + ((x + y) % 9) * 4, 96 + (y % 13) * 3, 40, inside && !hole ? 255 : 0];
  })));
  add('ShowCrate.tga', encodeTga(paint(32, 32, (x, y) => (x < 2 || y < 2 || x > 29 || y > 29 || Math.abs(x - y) < 2 ? [92, 60, 26, 255] : [176, 128, 70, 255]))));
  add('ShowRoad.tga', encodeTga(drawRoadAtlas()));
  return files;
};

const place = (index: number, template: string, x: number, y: number, angle = 0, flags = 0, properties: ObjectView['properties'] = []): ObjectView => ({
  index,
  x,
  y,
  z: 0,
  angle,
  flags,
  template,
  properties,
});

const CELL = 10;

export const buildShowcasePlacements = (): ObjectView[] => {
  const objects: ObjectView[] = [];
  const add = (template: string, x: number, y: number, angle = 0, flags = 0, properties: ObjectView['properties'] = []) =>
    objects.push(place(objects.length, template, x, y, angle, flags, properties));
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  for (let at = 0; at < 12; at++) {
    const x = 560 + (at % 4) * 70;
    const y = 160 + Math.floor(at / 4) * 70;

    add('ShowTower', x, y, (at * Math.PI) / 6, 0, [{ key: 'originalOwner', value: { type: 'string', value: at % 2 ? 'teamPlayer_2' : 'teamPlayer_1' } }]);
  }
  for (let at = 0; at < 260; at++) {
    const x = 120 + random() * 1000;
    const y = 1060 + random() * 180;

    add('ShowPine', x, y, random() * Math.PI * 2);
  }
  for (let at = 0; at < 14; at++) {
    const angle = (at / 14) * Math.PI * 2;
    const radius = (SHOWCASE_LAKE.radius + 3.5) * CELL;

    add(at % 4 ? 'ShowPine' : 'ShowTower', SHOWCASE_LAKE.x * CELL + Math.cos(angle) * radius, SHOWCASE_LAKE.y * CELL + Math.sin(angle) * radius, angle);
  }
  for (let at = 0; at < 60; at++) {
    add('ShowCrate', 600 + random() * 500, 560 + random() * 300, random() * Math.PI * 2, 0, at % 2 ? [{ key: 'alignToTerrain', value: { type: 'bool', value: true } }] : []);
  }
  add('ShowSpawnPoint', 900, 300);
  add('ShowMissingModel', 940, 300);
  add('ShowUndeclared', 980, 300);
  add('ShowRoad', 1020, 300);

  const road = (points: [number, number][], capped = false) => {
    for (let at = 0; at + 1 < points.length; at++) {
      const start = at === 0 && capped ? 0x80 : 0;
      const end = at + 2 === points.length && capped ? 0x80 : 0;

      add('ShowRoad', points[at][0], points[at][1], 0, 0x2 | start);
      add('ShowRoad', points[at + 1][0], points[at + 1][1], 0, 0x4 | end);
    }
  };
  const west: [number, number][] = [[60, 720], [220, 740], [360, 700], [470, 760], [560, 760]];

  road(west, true);
  road([[560, 760], [700, 760]]);
  road([[560, 760], [560, 900]], true);
  road([[700, 760], [840, 760]]);
  road([[700, 760], [700, 620]]);
  road([[700, 760], [700, 900]], true);
  road([[840, 760], [980, 700], [1120, 720]], true);
  return objects;
};

export const SHOWCASE_SIDES: ObjectView['properties'][] = [
  [{ key: 'playerName', value: { type: 'string', value: 'Player_1' } }, { key: 'playerColor', value: { type: 'int', value: 0xff2060e0 | 0 } }],
  [{ key: 'playerName', value: { type: 'string', value: 'Player_2' } }, { key: 'playerColor', value: { type: 'int', value: 0xffd02020 | 0 } }],
];
export const SHOWCASE_TEAMS: ObjectView['properties'][] = [
  [{ key: 'teamName', value: { type: 'string', value: 'teamPlayer_1' } }, { key: 'teamOwner', value: { type: 'string', value: 'Player_1' } }],
  [{ key: 'teamName', value: { type: 'string', value: 'teamPlayer_2' } }, { key: 'teamOwner', value: { type: 'string', value: 'Player_2' } }],
];

export const createShowcaseObjectSources = (schema: SageIniSchema, tools: ToolBox, files = buildObjectFiles()): ObjectModelSources => {
  const definitions = new Map(Object.entries(DEFINITIONS).map(([name, lines]) => [name.toLowerCase(), lines]));
  const roads = new Map(Object.entries(ROADS).map(([name, lines]) => [name.toLowerCase(), lines]));

  return {
    readObject: async (name) => definitions.get(name.toLowerCase()),
    findOtherKind: (name) => (roads.has(name.toLowerCase()) ? 'road' : undefined),
    readFile: async (path) => files.get(path.split(/[\\/]/).pop()!.toLowerCase()),
    getSchema: async () => schema,
    tools,
  };
};

export const createShowcaseRoadSources = (schema: SageIniSchema): RoadStyleSources => {
  const roads = new Map(Object.entries(ROADS).map(([name, lines]) => [name.toLowerCase(), lines]));

  return {
    readRoadBlock: async (name) => roads.get(name.toLowerCase()),
    getSchema: async () => schema,
  };
};

export const SHOWCASE_EXTENT = SHOWCASE_CELLS * CELL;
