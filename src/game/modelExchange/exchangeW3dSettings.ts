import { l10n } from '../../core/l10n';
import type { W3dMeshTablesEdit } from '../../formats/w3d/editW3dMeshTables';
import { FX_PROPERTY_TYPES } from '../../formats/w3d/readW3dMeshTables';
import type { W3dFxProperty, W3dFxPropertyType, W3dMeshTables, W3dShaderEntry } from '../../formats/w3d/readW3dMeshTables';
import type { Rgb } from '../../formats/w3d/w3dMaterialChunks';
import { COLLISION_TYPES } from '../../formats/w3d/w3dMeshProperties';
import type { CollisionType } from '../../formats/w3d/w3dMeshProperties';
import { createUvMapper, UV_MAPPER } from '../../formats/w3d/w3dUvMapper';
import type { W3dUvMapper } from '../../formats/w3d/w3dUvMapper';
import { listMapperArguments } from '../../formats/w3d/writeUvMapper';

export interface SidecarMapper {
  type: string;
  args: Record<string, number>;
}

export interface VertexMaterialSettings {
  ambient: Rgb;
  diffuse: Rgb;
  specular: Rgb;
  emissive: Rgb;
  shininess: number;
  opacity: number;
  translucency: number;
  useDepthCue: boolean;
  argbEmissiveOnly: boolean;
  copySpecularToDiffuse: boolean;
  depthCueToAlpha: boolean;
}

export type ShaderSettings = Omit<W3dShaderEntry, 'preset'>;

export interface TextureSettings {
  name: string;
  publish: boolean;
  noLod: boolean;
  clampU: boolean;
  clampV: boolean;
  alphaBitmap: boolean;
  animation: number;
  frameCount: number;
  frameRate: number;
}

export interface StageSettings {
  texture?: TextureSettings;
  mapper: SidecarMapper | null;
}

export interface FxSettings {
  shader: string;
  technique: number;
  properties: W3dFxProperty[];
}

export interface PassSettings {
  vertexMaterial?: VertexMaterialSettings;
  shader?: ShaderSettings;
  stages: StageSettings[];
  fx?: FxSettings;
}

export interface MaterialSettings {
  passes: PassSettings[];
}

export interface PassTables {
  vertexMaterials: number[];
  shader?: number;
  fx?: number;
  textures: (number | undefined)[];
}

export type GeometryType = 'normal' | 'cameraAligned' | 'skin' | 'shadow' | 'aabox' | 'obbox' | 'cameraOriented' | 'cameraZOriented';

export interface MeshSettings {
  geometry: GeometryType;
  hidden: boolean;
  twoSided: boolean;
  castShadow: boolean;
  shatterable: boolean;
  nPatchable: boolean;
  collision: CollisionType[];
  sortLevel: number;
  userText: string;
}

export interface SettingsEdit {
  tables: W3dMeshTablesEdit;
  mappers: MapperEdit[];
  changes: string[];
}

export interface MapperEdit {
  vertexMaterials: number[];
  stage: 0 | 1;
  mapper: W3dUvMapper;
  changed: (keyof W3dUvMapper)[];
}

export const MATERIAL_SETTINGS_PROPERTY = 'bigfs_w3d';
export const MESH_SETTINGS_PROPERTY = 'bigfs_w3d_mesh';

