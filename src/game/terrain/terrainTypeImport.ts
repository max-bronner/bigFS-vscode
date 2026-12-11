import type { FileEdit } from '../../core/fileEdits';
import { l10n } from '../../core/l10n';
import { planAppend } from '../../core/lineEdit';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { describeTextureBudgetRefusal } from '../../formats/map/mapTextureClasses';
import type { RgbaImage } from '../../formats/texture/textureTools';
import type { CopyTarget } from '../objects/planDefinitionCopy';
import { isTerrainTextureSide } from './fitTerrainTexture';
import { TERRAIN_NORMAL_MAP_SUFFIX } from './terrainTexture';

export const TERRAIN_CLASS_TYPES = ['Grass', 'Dirt', 'Rock', 'Cliff', 'Snow', 'Misc'] as const;

export type TerrainClassType = (typeof TERRAIN_CLASS_TYPES)[number];

export const IMPORTED_TERRAIN_REGION = 'Misc_Grassland';

const TERRAIN_NAME_PATTERN = /^[A-Za-z0-9_]+$/;

export const MAX_TERRAIN_NAME_LENGTH = 64;

export const MAX_IMPORTED_TEXTURES = 32;

const getStem = (fileName: string): string => {
  const name = fileName.slice(Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');

  return dot > 0 ? name.slice(0, dot) : name;
};

export const isNormalMapName = (fileName: string): boolean =>
  getStem(fileName).toLowerCase().endsWith(TERRAIN_NORMAL_MAP_SUFFIX) && getStem(fileName).length > TERRAIN_NORMAL_MAP_SUFFIX.length;

export interface ImportPair<T> {
  texture: T;
  normal?: T;
}

export const pairNormalMaps = <T extends { name: string }>(files: readonly T[]): { pairs: ImportPair<T>[]; unpaired: T[] } => {
  const normals = new Map<string, T>();

  for (const file of files) {
    if (isNormalMapName(file.name)) {
      normals.set(getStem(file.name).slice(0, -TERRAIN_NORMAL_MAP_SUFFIX.length).toLowerCase(), file);
    }
  }

  const pairs: ImportPair<T>[] = [];
  const used = new Set<T>();

  for (const file of files) {
    if (isNormalMapName(file.name)) {
      continue;
    }

    const normal = normals.get(getStem(file.name).toLowerCase());

    if (normal) {
      used.add(normal);
    }
    pairs.push(normal ? { texture: file, normal } : { texture: file });
  }
  return { pairs, unpaired: [...normals.values()].filter((normal) => !used.has(normal)) };
};

export const guessClassType = (fileName: string): TerrainClassType => {
  const stem = getStem(fileName);

  return /cliff/i.test(stem)
    ? 'Cliff'
    : /snow|ice/i.test(stem)
      ? 'Snow'
      : /rock|stone|boulder/i.test(stem)
        ? 'Rock'
        : /dirt|mud|soil|sand|earth/i.test(stem)
          ? 'Dirt'
          : /grass|meadow/i.test(stem)
            ? 'Grass'
            : 'Misc';
};

export const suggestTerrainTypeName = (fileName: string, isTaken: (name: string) => boolean): string => {
  const base =
    getStem(fileName)
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, MAX_TERRAIN_NAME_LENGTH - 3) || 'Terrain';

  if (!isTaken(base)) {
    return base;
  }

  let number = 2;

  while (isTaken(`${base}_${number}`)) {
    number += 1;
  }
  return `${base}_${number}`;
};

export const checkTerrainTypeName = (
  name: string,
  isTaken: (name: string) => boolean | string | undefined,
  others: readonly string[] = [],
): string | undefined => {
  if (!TERRAIN_NAME_PATTERN.test(name)) {
    return l10n.t('One word: letters, digits and _');
  }
  if (name.length > MAX_TERRAIN_NAME_LENGTH) {
    return l10n.t('At most {0} characters', MAX_TERRAIN_NAME_LENGTH);
  }
  if (others.some((other) => other.toLowerCase() === name.toLowerCase())) {
    return l10n.t('Another texture of this import has the name {0}', name);
  }

  const taken = isTaken(name);

  return typeof taken === 'string'
    ? l10n.t('{0} already exists in {1}', name, taken)
    : taken
      ? l10n.t('A terrain type or texture named {0} exists already', name)
      : undefined;
};

