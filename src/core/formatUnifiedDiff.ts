const MAX_TABLE_CELLS = 4_000_000;

interface DiffLine {
  kind: ' ' | '-' | '+';
  text: string;
  oldLine: number;
  newLine: number;
}

const diffMiddle = (before: readonly string[], after: readonly string[], oldStart: number, newStart: number): DiffLine[] => {
  const rows = before.length;
  const columns = after.length;

  if (!rows || !columns || rows * columns > MAX_TABLE_CELLS) {
    return [
      ...before.map((text, at): DiffLine => ({ kind: '-', text, oldLine: oldStart + at, newLine: newStart })),
      ...after.map((text, at): DiffLine => ({ kind: '+', text, oldLine: oldStart + rows, newLine: newStart + at })),
    ];
  }

  const lengths = new Uint32Array((rows + 1) * (columns + 1));

  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      lengths[i * (columns + 1) + j] =
        before[i] === after[j]
          ? lengths[(i + 1) * (columns + 1) + j + 1] + 1
          : Math.max(lengths[(i + 1) * (columns + 1) + j], lengths[i * (columns + 1) + j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;

  while (i < rows || j < columns) {
    if (i < rows && j < columns && before[i] === after[j]) {
      lines.push({ kind: ' ', text: before[i], oldLine: oldStart + i, newLine: newStart + j });
      i++;
      j++;
    } else if (i < rows && (j === columns || lengths[(i + 1) * (columns + 1) + j] >= lengths[i * (columns + 1) + j + 1])) {
      lines.push({ kind: '-', text: before[i], oldLine: oldStart + i, newLine: newStart + j });
      i++;
    } else {
      lines.push({ kind: '+', text: after[j], oldLine: oldStart + i, newLine: newStart + j });
      j++;
    }
  }
  return lines;
};

export const formatUnifiedDiff = (before: string, after: string, { context = 2, maxLines = 80 } = {}): string[] => {
  const old = before === '' ? [] : before.replace(/\r?\n$/, '').split(/\r?\n/);
  const next = after === '' ? [] : after.replace(/\r?\n$/, '').split(/\r?\n/);
  let head = 0;

  while (head < old.length && head < next.length && old[head] === next[head]) {
    head++;
  }

  let tail = 0;

  while (tail < old.length - head && tail < next.length - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) {
    tail++;
  }
  if (head === old.length && head === next.length) {
    return [];
  }

  const lines: DiffLine[] = [
    ...old.slice(0, head).map((text, at): DiffLine => ({ kind: ' ', text, oldLine: at, newLine: at })),
    ...diffMiddle(old.slice(head, old.length - tail), next.slice(head, next.length - tail), head, head),
    ...old.slice(old.length - tail).map((text, at): DiffLine => ({
      kind: ' ',
      text,
      oldLine: old.length - tail + at,
      newLine: next.length - tail + at,
    })),
  ];
  const changed = lines.flatMap((line, at) => (line.kind === ' ' ? [] : [at]));
  const hunks: { from: number; to: number }[] = [];

  for (const at of changed) {
    const from = Math.max(0, at - context);
    const to = Math.min(lines.length - 1, at + context);
    const last = hunks.at(-1);

    if (last && from <= last.to + 1) {
      last.to = Math.max(last.to, to);
    } else {
      hunks.push({ from, to });
    }
  }

  const formatted: string[] = [];

  for (const { from, to } of hunks) {
    const part = lines.slice(from, to + 1);
    const oldCount = part.filter(({ kind }) => kind !== '+').length;
    const newCount = part.filter(({ kind }) => kind !== '-').length;
    const oldFirst = part.find(({ kind }) => kind !== '+')?.oldLine ?? part[0].oldLine - 1;
    const newFirst = part.find(({ kind }) => kind !== '-')?.newLine ?? part[0].newLine - 1;

    formatted.push(`@@ -${oldFirst + 1},${oldCount} +${newFirst + 1},${newCount} @@`, ...part.map(({ kind, text }) => `${kind}${text}`));
  }
  return formatted.length > maxLines
    ? [...formatted.slice(0, maxLines), `… ${formatted.length - maxLines} more diff lines not shown`]
    : formatted;
};