const GEOMETRY_TYPES: GeometryType[] = ['normal', 'cameraAligned', 'skin', 'shadow', 'aabox', 'obbox', 'cameraOriented', 'cameraZOriented'];
const GEOMETRY_TYPE_MASK = 0x00ff0000;
const SWITCHABLE_GEOMETRY = new Set<GeometryType>(['normal', 'cameraAligned', 'cameraOriented', 'cameraZOriented']);
const MESH_FLAG = { hidden: 0x1000, twoSided: 0x2000, castShadow: 0x8000, shatterable: 0x10000000, nPatchable: 0x20000000 } as const;
const COLLISION_MASK = COLLISION_TYPES.reduce((mask, { bit }) => mask | bit, 0);
const VERTEX_FLAG = { useDepthCue: 1, argbEmissiveOnly: 2, copySpecularToDiffuse: 4, depthCueToAlpha: 8 } as const;
const TEXTURE_FLAG = { publish: 0x1, noLod: 0x4, clampU: 0x8, clampV: 0x10, alphaBitmap: 0x20 } as const;
const TEXTURE_FLAG_MASK = Object.values(TEXTURE_FLAG).reduce((mask, bit) => mask | bit, 0);
const SHADER_FIELDS: (keyof ShaderSettings)[] = [
  'depthCompare',
  'depthMask',
  'colorMask',
  'destBlend',
  'fogFunc',
  'primaryGradient',
  'secondaryGradient',
  'srcBlend',
  'texturing',
  'detailColor',
  'detailAlpha',
  'alphaTest',
  'postDetailColor',
  'postDetailAlpha',
];
const COLOUR_FIELDS = ['ambient', 'diffuse', 'specular', 'emissive'] as const;
const FLOAT_FIELDS = ['shininess', 'opacity', 'translucency'] as const;
const MAX_SETTINGS_TEXT = 256 * 1024;
const MAX_PASSES = 4;
const MAX_STAGES = 2;
const MAX_FX_PROPERTIES = 64;
const MAX_TEXT = 256;
const MAX_USER_TEXT = 4096;
const NAME_OF_MAPPER = new Map<number, string>(Object.entries(UV_MAPPER).map(([name, type]) => [type, name]));
const MAPPER_OF_NAME = new Map<string, number>(Object.entries(UV_MAPPER).map(([name, type]) => [name, type]));

export const getMapperName = (type: number): string => NAME_OF_MAPPER.get(type) ?? `TYPE_${type}`;

export const readMapperName = (text: string): number | undefined => {
  const name = text.trim().toUpperCase().replace(/[\s-]+/g, '_');
  const known = MAPPER_OF_NAME.get(name);

  if (known !== undefined) {
    return known;
  }
  const number = /^(?:TYPE_)?(\d{1,3})$/.exec(name);

  return number && Number(number[1]) <= 0xff ? Number(number[1]) : undefined;
};

export const describeMapper = (mapper: W3dUvMapper): SidecarMapper => ({
  type: getMapperName(mapper.type),
  args: Object.fromEntries(listMapperArguments(mapper.type).map(([key, field]) => [key, Number(mapper[field])])),
});

const toMapper = (mapper: SidecarMapper | null | undefined): W3dUvMapper => {
  const type = mapper ? (readMapperName(mapper.type) ?? UV_MAPPER.UV) : UV_MAPPER.UV;
  const values: Record<string, number> = {};

  for (const [key, field] of listMapperArguments(type)) {
    if (mapper && typeof mapper.args[key] === 'number') {
      values[field] = mapper.args[key];
    }
  }
  return createUvMapper(type, values);
};

export const describeMapperEdit = (edit: Pick<MapperEdit, 'mapper' | 'changed'>): string => {
  const shown = listMapperArguments(edit.mapper.type).filter(([, field]) => !edit.changed.length || edit.changed.includes(field));
  const args = shown.map(([key, field]) => `${key}=${edit.mapper[field]}`).join(', ');

  return args ? `${getMapperName(edit.mapper.type)} (${args})` : getMapperName(edit.mapper.type);
};

export const readMaterialKey = (key: string) =>
  [...key.matchAll(/p(\d+):s(-|\d+) f(-|\d+) t([-\d.]*)/g)].map((match) => ({
    pass: Number(match[1]),
    shader: match[2] === '-' ? undefined : Number(match[2]),
    fx: match[3] === '-' ? undefined : Number(match[3]),
    textures: match[4].split('.').map((id) => (id === '-' || id === '' ? undefined : Number(id))),
  }));

export const listPassTables = (key: string, pass: { index: number; vertexMaterials: readonly number[] }): PassTables => {
  const ids = readMaterialKey(key).find((each) => each.pass === pass.index);

  return {
    vertexMaterials: [...pass.vertexMaterials],
    ...(ids?.shader !== undefined ? { shader: ids.shader } : {}),
    ...(ids?.fx !== undefined ? { fx: ids.fx } : {}),
    textures: ids?.textures ?? [],
  };
};

