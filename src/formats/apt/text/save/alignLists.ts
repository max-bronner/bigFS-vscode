import { toF32Bits } from '../numbers';
import type { ItemText } from '../textModel';
import { TextSaveError } from './textSaveError';
import { l10n } from '../../../../core/l10n';

export const alignLists = <T>(
  before: T[],
  after: T[],
  key: (entry: T) => string,
  kind: (entry: T) => string = () => '',
): [number | undefined, number | undefined][] => {
  const a = before.map(key);
  const b = after.map(key);
  let head = 0;

  while (head < a.length && head < b.length && a[head] === b[head]) {
    head++;
  }

  const columns = b.length - head + 1;
  const lengths = new Uint32Array((a.length - head + 1) * columns);
  const at = (i: number, j: number) => (i - head) * columns + (j - head);

  for (let i = a.length - 1; i >= head; i--) {
    for (let j = b.length - 1; j >= head; j--) {
      lengths[at(i, j)] =
        a[i] === b[j]
          ? lengths[at(i + 1, j + 1)] + 1
          : Math.max(lengths[at(i + 1, j)], lengths[at(i, j + 1)]);
    }
  }

  const pairs: [number | undefined, number | undefined][] = [];
  let gapA: number[] = [];
  let gapB: number[] = [];
  const flush = () => {
    const used = new Set<number>();

    for (const j of gapB) {
      const i = gapA.find(
        (each) => !used.has(each) && kind(before[each]) === kind(after[j]),
      );

      if (i === undefined) {
        pairs.push([undefined, j]);
      } else {
        used.add(i);
        pairs.push([i, j]);
      }
    }
    gapA
      .filter((each) => !used.has(each))
      .forEach((i) => pairs.push([i, undefined]));
    gapA = [];
    gapB = [];
  };
  let i = 0;
  let j = 0;

  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      flush();
      pairs.push([i++, j++]);
    } else if (
      j >= b.length ||
      (i < a.length && lengths[at(i + 1, j)] >= lengths[at(i, j + 1)])
    ) {
      gapA.push(i++);
    } else {
      gapB.push(j++);
    }
  }
  flush();
  return pairs;
};

export const checkAppended = (
  pairs: [number | undefined, number | undefined][],
  after: { line?: number }[],
  what: string,
): void => {
  let added: number | undefined;

  for (const [i, j] of pairs) {
    if (j === undefined) {
      continue;
    }
    if (i === undefined) {
      added ??= j;
    } else if (added !== undefined) {
      throw new TextSaveError(
        l10n.t('A new {0} goes after the existing ones', what),
        after[added].line,
      );
    }
  }
};

export const getAlignmentKey = (item: ItemText): string =>
  JSON.stringify(item, (key, value) =>
    key === 'offset' || key === 'line' || key === 'endLine' || key === 'block'
      ? undefined
      : typeof value === 'number' &&
          (!Number.isInteger(value) || Object.is(value, -0))
        ? toF32Bits(value)
        : value,
  );
