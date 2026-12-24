import * as vscode from 'vscode';
import { parseStringTable } from '../../formats/str/sageStringTable';
import { describeError } from '../../core/errors';
import { decodeIniText, encodeIniText, encodeWindows1252 } from '../../core/windows1252';
import type { MapFile } from '../../formats/map/mapFile';
import { readGround } from '../../formats/map/mapGround';
import { encodeMapPreview, renderMapPreview } from '../../formats/map/mapPreview';
import { getMapStringKey, readMapStrings, writeMapStrings } from '../../formats/map/mapStrings';
import { readTerrainField } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { getSprayPart, mergeSprayIni } from '../../game/mapgen/world/sprayIni';
import { getVerticalScale } from '../../game/terrain/verticalScale';

export type SettingsFileSystem = Pick<vscode.FileSystem, 'readFile' | 'writeFile'>;

const MAX_STRINGS_BYTES = 4 * 1024 * 1024;

const getStem = (mapUri: vscode.Uri): string => (mapUri.path.split('/').pop() ?? '').replace(/\.[^.]*$/, '');

const getSibling = (mapUri: vscode.Uri, name: string): vscode.Uri => vscode.Uri.joinPath(mapUri, '..', name);

export const getPreviewUri = (mapUri: vscode.Uri): vscode.Uri => getSibling(mapUri, `${getStem(mapUri)}_art.tga`);

export const getMapKey = (map: MapFile, mapUri: vscode.Uri): string => {
  const value = map.worldInfo?.entries.find((entry) => entry.key === 'mapName')?.value;

  return getMapStringKey(value?.type === 'string' ? value.value : undefined, getStem(mapUri));
};

const readText = async (fs: SettingsFileSystem, uri: vscode.Uri): Promise<string | undefined> => {
  try {
    const bytes = await fs.readFile(uri);

    return bytes.length > MAX_STRINGS_BYTES ? undefined : decodeIniText(bytes);
  } catch {
    return undefined;
  }
};

export interface MapSettingsStrings {
  key: string;
  name: string | undefined;
  description: string | undefined;
  hasFile: boolean;
  previewName: string;
}

export const readMapSettingsFiles = async (fs: SettingsFileSystem, mapUri: vscode.Uri, map: MapFile): Promise<MapSettingsStrings> => {
  const key = getMapKey(map, mapUri);
  const text = await readText(fs, getSibling(mapUri, 'map.str'));
  const strings = text === undefined ? { name: undefined, description: undefined } : readMapStrings(text, key);

  return { key, ...strings, hasFile: text !== undefined, previewName: getPreviewUri(mapUri).path.split('/').pop()! };
};

const readPlaneFlags = (map: MapFile): Uint8Array | undefined => {
  try {
    const terrain = getMapTerrain(map);

    return terrain.blend ? (readTerrainField(terrain, 'flags') as Uint8Array | undefined) : undefined;
  } catch {
    return undefined;
  }
};

const isFileNotFound = (error: unknown): boolean => (error as { code?: unknown } | undefined)?.code === 'FileNotFound';

const readTextToKeep = async (fs: SettingsFileSystem, uri: vscode.Uri, name: string): Promise<string | undefined> => {
  let bytes: Uint8Array;

  try {
    bytes = await fs.readFile(uri);
  } catch (error) {
    if (isFileNotFound(error)) {
      return undefined;
    }
    throw new Error(vscode.l10n.t('{0} could not be read, so it was left as it is: {1}', name, describeError(error)));
  }
  if (bytes.length > MAX_STRINGS_BYTES) {
    throw new Error(vscode.l10n.t('{0} is over {1} MB, more than this editor reads, so it was left as it is', name, MAX_STRINGS_BYTES / 1024 / 1024));
  }
  return decodeIniText(bytes);
};

export const writeMapSettingsStrings = async (
  fs: SettingsFileSystem,
  mapUri: vscode.Uri,
  map: MapFile,
  strings: { name: string; description: string },
): Promise<void> => {
  const uri = getSibling(mapUri, 'map.str');
  const text = writeMapStrings(await readTextToKeep(fs, uri, 'map.str'), getMapKey(map, mapUri), strings);

  await fs.writeFile(uri, encodeWindows1252(text, 0x3f));
};

const getMapIniUri = (mapUri: vscode.Uri): vscode.Uri => getSibling(mapUri, 'map.ini');

export const readMapIni = (fs: SettingsFileSystem, mapUri: vscode.Uri): Promise<string | undefined> => readText(fs, getMapIniUri(mapUri));

export const writeMapIni = async (fs: SettingsFileSystem, mapUri: vscode.Uri, part: string | undefined): Promise<void> => {
  const uri = getMapIniUri(mapUri);
  const held = await readTextToKeep(fs, uri, 'map.ini');
  if (part !== undefined && getSprayPart(held) === part) {
    return;
  }
  const text = mergeSprayIni(held, part);

  if ((text ?? '') !== (held ?? '')) {
    await fs.writeFile(uri, encodeIniText(text ?? ''));
  }
};

export const writeMapPreview = async (fs: SettingsFileSystem, mapUri: vscode.Uri, map: MapFile): Promise<vscode.Uri> => {
  const heights = map.heights;

  if (!heights) {
    throw new Error(vscode.l10n.t('This map has no height map to draw a preview from'));
  }

  const ground = readGround(
    { ...heights, verticalScale: getVerticalScale(heights.sampleBytes), planes: readPlaneFlags(map) },
    (map.standingWater ?? []).map(({ height, points }) => ({ height, points })),
  );
  const uri = getPreviewUri(mapUri);

  await fs.writeFile(uri, encodeMapPreview(renderMapPreview(ground)));
  return uri;
};

const SCRIPT_LABEL = /^[A-Za-z0-9_]+:[A-Za-z0-9_]{1,100}$/;

export const addMapString = async (fs: SettingsFileSystem, mapUri: vscode.Uri, label: string, text: string): Promise<void> => {
  const uri = getSibling(mapUri, 'map.str');
  const kept = (await readTextToKeep(fs, uri, 'map.str')) ?? '';
  const value = text.replace(/\r?\n/g, '\\n').replace(/"/g, "'").trim();

  if (!SCRIPT_LABEL.test(label) || !value) {
    throw new Error(vscode.l10n.t('A new text needs a label like SCRIPT:MyMessage and some words'));
  }
  if (parseStringTable(kept).has(label.toLowerCase())) {
    throw new Error(vscode.l10n.t('map.str holds the label {0} already', label));
  }

  const gap = kept && !kept.endsWith('\n') ? '\r\n' : '';

  await fs.writeFile(uri, encodeWindows1252(`${kept}${gap}${kept ? '\r\n' : ''}${label}\r\n"${value}"\r\nEND\r\n`, 0x3f));
};

export const readMapStringRecords = async (fs: SettingsFileSystem, mapUri: vscode.Uri): Promise<{ label: string; text: string }[]> => [
  ...parseStringTable((await readText(fs, getSibling(mapUri, 'map.str'))) ?? '').values(),
];
