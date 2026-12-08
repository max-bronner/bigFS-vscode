import * as assert from 'assert';
import type { TextDocument } from 'vscode';
import { requireWithVscode } from './requireWithVscode';

let applied: { uri: string; range: number[]; text: string }[] = [];

class Range {
  constructor(
    public startLine: number,
    public startCharacter: number,
    public endLine: number,
    public endCharacter: number,
  ) {}
}

class WorkspaceEdit {
  public changes: { uri: string; range: Range; text: string }[] = [];

  replace(uri: { toString(): string }, range: Range, text: string) {
    this.changes.push({ uri: uri.toString(), range, text });
  }
}

const vscodeStub = {
  EndOfLine: { LF: 1, CRLF: 2 },
  Range,
  WorkspaceEdit,
  workspace: {
    applyEdit: async (edit: WorkspaceEdit) => {
      applied.push(
        ...edit.changes.map(({ uri, range, text }) => ({
          uri,
          range: [range.startLine, range.startCharacter, range.endLine, range.endCharacter],
          text,
        })),
      );
      return true;
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { applyLineEdit } = requireWithVscode(
  vscodeStub,
  () => require('../../platform/applyLineEdit') as typeof import('../../platform/applyLineEdit'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const createDocument = (text: string, version: number, eol = 1, encoding = 'utf8') =>
  ({ uri: { toString: () => 'file:///unit.ini' }, version, isClosed: false, eol, encoding, getText: () => text }) as unknown as TextDocument;

suite('applyLineEdit', () => {
  setup(() => {
    applied = [];
  });

  test('writes the lines in the document line endings', async () => {
    const document = createDocument('Object A\r\n  Side = Men\r\nEnd', 3, 2);

    assert.strictEqual(await applyLineEdit(document, 3, { line: 1, remove: 1, insert: ['  Side = Elves'] }), 'applied');
    assert.deepStrictEqual(applied, [{ uri: 'file:///unit.ini', range: [1, 0, 2, 0], text: '  Side = Elves\r\n' }]);
  });

  test('refuses a document changed since the edit was planned', async () => {
    const document = createDocument('Object A\n  Side = Men\nEnd', 4);

    assert.strictEqual(await applyLineEdit(document, 3, { line: 1, remove: 1, insert: ['  Side = Elves'] }), 'stale');
    assert.deepStrictEqual(applied, []);
  });

  test('writes nothing when the lines already read so', async () => {
    const document = createDocument('Object A\n  Side = Men\nEnd', 3);

    assert.strictEqual(await applyLineEdit(document, 3, { line: 1, remove: 1, insert: ['  Side = Men'] }), 'unchanged');
    assert.deepStrictEqual(applied, []);
  });

  test('spells bytes 0x80-0x9F as the document encoding holds them', async () => {
    const document = createDocument('Object A\n  Side = Men\nEnd', 3, 1, 'iso88591');

    assert.strictEqual(await applyLineEdit(document, 3, { line: 1, remove: 1, insert: ['  Side = \u20ac'] }), 'applied');
    assert.deepStrictEqual(applied, [{ uri: 'file:///unit.ini', range: [1, 0, 2, 0], text: '  Side = \u0080\n' }]);
  });
});
