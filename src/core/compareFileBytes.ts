import { countLineChanges } from './countLineChanges';
import type { LineChanges } from './countLineChanges';
import { isSameBytes } from './isSameBytes';
import { looksBinary } from './looksBinary';
import { decodeIniText } from './windows1252';

export const TEXT_FILE_PATTERN = /\.(ini|inc|bhav|str|wnd|txt|lua|xml|cfg|csv)$/i;

export const MAX_COUNTED_BYTES = 32 * 1024 * 1024;

export interface FileComparison {
  isSame: boolean;
  isText: boolean;
  lines?: LineChanges;
}

export const compareFileBytes = (
  name: string,
  original: Uint8Array | undefined,
  changed: Uint8Array,
): FileComparison => {
  if (original && isSameBytes(original, changed)) {
    return { isSame: true, isText: TEXT_FILE_PATTERN.test(name) };
  }

  const isText = TEXT_FILE_PATTERN.test(name) && !looksBinary(changed) && !(original && looksBinary(original));

  if (!isText || changed.length > MAX_COUNTED_BYTES || (original?.length ?? 0) > MAX_COUNTED_BYTES) {
    return { isSame: false, isText };
  }
  return {
    isSame: false,
    isText,
    lines: countLineChanges(original ? decodeIniText(original) : '', decodeIniText(changed)),
  };
};
