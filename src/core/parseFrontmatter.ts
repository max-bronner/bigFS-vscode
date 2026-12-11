export type FrontmatterValue = string | readonly FrontmatterValue[] | { readonly [key: string]: FrontmatterValue };

export interface Frontmatter {
  data: Record<string, FrontmatterValue>;
  body: string;
}

const MAX_LINES = 400;

interface Line {
  indent: number;
  text: string;
}

const KEY_LINE = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/;

const readScalar = (text: string): string => {
  const trimmed = text.trim();

  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
};

const readBlock = (lines: readonly Line[], start: number): [FrontmatterValue, number] => {
  const indent = lines[start].indent;

  if (lines[start].text.startsWith('- ') || lines[start].text === '-') {
    const items: FrontmatterValue[] = [];
    let index = start;

    while (index < lines.length && lines[index].indent === indent && lines[index].text.startsWith('-')) {
      const rest = lines[index].text.slice(1).trimStart();

      if (KEY_LINE.test(rest)) {
        const nested = [{ indent: indent + 2, text: rest }, ...lines.slice(index + 1)];
        const [value, next] = readBlock(nested, 0);

        items.push(value);
        index += next;
      } else {
        items.push(readScalar(rest));
        index += 1;
      }
    }
    return [items, index];
  }

  const map: Record<string, FrontmatterValue> = {};
  let index = start;

  while (index < lines.length && lines[index].indent === indent) {
    const match = KEY_LINE.exec(lines[index].text);

    if (!match) {
      break;
    }

    const [, key, value = ''] = match;

    index += 1;
    if (value === '|' || value === '>' || value === '|-' || value === '>-') {
      const folded: string[] = [];

      while (index < lines.length && lines[index].indent > indent) {
        folded.push(lines[index].text);
        index += 1;
      }
      map[key] = folded.join(value.startsWith('|') ? '\n' : ' ');
    } else if (value === '' && index < lines.length && lines[index].indent > indent) {
      const [nested, next] = readBlock(lines, index);

      map[key] = nested;
      index = next;
    } else if (value.startsWith('[') && value.endsWith(']')) {
      map[key] = value
        .slice(1, -1)
        .split(',')
        .map(readScalar)
        .filter((item) => item.length > 0);
    } else {
      map[key] = readScalar(value);
    }
  }
  return [map, index > start ? index : Math.max(index, start + 1)];
};

export const parseFrontmatter = (text: string): Frontmatter | undefined => {
  const source = text.startsWith('﻿') ? text.slice(1) : text;
  const all = source.split(/\r?\n/);

  if (all[0]?.trim() !== '---') {
    return undefined;
  }

  const end = all.findIndex((line, index) => index > 0 && line.trim() === '---');

  if (end < 0 || end > MAX_LINES) {
    return undefined;
  }

  const lines = all
    .slice(1, end)
    .filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'))
    .map((line) => ({ indent: line.length - line.trimStart().length, text: line.trim() }));
  const data: Record<string, FrontmatterValue> = {};
  let index = 0;

  while (index < lines.length) {
    const [value, next] = readBlock(lines, index);

    if (typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(data, value);
    }
    index = next;
  }

  return { data, body: all.slice(end + 1).join('\n').replace(/^\n+/, '') };
};
