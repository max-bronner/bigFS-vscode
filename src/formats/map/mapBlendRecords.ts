import type { MapBlendRecord } from './mapBlendTiles';
import { l10n } from '../../core/l10n';

const RECORD_BYTES = 18;

const RECORD_MARKER = 0x7ada0000;

export const MAX_ADDED_BLEND_RECORDS = 1 << 20;

export interface BlendRecordSpan {
  start: number;
  count: number;
}

export const findBlendRecords = (tail: Uint8Array): BlendRecordSpan => {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const need = (at: number, length: number) => {
    if (at + length > tail.length) {
      throw new Error(l10n.t('The blend records\' tail needs {0} bytes, {1} remain', at + length, tail.length));
    }
  };
  const skipClasses = (countAt: number, fixedBytes: number) => {
    need(countAt, 4);

    const count = view.getInt32(countAt, true);
    let at = countAt + 4;

    if (count < 0 || count * (fixedBytes + 2) > tail.length - at) {
      throw new Error(l10n.t('{0} texture classes do not fit in the {1} bytes after their count', count, tail.length - at));
    }
    for (let index = 0; index < count; index++) {
      need(at, fixedBytes + 2);
      at += fixedBytes + 2 + view.getUint16(at + fixedBytes, true);
    }
    return at;
  };

  need(0, 16);

  const at = skipClasses(skipClasses(12, 16) + 4, 12);

  const count = Math.max(view.getInt32(4, true) - 1, 0);

  need(at, count * RECORD_BYTES);
  return { start: at, count };
};

export const readBlendRecords = (tail: Uint8Array): MapBlendRecord[] => {
  const { start, count } = findBlendRecords(tail);

  return decodeBlendRecords(tail, start, count);
};

const decodeBlendRecords = (bytes: Uint8Array, start: number, count: number): MapBlendRecord[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  return Array.from({ length: count }, (_, index) => {
    const at = start + index * RECORD_BYTES;

    return {
      tile: view.getInt32(at, true),
      horizontal: bytes[at + 4] !== 0,
      vertical: bytes[at + 5] !== 0,
      rightDiagonal: bytes[at + 6] !== 0,
      leftDiagonal: bytes[at + 7] !== 0,
      inverted: bytes[at + 8] !== 0,
      longDiagonal: bytes[at + 9],
      customEdgeClass: view.getInt32(at + 10, true),
    };
  });
};

export const readBlendRecordRuns = (run: BlendRecordRun | undefined, since: BlendRecordRun | undefined): MapBlendRecord[] | undefined => {
  const runs: BlendRecordRun[] = [];

  for (let each = run; each !== since; each = each.previous) {
    if (!each) {
      return undefined;
    }
    runs.unshift(each);
  }
  return runs.flatMap((each) => decodeBlendRecords(each.bytes, 0, each.bytes.length / RECORD_BYTES));
};

const checkRecord = (record: MapBlendRecord) => {
  const flags = [record?.horizontal, record?.vertical, record?.rightDiagonal, record?.leftDiagonal];

  if (
    typeof record !== 'object' ||
    record === null ||
    !Number.isInteger(record.tile) ||
    record.tile < 0 ||
    record.tile > 0xffff ||
    !flags.every((flag) => typeof flag === 'boolean') ||
    flags.filter(Boolean).length !== 1 ||
    typeof record.inverted !== 'boolean' ||
    (record.longDiagonal !== 0 && record.longDiagonal !== 1) ||
    !Number.isInteger(record.customEdgeClass) ||
    record.customEdgeClass < -1 ||
    record.customEdgeClass > 0x7fffffff
  ) {
    throw new Error(l10n.t('A blend record needs a tile, one direction and a long diagonal of 0 or 1'));
  }
};

export interface BlendRecordRun {
  readonly bytes: Uint8Array;
  readonly count: number;
  readonly previous?: BlendRecordRun;
}

