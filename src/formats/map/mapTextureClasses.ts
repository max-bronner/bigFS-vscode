import { decodeWindows1252, findUnencodableCharacters, encodeWindows1252 } from '../../core/windows1252';
import type { MapTextureClass } from './mapBlendTiles';
import { MAX_TEXTURE_TILES } from './mapCheck';
import { PAINTED_CLIFF_VERSION, TOO_OLD_TO_EDIT, type MapTerrain } from './mapTerrain';
import { l10n } from '../../core/l10n';

export const MAX_TEXTURE_CLASSES = 199;

export const MAX_TEXTURE_PIXELS = 1024;

export const TILE_PIXELS = 64;

const MAX_NAME_BYTES = 255;

export interface TextureClassList {
  bitmapTileCount: number;
  classes: MapTextureClass[];
  end: number;
}

export const readTextureClassList = (tail: Uint8Array): TextureClassList => {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const need = (at: number, length: number) => {
    if (at + length > tail.length) {
      throw new Error(l10n.t('The texture class list needs {0} bytes, {1} remain', at + length, tail.length));
    }
  };

  need(0, 16);

  const bitmapTileCount = view.getInt32(0, true);
  const count = view.getInt32(12, true);

  if (count < 0 || count * 18 > tail.length - 16) {
    throw new Error(l10n.t('{0} texture classes do not fit in the {1} bytes after the counts', count, tail.length - 16));
  }

  const classes: MapTextureClass[] = [];
  let at = 16;

  for (let index = 0; index < count; index++) {
    need(at, 18);

    const length = view.getUint16(at + 16, true);

    need(at + 18, length);
    classes.push({
      firstTile: view.getInt32(at, true),
      tileCount: view.getInt32(at + 4, true),
      width: view.getInt32(at + 8, true),
      name: decodeWindows1252(tail.subarray(at + 18, at + 18 + length)),
    });
    at += 18 + length;
  }
  return { bitmapTileCount, classes, end: at };
};

export const describeTextureBudgetRefusal = (classCount: number, tileCount: number, width: number): string | undefined => {
  if (classCount + 1 > MAX_TEXTURE_CLASSES) {
    return l10n.t('This map holds {0} texture classes, the most the game takes is {1}', classCount, MAX_TEXTURE_CLASSES);
  }
  if (tileCount + width * width > MAX_TEXTURE_TILES) {
    return l10n.t('This texture needs {0} tiles: {1} of {2} are used', width * width, tileCount.toLocaleString('en-US'), MAX_TEXTURE_TILES.toLocaleString('en-US'));
  }
  return undefined;
};

export const getClassWidth = (pixels: number): number | undefined =>
  pixels >= TILE_PIXELS && pixels <= MAX_TEXTURE_PIXELS ? Math.floor(pixels / TILE_PIXELS) : undefined;

export const addTextureClass = (terrain: MapTerrain, name: string, width: number, firstTile?: number): MapTerrain => {
  const { blend } = terrain;

  if (!blend) {
    throw new Error(l10n.t('This map has no readable BlendTileData to add a texture to'));
  }
  if (blend.version < PAINTED_CLIFF_VERSION) {
    throw new Error(TOO_OLD_TO_EDIT);
  }
  if (typeof name !== 'string' || !name.trim() || /\s/.test(name)) {
    throw new Error(l10n.t('A texture class needs the name of a Terrain block, one word'));
  }
  if (findUnencodableCharacters(name).length) {
    throw new Error(l10n.t('{0} cannot be written in Windows-1252', name));
  }
  if (!Number.isInteger(width) || width < 1 || width > MAX_TEXTURE_PIXELS / TILE_PIXELS) {
    throw new Error(l10n.t('A texture class is 1 to {0} tiles across, not {1}', MAX_TEXTURE_PIXELS / TILE_PIXELS, width));
  }

  const list = readTextureClassList(blend.tail);

  if (list.classes.some((each) => each.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(l10n.t('This map already has the texture {0}', name));
  }

  const refusal = describeTextureBudgetRefusal(list.classes.length, list.bitmapTileCount, width);

  if (refusal) {
    throw new Error(refusal);
  }
  if (firstTile !== undefined && firstTile !== list.bitmapTileCount) {
    throw new Error(l10n.t('The texture {0} was painted from tile {1}, but the map adds it at tile {2}', name, firstTile, list.bitmapTileCount));
  }

  const nameBytes = encodeWindows1252(name);

  if (nameBytes.length > MAX_NAME_BYTES) {
    throw new Error(l10n.t('A texture class name is at most {0} characters', MAX_NAME_BYTES));
  }

  const record = new Uint8Array(18 + nameBytes.length);
  const recordView = new DataView(record.buffer);

  recordView.setInt32(0, list.bitmapTileCount, true);
  recordView.setInt32(4, width * width, true);
  recordView.setInt32(8, width, true);
  recordView.setUint16(16, nameBytes.length, true);
  record.set(nameBytes, 18);

  const tail = new Uint8Array(blend.tail.length + record.length);
  const view = new DataView(tail.buffer);

  tail.set(blend.tail.subarray(0, list.end));
  tail.set(record, list.end);
  tail.set(blend.tail.subarray(list.end), list.end + record.length);
  view.setInt32(0, list.bitmapTileCount + width * width, true);
  view.setInt32(12, list.classes.length + 1, true);
  return { ...terrain, blend: { ...blend, tail } };
};
