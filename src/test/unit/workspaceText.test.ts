import * as assert from 'assert';
import { requireWithVscode } from './requireWithVscode';

const uriOf = (path: string) => ({ toString: () => `file:///${path}` });

const editors = new Map<string, string>();
const disk = new Map<string, Uint8Array>();
const reads: string[] = [];

const fakeVscode = {
  workspace: {
    get textDocuments() {
      return [...editors].map(([uri, text]) => ({ uri: { toString: () => uri }, getText: () => text }));
    },
    fs: {
      readFile: async (uri: { toString(): string }) => {
        reads.push(uri.toString());

        const bytes = disk.get(uri.toString());

        if (!bytes) {
          throw new Error('not there');
        }
        return bytes;
      },
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { readWorkspaceLines, createLineCache } = requireWithVscode(
  fakeVscode,
  () => require('../../services/ini/workspaceText') as typeof import('../../services/ini/workspaceText'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

suite('Workspace text', () => {
  setup(() => {
    editors.clear();
    disk.clear();
    reads.length = 0;
  });

  test('a file reads as lines of its open editor, unsaved edits included, else of its disk text, whatever its line endings', async () => {
    editors.set('file:///open.ini', 'Object A\r\n  Side = Men\nEnd\r\n');
    disk.set('file:///open.ini', new TextEncoder().encode('Object Old\nEnd'));
    disk.set('file:///closed.ini', new TextEncoder().encode('Object B\r\nEnd\n'));

    assert.deepStrictEqual(await readWorkspaceLines(uriOf('open.ini') as never), ['Object A', '  Side = Men', 'End', '']);
    assert.deepStrictEqual(await readWorkspaceLines(uriOf('closed.ini') as never), ['Object B', 'End', '']);
  });

  test('a line cache reads each file once however many ask; a forgiving one reads a file it cannot read as no lines', async () => {
    disk.set('file:///a.ini', new TextEncoder().encode('One\nTwo'));

    const linesOf = createLineCache();
    const [first, second] = await Promise.all([linesOf(uriOf('a.ini') as never), linesOf(uriOf('a.ini') as never)]);

    assert.deepStrictEqual(first, ['One', 'Two']);
    assert.strictEqual(first, second);
    await linesOf(uriOf('a.ini') as never);
    assert.deepStrictEqual(reads, ['file:///a.ini']);

    await assert.rejects(linesOf(uriOf('gone.ini') as never), /not there/);
    assert.deepStrictEqual(await createLineCache({ isForgiving: true })(uriOf('gone.ini') as never), []);
  });
});
