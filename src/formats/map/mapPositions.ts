import { findChunk, type MapChunk, type MapFile } from './mapFile';
import { l10n } from '../../core/l10n';

export const MP_POSITION_LIST_VERSION = 0;

export const MP_POSITION_INFO_VERSION = 1;

export const DEFAULT_MP_POSITION = Uint8Array.of(1, 1, 1, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0);

export interface MapPositions {
  chunk: MapChunk;
  count: number;
}

export const readMapPositions = (map: MapFile): MapPositions | undefined => {
  const chunk = findChunk(map.chunks, 'MPPositionList');

  if (!chunk) {
    return undefined;
  }

  const view = new DataView(map.body.buffer, map.body.byteOffset, map.body.byteLength);
  let count = 0;

  for (let at = chunk.start; at < chunk.end; count++) {
    if (at + 10 > chunk.end) {
      throw new Error(l10n.t('The multiplayer positions could not be read, so they are kept'));
    }

    const length = view.getUint32(at + 6, true);

    if (map.names.get(view.getUint32(at, true)) !== 'MPPositionInfo' || at + 10 + length > chunk.end) {
      throw new Error(l10n.t('The multiplayer positions could not be read, so they are kept'));
    }
    at += 10 + length;
  }

  return { chunk, count };
};

export const countMapPositions = (map: MapFile): number | undefined => {
  try {
    return readMapPositions(map)?.count ?? 0;
  } catch {
    return undefined;
  }
};