export const describePassSettings = (tables: W3dMeshTables, ids: PassTables): PassSettings => {
  const vertexMaterial = ids.vertexMaterials.length ? tables.vertexMaterials[ids.vertexMaterials[0]] : undefined;
  const shader = ids.shader !== undefined ? tables.shaders[ids.shader] : undefined;
  const fx = ids.fx !== undefined ? tables.fxMaterials[ids.fx] : undefined;
  const stageCount = Math.min(MAX_STAGES, Math.max(vertexMaterial ? MAX_STAGES : 0, ids.textures.length));

  return {
    ...(vertexMaterial?.hasInfo
      ? {
          vertexMaterial: {
            ambient: vertexMaterial.ambient,
            diffuse: vertexMaterial.diffuse,
            specular: vertexMaterial.specular,
            emissive: vertexMaterial.emissive,
            shininess: vertexMaterial.shininess,
            opacity: vertexMaterial.opacity,
            translucency: vertexMaterial.translucency,
            ...(Object.fromEntries(Object.entries(VERTEX_FLAG).map(([name, bit]) => [name, (vertexMaterial.flags & bit) !== 0])) as Record<
              keyof typeof VERTEX_FLAG,
              boolean
            >),
          },
        }
      : {}),
    ...(shader ? { shader: Object.fromEntries(SHADER_FIELDS.map((field) => [field, shader[field]])) as ShaderSettings } : {}),
    stages: Array.from({ length: stageCount }, (_, stage): StageSettings => {
      const textureId = ids.textures[stage];
      const texture = textureId !== undefined ? tables.textures[textureId] : undefined;

      return {
        ...(texture
          ? {
              texture: {
                name: texture.name,
                ...(Object.fromEntries(Object.entries(TEXTURE_FLAG).map(([name, bit]) => [name, (texture.attributes & bit) !== 0])) as Record<
                  keyof typeof TEXTURE_FLAG,
                  boolean
                >),
                animation: texture.animation,
                frameCount: texture.frameCount,
                frameRate: texture.frameRate,
              },
            }
          : {}),
        mapper: vertexMaterial?.hasInfo ? describeMapper(vertexMaterial.mappers[stage as 0 | 1]) : null,
      };
    }),
    ...(fx ? { fx: { shader: fx.shader, technique: fx.technique, properties: fx.properties } } : {}),
  };
};

export const describeMeshSettings = (tables: W3dMeshTables): MeshSettings => {
  const { attributes, sortLevel, userText } = tables.header;

  return {
    geometry: GEOMETRY_TYPES[(attributes & GEOMETRY_TYPE_MASK) >>> 16] ?? 'normal',
    ...(Object.fromEntries(Object.entries(MESH_FLAG).map(([name, bit]) => [name, (attributes & bit) !== 0])) as Record<keyof typeof MESH_FLAG, boolean>),
    collision: COLLISION_TYPES.filter(({ bit }) => (attributes & bit) !== 0).map(({ id }) => id),
    sortLevel,
    userText,
  };
};

type Reader<T> = (value: unknown) => T | undefined;

const readFinite: Reader<number> = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const readByte: Reader<number> = (value) => (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xff ? (value as number) : undefined);
const readBoolean: Reader<boolean> = (value) => (typeof value === 'boolean' ? value : undefined);
const readText: Reader<string> = (value) => (typeof value === 'string' && value.length <= MAX_TEXT && !value.includes('\0') ? value : undefined);
const readRgb: Reader<Rgb> = (value) =>
  Array.isArray(value) && value.length === 3 && value.every((channel) => readFinite(channel) !== undefined) ? (value as Rgb) : undefined;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