const encodeBlendRecords = (records: readonly MapBlendRecord[]): Uint8Array => {
  records.forEach(checkRecord);

  const out = new Uint8Array(records.length * RECORD_BYTES);
  const view = new DataView(out.buffer);

  records.forEach((record, index) => {
    const at = index * RECORD_BYTES;

    view.setInt32(at, record.tile, true);
    out.set([+record.horizontal, +record.vertical, +record.rightDiagonal, +record.leftDiagonal, +record.inverted, record.longDiagonal], at + 4);
    view.setInt32(at + 10, record.customEdgeClass, true);
    view.setUint32(at + 14, RECORD_MARKER, true);
  });
  return out;
};

export const countBlendRecords = (tail: Uint8Array, run: BlendRecordRun | undefined): number => findBlendRecords(tail).count + (run?.count ?? 0);

export const addBlendRecordRun = (
  tail: Uint8Array,
  run: BlendRecordRun | undefined,
  from: number,
  records: readonly MapBlendRecord[],
  limit: number,
): BlendRecordRun | undefined => {
  if (!Array.isArray(records) || records.length > MAX_ADDED_BLEND_RECORDS) {
    throw new Error(l10n.t('The blend records to add must be a list'));
  }

  const count = countBlendRecords(tail, run);

  if (from !== count) {
    throw new Error(l10n.t('The blend records were made against {0} records, this map holds {1}', from, count));
  }
  if (count + records.length > limit) {
    throw new Error(l10n.t('This map\'s version indexes at most {0} blend records', limit.toLocaleString('en-US')));
  }

  const bytes = encodeBlendRecords(records);

  return records.length ? { bytes, count: (run?.count ?? 0) + records.length, previous: run } : run;
};

export const joinBlendRecordRuns = (tail: Uint8Array, run: BlendRecordRun | undefined): Uint8Array => {
  if (!run) {
    return tail;
  }

  const { start, count } = findBlendRecords(tail);
  const insertAt = start + count * RECORD_BYTES;
  const out = new Uint8Array(tail.length + run.count * RECORD_BYTES);
  let at = insertAt + run.count * RECORD_BYTES;

  out.set(tail.subarray(0, insertAt));
  for (let each: BlendRecordRun | undefined = run; each; each = each.previous) {
    at -= each.bytes.length;
    out.set(each.bytes, at);
  }
  out.set(tail.subarray(insertAt), insertAt + run.count * RECORD_BYTES);
  new DataView(out.buffer).setInt32(4, count + run.count + 1, true);
  return out;
};

export const appendBlendRecords = (tail: Uint8Array, from: number, records: readonly MapBlendRecord[], limit: number): Uint8Array =>
  joinBlendRecordRuns(tail, addBlendRecordRun(tail, undefined, from, records, limit));

export interface CompactedBlendRecords {
  tail: Uint8Array;
  remap?: Uint32Array;
}

export const dropUnusedBlendRecords = (tail: Uint8Array, kept: number, indexes: readonly ArrayLike<number>[]): CompactedBlendRecords => {
  const { start, count } = findBlendRecords(tail);

  if (count <= kept) {
    return { tail };
  }

  const isUsed = new Uint8Array(count + 1);

  for (const values of indexes) {
    for (let at = 0; at < values.length; at++) {
      if (values[at] <= count) {
        isUsed[values[at]] = 1;
      }
    }
  }

  const remap = new Uint32Array(count + 1);
  let next = 0;

  for (let index = 1; index <= count; index++) {
    remap[index] = index <= kept || isUsed[index] ? ++next : 0;
  }
  if (next === count) {
    return { tail };
  }

  const out = new Uint8Array(tail.length - (count - next) * RECORD_BYTES);
  let to = start + kept * RECORD_BYTES;

  out.set(tail.subarray(0, to));
  for (let index = kept + 1; index <= count; index++) {
    if (remap[index]) {
      out.set(tail.subarray(start + (index - 1) * RECORD_BYTES, start + index * RECORD_BYTES), to);
      to += RECORD_BYTES;
    }
  }
  out.set(tail.subarray(start + count * RECORD_BYTES), to);
  new DataView(out.buffer).setInt32(4, next + 1, true);
  return { tail: out, remap };
};
