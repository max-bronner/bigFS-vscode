import * as assert from 'assert';
import type { NumericField } from '../../formats/particles/particleValueEdits';
import { groupFieldRows } from '../../webview/particles/groupFieldRows';

const toField = (keyword: string, line: number, part: string, value = 0): NumericField => ({
  id: `${keyword}#${line}:${part}`,
  line,
  token: 0,
  module: '',
  moduleIndex: -1,
  keyword,
  part,
  value,
  integer: true,
});

const describe = (fields: NumericField[]) =>
  groupFieldRows(fields).map((row) => (row.kind === 'colour' ? `colour ${row.keyword} ${row.frame ? 'with frame' : 'no frame'}` : `${row.field.keyword} ${row.field.part}`));

suite('Particle value rows', () => {
  test('a colour key is one row where its R stood, its frame in it', () => {
    const fields = [
      toField('Lifetime', 1, 'min'),
      ...['R', 'G', 'B', 'frame'].map((part) => toField('Color1', 2, part)),
      ...['R', 'G', 'B', 'frame'].map((part) => toField('Color2', 3, part)),
      toField('Alpha1', 4, 'min'),
    ];

    assert.deepStrictEqual(describe(fields), ['Lifetime min', 'colour Color1 with frame', 'colour Color2 with frame', 'Alpha1 min']);
  });

  test('the colour row carries the fields that post each channel', () => {
    const fields = ['R', 'G', 'B', 'frame'].map((part, index) => toField('color3', 5, part, index * 10));
    const [row] = groupFieldRows(fields);

    assert.ok(row.kind === 'colour');
    assert.deepStrictEqual([row.red.id, row.green.id, row.blue.id, row.frame?.id], fields.map((field) => field.id));
  });

  test('a colour line missing a channel keeps its numbers as rows of their own', () => {
    const fields = [toField('Color1', 2, 'R'), toField('Color1', 2, 'G')];

    assert.deepStrictEqual(describe(fields), ['Color1 R', 'Color1 G']);
  });

  test('a colour without a frame is still one row', () => {
    assert.deepStrictEqual(describe(['R', 'G', 'B'].map((part) => toField('Color1', 2, part))), ['colour Color1 no frame']);
  });
});
