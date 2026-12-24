import { parseIniNumber } from './particleDefinitions';
import type { IniDefinition } from './particleDefinitions';

export interface NumericField {
  id: string;
  line: number;
  token: number;
  module: string;
  moduleIndex: number;
  keyword: string;
  part: string;
  value: number;
  integer: boolean;
}

const partNames = (keyword: string, count: number): string[] => {
  const key = keyword.toLowerCase();

  if (/^color[1-8]$/.test(key)) {
    return ['R', 'G', 'B', 'frame'];
  }
  if (/^alpha[1-8]$/.test(key)) {
    return ['min', 'max', 'frame'];
  }
  if (count === 3) {
    return ['X', 'Y', 'Z'];
  }
  if (count === 2) {
    return ['min', 'max'];
  }
  return Array.from({ length: count }, (_, index) =>
    count > 1 ? `${index + 1}` : '',
  );
};

const countEarlier = (keys: string[], index: number): number =>
  keys.slice(0, index).filter((key) => key === keys[index]).length;

export const findNumericFields = (definition: IniDefinition): NumericField[] => {
  const slots = definition.modules.map((module) => module.slot.toLowerCase());
  const lineKeys = definition.lines.map((line) => {
    const slot =
      line.moduleIndex < 0
        ? ''
        : `${slots[line.moduleIndex]}#${countEarlier(slots, line.moduleIndex)}`;

    return `${slot}/${line.keyword.text.toLowerCase()}`;
  });

  return definition.lines.flatMap((line, lineIndex) => {
    const parts = partNames(line.keyword.text, line.values.length);
    const lineId = `${lineKeys[lineIndex]}#${countEarlier(lineKeys, lineIndex)}`;

    return line.values.flatMap((value, token) => {
      const number = parseIniNumber(value.text);

      if (isNaN(number)) {
        return [];
      }

      const part = parts[token] ?? `${token + 1}`;

      return [
        {
          id: `${lineId}:${token}`,
          line: line.line,
          token,
          module: line.module
            ? line.module === line.moduleType
              ? line.module
              : `${line.module} = ${line.moduleType}`
            : '',
          moduleIndex: line.moduleIndex,
          keyword: line.keyword.text,
          part,
          value: number,
          integer:
            part === 'frame' ||
            /^(color[1-8]|burstcount|burstdelay|lifetime|systemlifetime|initialdelay|totalframes|framesperrow|sortlevel)$/i.test(
              line.keyword.text,
            ),
        },
      ];
    });
  });
};

export const formatIniNumber = (value: number, integer: boolean): string => {
  if (integer || Number.isInteger(value)) {
    return String(Math.round(value));
  }
  return String(Number(value.toFixed(4)));
};

export interface ValueEdit {
  line: number;
  start: number;
  end: number;
  text: string;
}

const formatToken = (definition: IniDefinition, field: NumericField, value: number) => {
  const token = definition.lines.find((line) => line.line === field.line)!.values[field.token];
  const prefix = /^[A-Za-z]:/.exec(token.text)?.[0] ?? '';
  const suffix = token.text.endsWith('%') ? '%' : '';

  return { token, text: prefix + formatIniNumber(value, field.integer) + suffix };
};

export const prunePendingValues = (
  definition: IniDefinition,
  values: Map<string, number>,
): number => {
  const fields = new Map(findNumericFields(definition).map((field) => [field.id, field]));
  let gone = 0;

  for (const [id, value] of [...values]) {
    const field = fields.get(id);

    if (!field) {
      gone += 1;
      values.delete(id);
      continue;
    }

    const { token, text } = formatToken(definition, field, value);

    if (field.value === value || token.text === text) {
      values.delete(id);
    }
  }
  return gone;
};

export const computeValueEdits = (
  definition: IniDefinition,
  values: ReadonlyMap<string, number>,
): ValueEdit[] =>
  findNumericFields(definition).flatMap((field) => {
    const value = values.get(field.id);

    if (value === undefined || value === field.value) {
      return [];
    }

    const { token, text } = formatToken(definition, field, value);

    return [{ line: field.line, start: token.start, end: token.end, text }];
  });

export const applyValueEdits = (text: string, edits: ValueEdit[]): string => {
  const lines = text.split(/\r?\n/);
  const newline = /\r\n/.test(text) ? '\r\n' : '\n';

  [...edits]
    .sort((a, b) => b.line - a.line || b.start - a.start)
    .forEach((edit) => {
      const line = lines[edit.line];

      lines[edit.line] =
        line.slice(0, edit.start) + edit.text + line.slice(edit.end);
    });
  return lines.join(newline);
};
