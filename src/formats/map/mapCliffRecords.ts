import { findBlendRecords } from './mapBlendRecords';
import type { MapCliffRecord } from './mapBlendTiles';
import { l10n } from '../../core/l10n';

const RECORD_BYTES = 38;

export const MAX_CLIFF_RECORDS = 1 << 22;

const findCliffRecords = (tail: Uint8Array): { start: number; count: number } => {
  const blends = findBlendRecords(tail);
  const start = blends.start + blends.count * 18;
  const count = Math.max(new DataView(tail.buffer, tail.byteOffset, tail.byteLength).getInt32(8, true) - 1, 0);

  if (start + count * RECORD_BYTES > tail.length) {
    throw new Error(l10n.t('{0} cliff records do not fit in the {1} bytes after the blend records', count, tail.length - start));
  }
  return { start, count };
};

export const readCliffRecords = (tail: Uint8Array): MapCliffRecord[] => {
  const { start, count } = findCliffRecords(tail);
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

  return Array.from({ length: count }, (_, index) => {
    const at = start + index * RECORD_BYTES;

    return {
      tile: view.getInt32(at, true),
      uvs: Array.from({ length: 8 }, (_, slot) => view.getFloat32(at + 4 + slot * 4, true)),
      flip: tail[at + 36],
      unknown: tail[at + 37],
    };
  });
};

export const isSameCliffRecord = (a: MapCliffRecord, b: MapCliffRecord | undefined): boolean =>
  a === b || (!!b && a.tile === b.tile && a.flip === b.flip && a.unknown === b.unknown && a.uvs.every((value, at) => value === b.uvs[at]));

const checkRecord = (record: MapCliffRecord) => {
  const isByte = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xff;

  if (
    typeof record !== 'object' ||
    record === null ||
    !Number.isInteger(record.tile) ||
    record.tile < 0 ||
    record.tile > 0xffff ||
    !Array.isArray(record.uvs) ||
    record.uvs.length !== 8 ||
    !record.uvs.every((value) => typeof value === 'number' && Number.isFinite(value)) ||
    !isByte(record.flip) ||
    !isByte(record.unknown)
  ) {
    throw new Error(l10n.t('A cliff record needs a tile, eight finite texture coordinates and two bytes'));
  }
};

export const replaceCliffRecords = (tail: Uint8Array, records: readonly MapCliffRecord[]): Uint8Array => {
  if (!Array.isArray(records) || records.length > MAX_CLIFF_RECORDS) {
    throw new Error(l10n.t('The cliff records must be a list of at most {0}', MAX_CLIFF_RECORDS.toLocaleString('en-US')));
  }
  records.forEach(checkRecord);

  const { start, count } = findCliffRecords(tail);
  const out = new Uint8Array(start + records.length * RECORD_BYTES + (tail.length - start - count * RECORD_BYTES));
  const view = new DataView(out.buffer);

  out.set(tail.subarray(0, start));
  records.forEach((record, index) => {
    const at = start + index * RECORD_BYTES;

    view.setInt32(at, record.tile, true);
    record.uvs.forEach((value: number, slot: number) => view.setFloat32(at + 4 + slot * 4, value, true));
    out[at + 36] = record.flip;
    out[at + 37] = record.unknown;
  });
  out.set(tail.subarray(start + count * RECORD_BYTES), start + records.length * RECORD_BYTES);
  view.setInt32(8, records.length + 1, true);
  return out;
};
