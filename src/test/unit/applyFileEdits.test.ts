import * as assert from 'assert';
import { decodeIniText } from '../../core/windows1252';
import { requireWithVscode } from './requireWithVscode';

let applied: string[][] = [];
let documents: Map<string, { text: string; version: number; eol: number; encoding?: string }>;
let created: Map<string, Buffer>;
let files: Set<string>;

class Range {
  constructor(
    public startLine: number,
    public startCharacter: number,
    public endLine: number,
    public endCharacter: number,
  ) {}
}

class WorkspaceEdit {
  public parts: string[] = [];

  createFile(uri: { toString(): string }, options: { contents: Uint8Array }) {
    this.parts.push(`create ${uri.toString()}: ${Buffer.from(options.contents).toString('latin1')}`);
    created.set(uri.toString(), Buffer.from(options.contents));
  }

  replace(uri: { toString(): string }, range: Range, text: string) {
    this.parts.push(`replace ${uri.toString()} ${range.startLine}-${range.endLine}: ${text}`);
  }
}

const toUri = (text: string) => ({ toString: () => text });

const vscodeStub = {
  EndOfLine: { LF: 1, CRLF: 2 },
  Range,
  WorkspaceEdit,
  Uri: { parse: toUri },
  workspace: {
    fs: {
      stat: async (uri: { toString(): string }) => {
        if (!files.has(uri.toString())) {
          throw new Error('missing');
        }
        return {};
      },
    },
    openTextDocument: async (uri: { toString(): string }) => {
      const document = documents.get(uri.toString())!;

      return {
        uri,
        isClosed: false,
        version: document.version,
        eol: document.eol,
        encoding: document.encoding ?? 'utf8',
        getText: () => document.text,
      };
    },
    applyEdit: async (edit: WorkspaceEdit) => {
      applied.push(edit.parts);
      return true;
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { applyFileEdits } = requireWithVscode(
  vscodeStub,
  () => require('../../platform/applyFileEdits') as typeof import('../../platform/applyFileEdits'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const REWIRE = { kind: 'edit' as const, uri: 'file:///mod/unit.ini', version: 3, edit: { line: 1, remove: 1, insert: ['  Weapon = Copy'] } };
const CREATE = { kind: 'create' as const, uri: 'file:///mod/weapon.ini', lines: ['Weapon Copy', 'End'] };

suite('applyFileEdits', () => {
  setup(() => {
    applied = [];
    created = new Map();
    documents = new Map([['file:///mod/unit.ini', { text: 'Object A\n  Weapon = Sword\nEnd\n', version: 3, eol: 1 }]]);
    files = new Set(['file:///mod/unit.ini']);
  });

  test('writes every file of an action as one workspace edit', async () => {
    assert.strictEqual(await applyFileEdits([CREATE, REWIRE], 'Editable copy of Sword'), 'applied');
    assert.deepStrictEqual(applied, [
      ['create file:///mod/weapon.ini: Weapon Copy\r\nEnd\r\n', 'replace file:///mod/unit.ini 1-2:   Weapon = Copy\n'],
    ]);
  });

  test('writes nothing when one document changed since the action was planned', async () => {
    documents.get('file:///mod/unit.ini')!.version = 4;

    assert.strictEqual(await applyFileEdits([CREATE, REWIRE], 'Editable copy of Sword'), 'stale');
    assert.deepStrictEqual(applied, []);
  });

  test('writes nothing when a file to create is there already', async () => {
    files.add(CREATE.uri);

    assert.strictEqual(await applyFileEdits([CREATE, REWIRE], 'Editable copy of Sword'), 'stale');
    assert.deepStrictEqual(applied, []);
  });

  test("writes new files first, then each document's edits side by side", async () => {
    const insert = { ...REWIRE, edit: { line: 3, remove: 0, insert: ['  Behavior = X'] } };

    assert.strictEqual(await applyFileEdits([insert, CREATE, REWIRE], 'Recipe'), 'applied');
    assert.deepStrictEqual(applied, [
      [
        'create file:///mod/weapon.ini: Weapon Copy\r\nEnd\r\n',
        'replace file:///mod/unit.ini 3-3:   Behavior = X\n',
        'replace file:///mod/unit.ini 1-2:   Weapon = Copy\n',
      ],
    ]);
  });

  test('refuses edits that overlap', async () => {
    assert.strictEqual(await applyFileEdits([REWIRE, REWIRE], 'Twice'), 'failed');
    assert.deepStrictEqual(applied, []);
  });

  const HIGH_BYTES = Buffer.from([0x3b, 0x20, 0x92, 0x80]);

  test('a created file keeps bytes 0x80-0x9F read either way', async () => {
    const fromLatin1 = { ...CREATE, lines: [HIGH_BYTES.toString('latin1')] };
    const fromWindows1252 = { ...CREATE, uri: 'file:///mod/other.ini', lines: [decodeIniText(HIGH_BYTES)] };

    assert.strictEqual(await applyFileEdits([fromLatin1, fromWindows1252], 'Copy'), 'applied');

    const expected = Buffer.concat([HIGH_BYTES, Buffer.from('\r\n')]);

    assert.deepStrictEqual(created.get(CREATE.uri), expected);
    assert.deepStrictEqual(created.get('file:///mod/other.ini'), expected);
  });

  test('text appended to a Latin-1 document is spelled as that document holds its bytes', async () => {
    documents.set('file:///mod/weapon.ini', { text: 'Weapon A\nEnd\n', version: 1, eol: 1, encoding: 'iso88591' });

    const append = {
      kind: 'edit' as const,
      uri: 'file:///mod/weapon.ini',
      version: 1,
      edit: { line: 2, remove: 0, insert: [decodeIniText(HIGH_BYTES)] },
    };

    assert.strictEqual(await applyFileEdits([append], 'Copy'), 'applied');
    assert.deepStrictEqual(applied, [[`replace file:///mod/weapon.ini 2-2: ${HIGH_BYTES.toString('latin1')}\n`]]);
  });
});