export const readTerrainClassType = (lines: readonly string[]): TerrainClassType | undefined => {
  let type: TerrainClassType | undefined;

  for (const line of lines) {
    const match = /^\s*class\s*=\s*type\s+(\w+)/i.exec(line.replace(/(;|\/\/).*$/, ''));
    const word = match?.[1].toLowerCase();

    type = TERRAIN_CLASS_TYPES.find((each) => each.toLowerCase() === word) ?? type;
  }
  return type;
};

export const getImportedTextureFile = (name: string): string => `${name}.tga`;

export const writeTerrainBlock = (name: string, classType: TerrainClassType): string[] => [
  `Terrain ${name}`,
  `  Texture = ${getImportedTextureFile(name)}`,
  `  Class = Type ${classType} NEXT Region ${IMPORTED_TERRAIN_REGION}`,
  'End',
];

export const planTerrainBlocks = (target: CopyTarget, blocks: readonly (readonly string[])[]): FileEdit => {
  const block = blocks.flatMap((lines, index) => (index ? ['', ...lines] : [...lines]));

  if (target.kind === 'append') {
    return { kind: 'edit', uri: target.uri, version: target.version, edit: planAppend(target.lines, block) };
  }

  const lines = [...target.lines];
  const { line, remove, insert } = planAppend(lines, block);

  lines.splice(line, remove, ...insert);
  while (lines.length && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return { kind: 'create', uri: target.uri, lines };
};

export const describeImportRefusal = (classes: readonly MapTextureClass[], widths: readonly number[]): string | undefined => {
  let count = classes.length;
  let tiles = classes.reduce((end, entry) => Math.max(end, entry.firstTile + entry.tileCount), 0);

  for (const width of widths) {
    const refusal = describeTextureBudgetRefusal(count, tiles, width);

    if (refusal) {
      return refusal;
    }
    count += 1;
    tiles += width * width;
  }
  return undefined;
};

export interface ImportedTerrainTexture {
  name: string;
  classType: TerrainClassType;
  image: RgbaImage;
  normal?: RgbaImage;
}

const readTextureImage = (value: unknown): RgbaImage | undefined => {
  const image = value as Partial<RgbaImage> | undefined;
  const { width, height, pixels } = image ?? {};

  return typeof width === 'number' &&
    width === height &&
    isTerrainTextureSide(width) &&
    pixels instanceof Uint8Array &&
    pixels.length === width * width * 4
    ? { width, height: width, pixels }
    : undefined;
};

export const readImportedTextures = (value: unknown): ImportedTerrainTexture[] | string => {
  if (!Array.isArray(value) || !value.length || value.length > MAX_IMPORTED_TEXTURES) {
    return l10n.t('An import brings in 1 to {0} textures', MAX_IMPORTED_TEXTURES);
  }

  const textures: ImportedTerrainTexture[] = [];

  for (const entry of value as Partial<Record<keyof ImportedTerrainTexture, unknown>>[]) {
    const name = typeof entry?.name === 'string' ? entry.name : '';
    const problem = checkTerrainTypeName(name, () => false, textures.map((each) => each.name));

    if (problem) {
      return problem;
    }

    const classType = TERRAIN_CLASS_TYPES.find((type) => type === entry.classType);
    const image = readTextureImage(entry.image);
    const normal = entry.normal === undefined ? undefined : readTextureImage(entry.normal);

    if (!classType || !image || (entry.normal !== undefined && normal?.width !== image.width)) {
      return l10n.t('{0} did not arrive as a terrain texture', name);
    }
    textures.push(normal ? { name, classType, image, normal } : { name, classType, image });
  }
  return textures;
};
