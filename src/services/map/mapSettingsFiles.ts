import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { decodeIniText, encodeWindows1252 } from '../../core/windows1252';
import type { MapFile } from '../../formats/map/mapFile';
import { readGround } from '../../formats/map/mapGround';
import { encodeMapPreview, renderMapPreview } from '../../formats/map/mapPreview';
import { getMapStringKey, readMapStrings, writeMapStrings } from '../../formats/map/mapStrings';
import { readTerrainField } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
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

const readStringsToKeep = async (fs: SettingsFileSystem, uri: vscode.Uri): Promise<string | undefined> => {
  let bytes: Uint8Array;

  try {
    bytes = await fs.readFile(uri);
  } catch (error) {
    if (isFileNotFound(error)) {
      return undefined;
    }
    throw new Error(vscode.l10n.t('map.str could not be read, so it was left as it is: {0}', describeError(error)));
  }
  if (bytes.length > MAX_STRINGS_BYTES) {
    throw new Error(vscode.l10n.t('map.str is over {0} MB, more than this editor reads, so it was left as it is', MAX_STRINGS_BYTES / 1024 / 1024));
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
  const text = writeMapStrings(await readStringsToKeep(fs, uri), getMapKey(map, mapUri), strings);

  await fs.writeFile(uri, encodeWindows1252(text, 0x3f));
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
