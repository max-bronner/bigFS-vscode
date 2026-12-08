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