const parseSettings = (extras: unknown, key: string): Record<string, unknown> | undefined => {
  const value = isRecord(extras) ? extras[key] : undefined;

  if (isRecord(value)) {
    return value;
  }
  if (typeof value !== 'string' || value.length > MAX_SETTINGS_TEXT) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(value);

    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const pickFields = <T extends object>(
  source: unknown,
  readers: { [K in keyof T]: Reader<T[K]> },
  rejected: string[],
  where: string,
): Partial<T> => {
  const picked: Partial<T> = {};

  if (!isRecord(source)) {
    return picked;
  }
  for (const [field, read] of Object.entries(readers) as [keyof T, Reader<T[keyof T]>][]) {
    if (!(field in source)) {
      continue;
    }
    const value = read(source[field as string]);

    if (value === undefined) {
      rejected.push(`${where}${String(field)}`);
    } else {
      picked[field] = value;
    }
  }
  return picked;
};

const VERTEX_MATERIAL_READERS: { [K in keyof VertexMaterialSettings]: Reader<VertexMaterialSettings[K]> } = {
  ambient: readRgb,
  diffuse: readRgb,
  specular: readRgb,
  emissive: readRgb,
  shininess: readFinite,
  opacity: readFinite,
  translucency: readFinite,
  useDepthCue: readBoolean,
  argbEmissiveOnly: readBoolean,
  copySpecularToDiffuse: readBoolean,
  depthCueToAlpha: readBoolean,
};
const SHADER_READERS = Object.fromEntries(SHADER_FIELDS.map((field) => [field, readByte])) as { [K in keyof ShaderSettings]: Reader<number> };
const TEXTURE_READERS: { [K in keyof TextureSettings]: Reader<TextureSettings[K]> } = {
  name: readText,
  publish: readBoolean,
  noLod: readBoolean,
  clampU: readBoolean,
  clampV: readBoolean,
  alphaBitmap: readBoolean,
  animation: (value) => (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xffff ? (value as number) : undefined),
  frameCount: (value) => (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xffff ? (value as number) : undefined),
  frameRate: readFinite,
};

const readMapper: Reader<SidecarMapper> = (value) => {
  if (!isRecord(value) || typeof value.type !== 'string' || readMapperName(value.type) === undefined) {
    return undefined;
  }
  const args: Record<string, number> = {};

  if (isRecord(value.args)) {
    for (const [key] of listMapperArguments(readMapperName(value.type)!)) {
      const number = readFinite(value.args[key]);

      if (number !== undefined) {
        args[key] = Number(number.toPrecision(7));
      }
    }
  }
  return { type: value.type, args };
};

const readFxProperty: Reader<W3dFxProperty> = (value) => {
  if (!isRecord(value) || readText(value.name) === undefined || typeof value.type !== 'string' || !Object.hasOwn(FX_PROPERTY_TYPES, value.type)) {
    return undefined;
  }
  const type = value.type as W3dFxPropertyType;
  const name = value.name as string;

  if (type === 'texture') {
    return readText(value.value) !== undefined ? { name, type, value: value.value as string } : undefined;
  }
  if (type === 'bool') {
    return typeof value.value === 'boolean' ? { name, type, value: value.value } : undefined;
  }
  if (type === 'int') {
    return Number.isInteger(value.value) && (value.value as number) >= 0 && (value.value as number) <= 0xffffffff ? { name, type, value: value.value as number } : undefined;
  }
  const width = FX_PROPERTY_TYPES[type] - 1;

  if (width === 1) {
    return readFinite(value.value) !== undefined ? { name, type, value: value.value as number } : undefined;
  }
  return Array.isArray(value.value) && value.value.length === width && value.value.every((each) => readFinite(each) !== undefined)
    ? { name, type, value: value.value as number[] }
    : undefined;
};

export interface ReturnedPass {
  vertexMaterial: Partial<VertexMaterialSettings>;
  shader: Partial<ShaderSettings>;
  stages: { texture: Partial<TextureSettings>; mapper?: SidecarMapper }[];
  fx: { shader?: string; technique?: number; properties?: W3dFxProperty[] };
}

export const readReturnedMaterialSettings = (extras: unknown, rejected: string[]): ReturnedPass[] | undefined => {
  const settings = parseSettings(extras, MATERIAL_SETTINGS_PROPERTY);

  if (!settings || !Array.isArray(settings.passes)) {
    return undefined;
  }
  return settings.passes.slice(0, MAX_PASSES).map((pass: unknown, index): ReturnedPass => {
    const where = `passes[${index}].`;
    const source = isRecord(pass) ? pass : {};
    const stages = Array.isArray(source.stages) ? source.stages.slice(0, MAX_STAGES) : [];
    const fx = isRecord(source.fx) ? source.fx : undefined;
    const properties = fx && Array.isArray(fx.properties) ? fx.properties.slice(0, MAX_FX_PROPERTIES).map(readFxProperty) : undefined;

    if (properties?.includes(undefined)) {
      rejected.push(`${where}fx.properties`);
    }
    return {
      vertexMaterial: pickFields(source.vertexMaterial, VERTEX_MATERIAL_READERS, rejected, `${where}vertexMaterial.`),
      shader: pickFields(source.shader, SHADER_READERS, rejected, `${where}shader.`),
      stages: stages.map((stage: unknown, at) => {
        const stageSource = isRecord(stage) ? stage : {};
        const mapper = stageSource.mapper === undefined || stageSource.mapper === null ? undefined : readMapper(stageSource.mapper);

        if (stageSource.mapper && !mapper) {
          rejected.push(`${where}stages[${at}].mapper`);
        }
        return {
          texture: pickFields(stageSource.texture, TEXTURE_READERS, rejected, `${where}stages[${at}].texture.`),
          ...(mapper ? { mapper } : {}),
        };
      }),
      fx: {
        ...(fx && readText(fx.shader) !== undefined ? { shader: fx.shader as string } : {}),
        ...(fx && Number.isInteger(fx.technique) && (fx.technique as number) >= 0 ? { technique: fx.technique as number } : {}),
        ...(properties && !properties.includes(undefined) ? { properties: properties as W3dFxProperty[] } : {}),
      },
    };
  });
};

export const readReturnedMeshSettings = (extras: unknown, rejected: string[]): Partial<MeshSettings> | undefined => {
  const settings = parseSettings(extras, MESH_SETTINGS_PROPERTY);

  if (!settings) {
    return undefined;
  }
  return pickFields<MeshSettings>(
    settings,
    {
      geometry: (value) => (GEOMETRY_TYPES.includes(value as GeometryType) ? (value as GeometryType) : undefined),
      hidden: readBoolean,
      twoSided: readBoolean,
      castShadow: readBoolean,
      shatterable: readBoolean,
      nPatchable: readBoolean,
      collision: (value) =>
        Array.isArray(value) && value.every((each) => COLLISION_TYPES.some(({ id }) => id === each)) ? (value as CollisionType[]) : undefined,
      sortLevel: (value) => (Number.isInteger(value) && Math.abs(value as number) <= 0x7fffffff ? (value as number) : undefined),
      userText: (value) => (typeof value === 'string' && value.length <= MAX_USER_TEXT && !value.includes('\0') ? value : undefined),
    },
    rejected,
    '',
  );
};

const toByte = (value: number) => Math.round(Math.min(Math.max(value, 0), 1) * 255);
const isSameColour = (a: Rgb, b: Rgb) => a.every((channel, index) => toByte(channel) === toByte(b[index]));
const isSameFloat = (a: number, b: number) => Math.fround(a) === Math.fround(b);
const isSameNumber = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const formatColour = (colour: Rgb) => colour.map(toByte).join(' ');
const formatNumber = (value: number) => String(Math.round(Math.fround(value) * 1e6) / 1e6);

const isSameFxList = (a: readonly W3dFxProperty[], b: readonly W3dFxProperty[]) =>
  a.length === b.length &&
  a.every((property, index) => {
    const other = b[index];

    if (property.name !== other.name || property.type !== other.type) {
      return false;
    }
    if (typeof property.value === 'number' && typeof other.value === 'number') {
      return property.type === 'int' ? property.value === other.value : isSameFloat(property.value, other.value);
    }
    if (Array.isArray(property.value) && Array.isArray(other.value)) {
      return property.value.length === other.value.length && property.value.every((value, at) => isSameFloat(value, (other.value as number[])[at]));
    }
    return property.value === other.value;
  });

const mergeInto = <T extends object>(map: Map<number, T>, index: number, change: T) => map.set(index, { ...(map.get(index) ?? ({} as T)), ...change });

export const addMaterialSettingsEdits = (
  edit: SettingsEdit,
  recorded: readonly PassSettings[],
  tables: readonly PassTables[],
  returned: readonly ReturnedPass[],
  stored: W3dMeshTables,
): void => {
  const vertexMaterials = new Map(edit.tables.vertexMaterials ?? []);
  const shaders = new Map(edit.tables.shaders ?? []);
  const textures = new Map(edit.tables.textures ?? []);
  const fxMaterials = new Map(edit.tables.fxMaterials ?? []);

  returned.forEach((pass, index) => {
    const base = recorded[index];
    const ids = tables[index];

    if (!base || !ids) {
      return;
    }
    const said: string[] = [];
    const vertexBase = base.vertexMaterial;

    if (vertexBase && ids.vertexMaterials.length) {
      const change: Record<string, unknown> = {};

      for (const field of COLOUR_FIELDS) {
        const value = pass.vertexMaterial[field];

        if (value && !isSameColour(value, vertexBase[field])) {
          change[field] = value;
          said.push(`${field} ${formatColour(value)}`);
        }
      }
      for (const field of FLOAT_FIELDS) {
        const value = pass.vertexMaterial[field];

        if (value !== undefined && !isSameFloat(value, vertexBase[field])) {
          change[field] = value;
          said.push(`${field} ${formatNumber(value)}`);
        }
      }
      const flagNames = Object.keys(VERTEX_FLAG) as (keyof typeof VERTEX_FLAG)[];

      if (flagNames.some((name) => pass.vertexMaterial[name] !== undefined && pass.vertexMaterial[name] !== vertexBase[name])) {
        const first = stored.vertexMaterials[ids.vertexMaterials[0]]?.flags ?? 0;

        change.flags = flagNames.reduce((flags, name) => {
          const value = pass.vertexMaterial[name] ?? vertexBase[name];

          return value ? flags | VERTEX_FLAG[name] : flags & ~VERTEX_FLAG[name];
        }, first);
        said.push(...flagNames.filter((name) => pass.vertexMaterial[name] !== undefined && pass.vertexMaterial[name] !== vertexBase[name]).map((name) => `${name} ${pass.vertexMaterial[name] ? 'on' : 'off'}`));
      }
      if (Object.keys(change).length) {
        ids.vertexMaterials.forEach((id) => mergeInto(vertexMaterials, id, change));
      }
    }
    if (base.shader && ids.shader !== undefined) {
      const change: Partial<ShaderSettings> = {};

      for (const field of SHADER_FIELDS) {
        const value = pass.shader[field];

        if (value !== undefined && value !== base.shader[field]) {
          change[field] = value;
          said.push(`${field} ${value}`);
        }
      }
      if (Object.keys(change).length) {
        mergeInto(shaders, ids.shader, change);
      }
    }
    pass.stages.forEach((stage, at) => {
      const stageBase = base.stages[at];
      const textureId = ids.textures[at];

      if (stageBase?.texture && textureId !== undefined) {
        const texture = stageBase.texture;
        const change: Record<string, unknown> = {};

        if (stage.texture.name !== undefined && stage.texture.name !== texture.name) {
          change.name = stage.texture.name;
          said.push(`stage ${at} texture ${stage.texture.name}`);
        }
        const flagNames = Object.keys(TEXTURE_FLAG) as (keyof typeof TEXTURE_FLAG)[];

        if (flagNames.some((name) => stage.texture[name] !== undefined && stage.texture[name] !== texture[name])) {
          const storedBits = stored.textures[textureId]?.attributes ?? 0;

          change.attributes =
            (storedBits & ~TEXTURE_FLAG_MASK) |
            flagNames.reduce((bits, name) => ((stage.texture[name] ?? texture[name]) ? bits | TEXTURE_FLAG[name] : bits), 0);
          said.push(...flagNames.filter((name) => stage.texture[name] !== undefined && stage.texture[name] !== texture[name]).map((name) => `stage ${at} ${name} ${stage.texture[name] ? 'on' : 'off'}`));
        }
        for (const field of ['animation', 'frameCount'] as const) {
          if (stage.texture[field] !== undefined && stage.texture[field] !== texture[field]) {
            change[field] = stage.texture[field];
            said.push(`stage ${at} ${field} ${stage.texture[field]}`);
          }
        }
        if (stage.texture.frameRate !== undefined && !isSameFloat(stage.texture.frameRate, texture.frameRate)) {
          change.frameRate = stage.texture.frameRate;
          said.push(`stage ${at} frameRate ${formatNumber(stage.texture.frameRate)}`);
        }
        if (Object.keys(change).length) {
          mergeInto(textures, textureId, change);
        }
      }
      if (stage.mapper && stageBase?.mapper !== undefined && stageBase.mapper !== null && ids.vertexMaterials.length && at < 2) {
        const mapperBase = toMapper(stageBase.mapper);
        const mapper = toMapper(
          readMapperName(stage.mapper.type) === mapperBase.type ? { ...stage.mapper, args: { ...stageBase.mapper.args, ...stage.mapper.args } } : stage.mapper,
        );
        const isTypeSame = mapper.type === mapperBase.type;
        const changed = listMapperArguments(mapper.type)
          .map(([, field]) => field)
          .filter((field) => !isTypeSame || !isSameNumber(Number(mapper[field]), Number(mapperBase[field])));

        if (!isTypeSame || changed.length) {
          const mapperEdit: MapperEdit = { vertexMaterials: ids.vertexMaterials, stage: at as 0 | 1, mapper, changed: isTypeSame ? changed : [] };

          edit.mappers.push(mapperEdit);
          said.push(`stage ${at} mapper ${describeMapperEdit(mapperEdit)}`);
        }
      }
    });
    if (base.fx && ids.fx !== undefined) {
      const change: { shader?: string; technique?: number; properties?: W3dFxProperty[] } = {};

      if (pass.fx.shader !== undefined && pass.fx.shader !== base.fx.shader) {
        change.shader = pass.fx.shader;
        said.push(`effect ${pass.fx.shader}`);
      }
      if (pass.fx.technique !== undefined && pass.fx.technique !== base.fx.technique) {
        change.technique = pass.fx.technique;
        said.push(`technique ${pass.fx.technique}`);
      }
      if (pass.fx.properties && !isSameFxList(pass.fx.properties, base.fx.properties)) {
        change.properties = pass.fx.properties;
        said.push(
          ...pass.fx.properties
            .filter((property) => !base.fx!.properties.some((each) => isSameFxList([each], [property])))
            .map((property) => `${property.name} ${Array.isArray(property.value) ? property.value.map(formatNumber).join(' ') : String(property.value)}`),
        );
        const removed = base.fx.properties.filter((property) => !pass.fx.properties!.some((each) => each.name.toLowerCase() === property.name.toLowerCase()));

        said.push(...removed.map((property) => l10n.t('{0} removed', property.name)));
      }
      if (Object.keys(change).length) {
        fxMaterials.set(ids.fx, change);
      }
    }
    if (said.length) {
      edit.changes.push(l10n.t('pass {0}: {1}', index + 1, said.join(', ')));
    }
  });
  edit.tables = {
    ...edit.tables,
    ...(vertexMaterials.size ? { vertexMaterials } : {}),
    ...(shaders.size ? { shaders } : {}),
    ...(textures.size ? { textures } : {}),
    ...(fxMaterials.size ? { fxMaterials } : {}),
  };
};

export const addMeshSettingsEdits = (edit: SettingsEdit, recorded: MeshSettings, returned: Partial<MeshSettings>, stored: W3dMeshTables): void => {
  let attributes = stored.header.attributes;
  const said: string[] = [];

  if (returned.geometry !== undefined && returned.geometry !== recorded.geometry) {
    if (SWITCHABLE_GEOMETRY.has(returned.geometry) && SWITCHABLE_GEOMETRY.has(recorded.geometry)) {
      attributes = (attributes & ~GEOMETRY_TYPE_MASK) | (GEOMETRY_TYPES.indexOf(returned.geometry) << 16);
      said.push(`geometry ${returned.geometry}`);
    } else {
      edit.changes.push(l10n.t('it stays {0}: a mesh cannot become {1} in the exchange', recorded.geometry, returned.geometry));
    }
  }
  for (const [name, bit] of Object.entries(MESH_FLAG) as [keyof typeof MESH_FLAG, number][]) {
    const value = returned[name];

    if (value !== undefined && value !== recorded[name]) {
      attributes = value ? attributes | bit : attributes & ~bit;
      said.push(`${name} ${value ? 'on' : 'off'}`);
    }
  }
  if (returned.collision && [...returned.collision].sort().join() !== [...recorded.collision].sort().join()) {
    attributes = (attributes & ~COLLISION_MASK) | COLLISION_TYPES.filter(({ id }) => returned.collision!.includes(id)).reduce((bits, { bit }) => bits | bit, 0);
    said.push(`collision ${returned.collision.join(' ') || 'none'}`);
  }
  const header: W3dMeshTablesEdit['header'] = {};

  if (attributes !== stored.header.attributes) {
    header.attributes = attributes;
  }
  if (returned.sortLevel !== undefined && returned.sortLevel !== recorded.sortLevel) {
    header.sortLevel = returned.sortLevel;
    said.push(`sortLevel ${returned.sortLevel}`);
  }
  if (returned.userText !== undefined && returned.userText.replace(/\r\n/g, '\n') !== recorded.userText.replace(/\r\n/g, '\n')) {
    header.userText = returned.userText;
    said.push(l10n.t('user text'));
  }
  if (Object.keys(header).length) {
    edit.tables = { ...edit.tables, header };
  }
  if (said.length) {
    edit.changes.unshift(said.join(', '));
  }
};
