import * as assert from 'assert';
import { findFileEditConflict } from '../../core/fileEdits';
import { planAppend } from '../../core/lineEdit';

suite('fileEdits', () => {
  test('appends after a blank line, ending an unended last line first', () => {
    assert.deepStrictEqual(
      [planAppend(['A', 'End', ''], ['B']), planAppend(['A', 'End'], ['B']), planAppend(['A', ''], ['B']), planAppend([''], ['B'])],
      [
        { line: 2, remove: 0, insert: ['', 'B'] },
        { line: 1, remove: 1, insert: ['End', '', 'B'] },
        { line: 1, remove: 0, insert: ['', 'B'] },
        { line: 0, remove: 1, insert: ['B'] },
      ],
    );
  });

  test('finds a file written twice or two overlapping edits of one file', () => {
    const edit = (uri: string, line: number, remove: number) => ({ kind: 'edit' as const, uri, version: 1, edit: { line, remove, insert: [] } });
    const create = (uri: string) => ({ kind: 'create' as const, uri, lines: [] });

    assert.deepStrictEqual(
      [
        findFileEditConflict([edit('a', 1, 1), edit('a', 4, 0), edit('b', 1, 1)]),
        findFileEditConflict([edit('a', 1, 2), edit('a', 2, 1)]),
        findFileEditConflict([create('a'), edit('a', 0, 0)]),
        findFileEditConflict([create('a'), create('a')]),
      ],
      [undefined, 'Two edits of a overlap', 'a is written twice', 'a is written twice'],
    );
  });
});
