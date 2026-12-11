import * as assert from 'assert';
import type { RecycledFile, RestoreResult } from '../../node/recycleBin';
import { requireWithVscode } from './requireWithVscode';

const warnings: string[] = [];
const contextValues: unknown[] = [];
const restoredPaths: string[] = [];
let results: Record<string, RestoreResult> = {};

const fakeVscode = {
  commands: {
    executeCommand: async (_command: string, _key: string, value: unknown) => void contextValues.push(value),
  },
  window: {
    showInformationMessage: async () => undefined,
    showWarningMessage: (message: string) => void warnings.push(message),
    setStatusBarMessage: () => undefined,
  },
};

const fakeRecycleBin = {
  restoreRecycledFile: async ({ originalPath }: RecycledFile): Promise<RestoreResult> => {
    const result = results[originalPath] ?? 'restored';

    if (result === 'restored') {
      restoredPaths.push(originalPath);
    }

    return result;
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { createArchiveDeleteUndo } = requireWithVscode(fakeVscode, () => {
  Object.assign(require('../../node/recycleBin') as object, fakeRecycleBin);

  return require('../../features/explorer/createArchiveDeleteUndo') as typeof import('../../features/explorer/createArchiveDeleteUndo');
});
/* eslint-enable @typescript-eslint/no-require-imports */

const toFile = (originalPath: string): RecycledFile => ({ originalPath, deletedAt: 0, recordPath: '', contentPath: '' });

suite('Undo of archive deletes', () => {
  setup(() => {
    warnings.length = 0;
    contextValues.length = 0;
    restoredPaths.length = 0;
    results = {};
  });

  test('restores one delete at a time, the newest first', async () => {
    const undo = createArchiveDeleteUndo();

    undo.add([toFile('a.big')]);
    undo.add([toFile('b.big'), toFile('c.big')]);

    await undo.undo();
    assert.deepStrictEqual(restoredPaths, ['b.big', 'c.big']);
    assert.strictEqual(contextValues.at(-1), true);

    await undo.undo();
    assert.deepStrictEqual(restoredPaths, ['b.big', 'c.big', 'a.big']);
    assert.strictEqual(contextValues.at(-1), false);
  });

  test('keeps what a taken path held back, and drops what the bin no longer has', async () => {
    const undo = createArchiveDeleteUndo();

    undo.add([toFile('taken.big'), toFile('gone.big'), toFile('fine.big')]);
    results = { 'taken.big': 'taken', 'gone.big': 'gone' };
    await undo.undo();

    assert.deepStrictEqual(restoredPaths, ['fine.big']);
    assert.match(warnings.join('\n'), /taken\.big.*name again[\s\S]*gone\.big.*no longer/);
    assert.strictEqual(contextValues.at(-1), true);

    results = {};
    await undo.undo();
    assert.deepStrictEqual(restoredPaths, ['fine.big', 'taken.big']);
    assert.strictEqual(contextValues.at(-1), false);
  });
});
