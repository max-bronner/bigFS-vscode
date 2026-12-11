const MAX_DIFF_STEPS = 2_000_000;

export interface LineChanges {
  added: number;
  removed: number;
  isEstimate?: boolean;
}

const splitLines = (text: string): string[] =>
  text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/);

const findEditDistance = (before: Int32Array, after: Int32Array): { distance: number; isComplete: boolean } => {
  const n = before.length;
  const m = after.length;
  const offset = n + m + 1;
  const furthest = new Int32Array(2 * offset + 1);
  let steps = 0;

  for (let distance = 0; distance <= n + m; distance++) {
    for (let k = -distance; k <= distance; k += 2) {
      let x =
        k === -distance || (k !== distance && furthest[offset + k - 1] < furthest[offset + k + 1])
          ? furthest[offset + k + 1]
          : furthest[offset + k - 1] + 1;
      let y = x - k;

      while (x < n && y < m && before[x] === after[y]) {
        x++;
        y++;
        steps++;
      }
      furthest[offset + k] = x;

      if (x >= n && y >= m) {
        return { distance, isComplete: true };
      }
    }

    steps += distance + 1;

    if (steps > MAX_DIFF_STEPS) {
      return { distance: distance + 1, isComplete: false };
    }
  }
  return { distance: n + m, isComplete: true };
};

export const countLineChanges = (before: string, after: string): LineChanges => {
  const ids = new Map<string, number>();
  const toIds = (lines: readonly string[]): Int32Array =>
    Int32Array.from(lines, (line) => {
      let id = ids.get(line);

      if (id === undefined) {
        id = ids.size;
        ids.set(line, id);
      }
      return id;
    });
  const old = toIds(splitLines(before));
  const next = toIds(splitLines(after));
  let head = 0;

  while (head < old.length && head < next.length && old[head] === next[head]) {
    head++;
  }

  let tail = 0;

  while (
    tail < old.length - head &&
    tail < next.length - head &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  ) {
    tail++;
  }

  const removedSpan = old.subarray(head, old.length - tail);
  const addedSpan = next.subarray(head, next.length - tail);

  if (!removedSpan.length || !addedSpan.length) {
    return { added: addedSpan.length, removed: removedSpan.length };
  }

  const counts = new Int32Array(ids.size * 2);

  removedSpan.forEach((id) => counts[id * 2]++);
  addedSpan.forEach((id) => counts[id * 2 + 1]++);

  const sharedBefore = removedSpan.filter((id) => counts[id * 2 + 1] > 0);
  const sharedAfter = addedSpan.filter((id) => counts[id * 2] > 0);
  const { distance, isComplete } =
    sharedBefore.length && sharedAfter.length
      ? findEditDistance(sharedBefore, sharedAfter)
      : { distance: sharedBefore.length + sharedAfter.length, isComplete: true };
  let kept = (sharedBefore.length + sharedAfter.length - distance) / 2;

  if (!isComplete) {
    let alike = 0;

    for (let id = 0; id < ids.size; id++) {
      alike += Math.min(counts[id * 2], counts[id * 2 + 1]);
    }
    kept = Math.floor(Math.min(kept, alike));
  }

  return {
    added: addedSpan.length - kept,
    removed: removedSpan.length - kept,
    ...(isComplete ? {} : { isEstimate: true }),
  };
};
