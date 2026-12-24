export interface LineEdit {
  line: number;
  remove: number;
  insert: string[];
}

export const isLineEditUnchanged = (lines: readonly string[], edit: LineEdit): boolean =>
  edit.remove === edit.insert.length && edit.insert.every((text, at) => lines[edit.line + at] === text);

export const planAppend = (lines: readonly string[], block: readonly string[]): LineEdit => {
  const last = lines.length - 1;

  if (last < 0 || (last === 0 && lines[0] === '')) {
    return { line: 0, remove: lines.length, insert: [...block] };
  }
  if (lines[last] !== '') {
    return { line: last, remove: 1, insert: [lines[last], '', ...block] };
  }
  return { line: last, remove: 0, insert: lines[last - 1] === '' ? [...block] : ['', ...block] };
};

export const editLines = (lines: readonly string[], { line, remove, insert }: LineEdit): string[] => {
  const changed = [...lines];

  changed.splice(line, remove, ...insert);
  return changed;
};

export const mergeLineEdits = (lines: readonly string[], edits: readonly LineEdit[]): LineEdit | undefined => {
  if (!edits.length) {
    return undefined;
  }

  const start = Math.min(...edits.map((each) => each.line));
  const end = Math.max(...edits.map((each) => each.line + each.remove));
  const changed = [...lines];

  [...edits].sort((a, b) => b.line - a.line).forEach((each) => changed.splice(each.line, each.remove, ...each.insert));

  const growth = edits.reduce((sum, each) => sum + each.insert.length - each.remove, 0);

  return { line: start, remove: end - start, insert: changed.slice(start, end + growth) };
};

export const chainLineEdits = (original: readonly string[], first: LineEdit, second: LineEdit): LineEdit => {
  const final = editLines(editLines(original, first), second);
  const start = Math.min(first.line, second.line);

  return { line: start, remove: original.length - start, insert: final.slice(start) };
};

export const trimTrailingEmptyLines = (lines: readonly string[]): string[] => {
  let end = lines.length;

  while (end && lines[end - 1] === '') {
    end -= 1;
  }
  return lines.slice(0, end);
};
