import * as assert from 'assert';
import { createWriteHistory } from '../../core/createWriteHistory';

const UNIT = 'file:///unit.ini';
const WEAPON = 'file:///weapon.ini';

suite('createWriteHistory', () => {
  test('undoes a change only while its document is at the version the change left', () => {
    const history = createWriteHistory();
    const versions = new Map([[UNIT, 4]]);

    history.record([{ uri: UNIT, isCreated: false, version: 4 }]);

    const asWritten = history.check('undo', (uri) => versions.get(uri));

    versions.set(UNIT, 5);
    assert.deepStrictEqual([asWritten, history.check('undo', (uri) => versions.get(uri))], [
      { kind: 'run', uri: UNIT, files: [{ uri: UNIT, isCreated: false, version: 4 }] },
      { kind: 'changed', uri: UNIT },
    ]);
  });

  test('undoes older changes in turn, and redoes what it undid while nothing else changed the document', () => {
    const history = createWriteHistory();
    let version = 2;
    const read = () => version;
    const run = (command: 'undo' | 'redo') => {
      const check = history.check(command, read);

      if (check.kind === 'run') {
        version += 1;
        history.settle(command, read);
      }
      return check.kind;
    };

    history.record([{ uri: UNIT, isCreated: false, version: 2 }]);
    version = 3;
    history.record([{ uri: UNIT, isCreated: false, version: 3 }]);
    assert.deepStrictEqual([run('undo'), run('undo'), run('undo'), run('redo'), run('redo'), run('redo')], [
      'run',
      'run',
      'none',
      'run',
      'run',
      'none',
    ]);
  });

  test('runs a change of several files in its first edited file while every one is as the change left it', () => {
    const history = createWriteHistory();
    const versions = new Map([
      [UNIT, 7],
      [WEAPON, 2],
    ]);
    const read = (uri: string) => versions.get(uri);
    const change = [
      { uri: 'file:///new.ini', isCreated: true },
      { uri: UNIT, isCreated: false, version: 7 },
      { uri: WEAPON, isCreated: false, version: 2 },
    ];

    history.record(change);

    const asWritten = history.check('undo', read);

    versions.set(WEAPON, 3);
    assert.deepStrictEqual([asWritten, history.check('undo', read)], [
      { kind: 'run', uri: UNIT, files: change },
      { kind: 'changed', uri: WEAPON },
    ]);
  });

  test('lists the files an undo across files left as they were, and redoes it once every file moved', () => {
    const history = createWriteHistory();
    const versions = new Map([
      [UNIT, 7],
      [WEAPON, 2],
    ]);
    const read = (uri: string) => versions.get(uri);

    history.record([
      { uri: UNIT, isCreated: false, version: 7 },
      { uri: WEAPON, isCreated: false, version: 2 },
    ]);
    versions.set(UNIT, 8);
    assert.deepStrictEqual(
      history.settle('undo', read).map((file) => file.uri),
      [WEAPON],
    );
    assert.strictEqual(history.check('redo', read).kind, 'run');
  });

  test('offers to delete what a change that only created files wrote', () => {
    const history = createWriteHistory();
    const created = [{ uri: 'file:///new.ini', isCreated: true }];

    history.record(created);
    assert.deepStrictEqual(history.check('undo', () => undefined), { kind: 'created', files: created });
  });

  test('drops a change that only created files once they are deleted, and undoes the change before it next', () => {
    const history = createWriteHistory();

    history.record([{ uri: UNIT, isCreated: false, version: 2 }]);
    history.record([{ uri: 'file:///new.ini', isCreated: true }]);
    history.check('undo', () => 2);
    history.settle('undo', () => undefined);

    assert.deepStrictEqual(history.check('undo', () => 2), { kind: 'run', uri: UNIT, files: [{ uri: UNIT, isCreated: false, version: 2 }] });
  });

  test('forgets everything when the editor had nothing to undo', () => {
    const history = createWriteHistory();

    history.record([{ uri: UNIT, isCreated: false, version: 2 }]);
    history.record([{ uri: UNIT, isCreated: false, version: 3 }]);
    history.check('undo', () => 3);

    assert.deepStrictEqual([history.settle('undo', () => 3).length, history.check('undo', () => 3).kind], [1, 'none']);
  });
});
