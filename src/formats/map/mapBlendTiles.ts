import { createByteReader, type ByteReader } from '../../core/byteReader';
import { decodeWindows1252 } from '../../core/windows1252';
import { l10n } from '../../core/l10n';

export interface MapTextureClass {
  firstTile: number;
  tileCount: number;
  width: number;
  name: string;
}

export interface MapBlendRecord {
  tile: number;
  horizontal: boolean;
  vertical: boolean;
  rightDiagonal: boolean;
  leftDiagonal: boolean;
  inverted: boolean;
  longDiagonal: number;
  customEdgeClass: number;
}

export interface MapCliffRecord {
  tile: number;
  uvs: number[];
  flip: number;
  unknown: number;
}

export interface MapBlendTiles {
  version: number;
  tiles: Uint16Array;
  blends: Uint32Array;
  extraBlends: Uint32Array;
  cliffs: Uint32Array;
  bitmapTileCount: number;
  textureClasses: MapTextureClass[];
  edgeTileCount: number;
  edgeTextureClasses: MapTextureClass[];
  blendRecords: MapBlendRecord[];
  cliffRecords: MapCliffRecord[];
}

const BLEND_RECORD_MARKER = 0x7ada0000;

const BLEND_LAYOUTS = new Map<number, { cellBytes: number; planes: number }>([
  [8, { cellBytes: 8, planes: 1 }],
  [9, { cellBytes: 8, planes: 1 }],
  [11, { cellBytes: 8, planes: 3 }],
  [14, { cellBytes: 14, planes: 4 }],
  [15, { cellBytes: 14, planes: 5 }],
  [16, { cellBytes: 15, planes: 5 }],
  [17, { cellBytes: 15, planes: 6 }],
  [18, { cellBytes: 15, planes: 6 }],
]);

export const BLEND_TILE_VERSIONS = [...BLEND_LAYOUTS.keys()];

export const getBlendLayout = (version: number): { cellBytes: number; planes: number } | undefined =>
  BLEND_LAYOUTS.get(version);

const BLEND_RECORD_BYTES = 18;
const CLIFF_RECORD_BYTES = 38;
const CLASS_MIN_BYTES = 14;

const checkCount = (reader: ByteReader, count: number, size: number, what: string) => {
  if (count < 0) {
    throw new Error(l10n.t('negative {0} count {1}', what, count));
  }
  if (count * size > reader.remaining) {
    throw new Error(
      l10n.t('{0} {1} need {2} bytes, {3} remain', count, what, count * size, reader.remaining),
    );
  }
};

const readString = (reader: ByteReader): string =>
  decodeWindows1252(reader.bytes(reader.u16()));

const readClasses = (reader: ByteReader, hasUnused: boolean, what: string) => {
  const count = reader.i32();

  checkCount(reader, count, CLASS_MIN_BYTES - (hasUnused ? 0 : 4), what);

  return Array.from({ length: count }, (): MapTextureClass => {
    const firstTile = reader.i32();
    const tileCount = reader.i32();
    const width = reader.i32();

    if (hasUnused) {
      reader.i32();
    }
    return { firstTile, tileCount, width, name: readString(reader) };
  });
};

const readCells = (reader: ByteReader, count: number, size: 2 | 4) => {
  const raw = reader.bytes(count * size);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out = new Uint32Array(count);

  for (let index = 0; index < count; index++) {
    out[index] =
      size === 2 ? view.getUint16(index * 2, true) : view.getUint32(index * 4, true);
  }
  return out;
};

export const readBlendTiles = (
  body: Uint8Array,
  start: number,
  end: number,
  version: number,
  width: number,
  height: number,
): MapBlendTiles => {
  const layout = BLEND_LAYOUTS.get(version);

  if (!layout) {
    throw new Error(l10n.t('version {0} is not one this reader knows', version));
  }

  const reader = createByteReader(body, true, {
    start,
    end,
    describeOverrun: (offset) => l10n.t('ends early at {0}', offset),
  });
  const cellCount = reader.u32();

  if (cellCount !== width * height) {
    throw new Error(l10n.t('{0} cells for {1}×{2}', cellCount, width, height));
  }

  const planeBytes = Math.ceil(width / 8) * height;

  checkCount(reader, cellCount, layout.cellBytes, 'cells');
  if (cellCount * layout.cellBytes + layout.planes * planeBytes > reader.remaining) {
    throw new Error(l10n.t('the cell arrays run past the chunk'));
  }

  const indexBytes = layout.cellBytes === 8 ? 2 : 4;
  const tiles = Uint16Array.from(readCells(reader, cellCount, 2));
  const blends = readCells(reader, cellCount, indexBytes);
  const extraBlends = readCells(reader, cellCount, indexBytes);
  const cliffs = readCells(reader, cellCount, indexBytes);

  reader.skip(Math.min(layout.planes, 5) * planeBytes);
  if (layout.cellBytes === 15) {
    reader.skip(cellCount);
  }
  reader.skip(Math.max(layout.planes - 5, 0) * planeBytes);

  const bitmapTileCount = reader.i32();
  const blendedTiles = reader.i32();
  const cliffInfos = reader.i32();
  const textureClasses = readClasses(reader, true, l10n.t('texture classes'));
  const edgeTileCount = reader.i32();
  const edgeTextureClasses = readClasses(reader, false, l10n.t('edge texture classes'));

  if (blendedTiles < 0 || cliffInfos < 0) {
    throw new Error(l10n.t('a negative record count'));
  }

  const blendCount = Math.max(blendedTiles - 1, 0);
  const cliffCount = Math.max(cliffInfos - 1, 0);

  checkCount(reader, blendCount, BLEND_RECORD_BYTES, l10n.t('blend records'));

  const blendRecords = Array.from({ length: blendCount }, (): MapBlendRecord => {
    const at = reader.offset;
    const record: MapBlendRecord = {
      tile: reader.i32(),
      horizontal: reader.u8() !== 0,
      vertical: reader.u8() !== 0,
      rightDiagonal: reader.u8() !== 0,
      leftDiagonal: reader.u8() !== 0,
      inverted: reader.u8() !== 0,
      longDiagonal: reader.u8(),
      customEdgeClass: reader.i32(),
    };

    if (reader.u32() !== BLEND_RECORD_MARKER) {
      throw new Error(l10n.t('blend record at {0} lacks its marker', at));
    }
    return record;
  });

  checkCount(reader, cliffCount, CLIFF_RECORD_BYTES, l10n.t('cliff records'));

  const cliffRecords = Array.from({ length: cliffCount }, (): MapCliffRecord => ({
    tile: reader.i32(),
    uvs: Array.from({ length: 8 }, () => reader.f32()),
    flip: reader.u8(),
    unknown: reader.u8(),
  }));

  if (reader.remaining) {
    throw new Error(l10n.t('{0} bytes left at {1}', reader.remaining, reader.offset));
  }

  return {
    version,
    tiles,
    blends,
    extraBlends,
    cliffs,
    bitmapTileCount,
    textureClasses,
    edgeTileCount,
    edgeTextureClasses,
    blendRecords,
    cliffRecords,
  };
};
