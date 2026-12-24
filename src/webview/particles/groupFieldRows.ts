import type { NumericField } from '../../formats/particles/particleValueEdits';

export type FieldRow =
  | { kind: 'value'; field: NumericField }
  | { kind: 'colour'; keyword: string; red: NumericField; green: NumericField; blue: NumericField; frame?: NumericField };

const COLOUR_KEY = /^color[1-8]$/i;

export const groupFieldRows = (fields: readonly NumericField[]): FieldRow[] => {
  const rows: FieldRow[] = [];
  const colourLines = new Map<number, NumericField[]>();

  for (const field of fields) {
    if (COLOUR_KEY.test(field.keyword)) {
      colourLines.set(field.line, [...(colourLines.get(field.line) ?? []), field]);
    }
  }
  for (const field of fields) {
    const line = COLOUR_KEY.test(field.keyword) ? colourLines.get(field.line) : undefined;
    const part = (name: string) => line?.find((each) => each.part === name);
    const [red, green, blue] = [part('R'), part('G'), part('B')];

    if (!line || !red || !green || !blue) {
      rows.push({ kind: 'value', field });
    } else if (field === line[0]) {
      rows.push({ kind: 'colour', keyword: field.keyword, red, green, blue, frame: part('frame') });
    }
  }
  return rows;
};
