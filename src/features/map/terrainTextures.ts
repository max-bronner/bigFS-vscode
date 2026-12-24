import { describeError } from '../../core/errors';
import type { PriorityQueue } from '../../core/createPriorityQueue';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import { getTerrainNormalMapPath, getTerrainTexturePath, readTerrainTexture } from '../../game/terrain/terrainTexture';
import { getTextureStem } from '../../formats/w3d/w3dTextureSwaps';
import { sendTextureThumbnails } from '../../services/textureThumbnails';
import type { TerrainTextureMessage, TextureThumbnailMessage } from '../../webview/map/protocol';
import { l10n } from '../../core/l10n';

export interface TerrainTextureSendOptions {
  first?: number;
  written?: string;
  queue?: PriorityQueue;
  isSentAhead?: (name: string) => boolean;
}

export type TerrainTypeTexture = Omit<TerrainTextureMessage, 'kind' | 'textureClass' | 'name'>;

export const readTerrainTypeTexture = async (
  name: string,
  sources: TerrainTextureSources,
  isWanted: (path: string, normalPath: string) => boolean = () => true,
): Promise<TerrainTypeTexture | undefined> => {
  const lines = await sources.readTerrainBlock(name);

  if (!lines) {
    return { path: undefined, bytes: undefined, missing: l10n.t('terrain type {0} is not in terrain.ini', name) };
  }

  const file = readTerrainTexture(lines);

  if (!file) {
    return { path: undefined, bytes: undefined, missing: l10n.t('terrain type {0} names no Texture', name) };
  }

  const path = getTerrainTexturePath(file);
  const normalPath = getTerrainNormalMapPath(file);

  if (!isWanted(path, normalPath)) {
    return undefined;
  }

  const [bytes, normalBytes] = await Promise.all([sources.readFile(path), sources.readFile(normalPath).catch(() => undefined)]);

  return bytes
    ? {
        path,
        bytes: new Uint8Array(bytes),
        missing: undefined,
        normalPath: normalBytes ? normalPath : undefined,
        normalBytes: normalBytes && new Uint8Array(normalBytes),
      }
    : { path, bytes: undefined, missing: l10n.t('{0} is not in the load order', path) };
};

export const sendTerrainTextures = async (
  classes: readonly MapTextureClass[],
  sources: TerrainTextureSources,
  post: (message: TerrainTextureMessage) => unknown,
  { first = 0, written, queue, isSentAhead }: TerrainTextureSendOptions = {},
): Promise<void> => {
  const resolved = new Map<string, Promise<TerrainTypeTexture | undefined>>();
  const resolve = (name: string) =>
    readTerrainTypeTexture(name, sources, (path, normalPath) => written === undefined || getTextureStem(path) === written || getTextureStem(normalPath) === written);

  const sendClass = async (textureClass: number, name: string) => {
    const key = name.toLowerCase();
    let found = resolved.get(key);

    if (!found) {
      const read = () => resolve(name);

      found = (queue ? queue.run(key, read) : read()).catch((error: unknown) => ({
        path: undefined,
        bytes: undefined,
        missing: describeError(error),
      }));
      resolved.set(key, found);
    }
    const message = await found;

    if (message) {
      post({ kind: 'terrainTexture', textureClass, name, ...message, ...(written !== undefined && { isReplacing: true }) });
    }
  };
  const sent = [...classes.entries()].filter(([textureClass, { name }]) => textureClass >= first && !isSentAhead?.(name));

  if (queue) {
    await Promise.all(sent.map(([textureClass, { name }]) => sendClass(textureClass, name)));
    return;
  }
  for (const [textureClass, { name }] of sent) {
    await sendClass(textureClass, name);
  }
};

export const shareTextureReads = (sources: TerrainTextureSources): TerrainTextureSources => {
  const reads = new Map<string, Promise<Uint8Array | undefined>>();

  return {
    readTerrainBlock: (name) => sources.readTerrainBlock(name),
    readFile(path) {
      const key = path.toLowerCase();
      let read = reads.get(key);

      if (!read) {
        read = sources.readFile(path);
        reads.set(key, read);
      }
      return read;
    },
  };
};

export const sendTerrainThumbnails = (
  names: readonly string[],
  sources: TerrainTextureSources,
  post: (message: TextureThumbnailMessage) => unknown,
  queue?: PriorityQueue,
): Promise<void> =>
  sendTextureThumbnails(
    names,
    async (name) => {
      const lines = await sources.readTerrainBlock(name);
      const file = lines && readTerrainTexture(lines);
      const path = file && getTerrainTexturePath(file);
      const bytes = path && (await sources.readFile(path));

      return path && bytes
        ? { path, bytes }
        : {
            missing: !lines
              ? l10n.t('terrain type {0} is not in terrain.ini', name)
              : !path
                ? l10n.t('terrain type {0} names no Texture', name)
                : l10n.t('{0} is not in the load order', path),
          };
    },
    (thumbnail) => post({ kind: 'textureThumbnail', ...thumbnail }),
    { queue, isOpaque: true },
  );
