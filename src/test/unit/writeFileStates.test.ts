import * as assert from 'assert';
import type { Uri } from 'vscode';
import { requireWithVscode } from './requireWithVscode';

let applied: string[][] = [];
let documents: Map<string, { text: string; isDirty: boolean; saved: number }>;
let files: Set<string>;

class Position {
  constructor(
    public line: number,
    public character: number,
  ) {}
}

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

  createFile(uri: Uri, options: { contents: Uint8Array; overwrite?: boolean }, metadata: { label: string }) {
    this.parts.push(`create ${uri.toString()} [${metadata.label}]: ${Buffer.from(options.contents).toString('latin1')}`);
  }

  deleteFile(uri: Uri, _: unknown, metadata: { label: string }) {
    this.parts.push(`delete ${uri.toString()} [${metadata.label}]`);
  }

  replace(uri: Uri, range: Range, text: string, metadata: { label: string }) {
    this.parts.push(`replace ${uri.toString()} ${range.startLine}:${range.startCharacter}-${range.endLine}:${range.endCharacter} [${metadata.label}]: ${JSON.stringify(text)}`);
  }
}

const toUri = (text: string) => ({ toString: () => text }) as unknown as Uri;

const vscodeStub = {
  EndOfLine: { LF: 1, CRLF: 2 },
  Position,
  Range,
  WorkspaceEdit,
  workspace: {
    fs: {
      stat: async (uri: Uri) => {
        if (!files.has(uri.toString())) {
          throw new Error('missing');
        }
        return {};
      },
    },
    openTextDocument: async (uri: Uri) => {
      const document = documents.get(uri.toString())!;

      return {
        uri,
        eol: 2,
        encoding: 'windows1252',
        isDirty: document.isDirty,
        getText: () => document.text,
        save: async () => {
          document.saved++;
          return true;
        },
      };
    },
    applyEdit: async (edit: WorkspaceEdit) => {
      applied.push(edit.parts);
      return true;
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { writeFileStates } = requireWithVscode(
  vscodeStub,
  () => require('../../platform/writeFileStates') as typeof import('../../platform/writeFileStates'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

suite('Writing file states', () => {
  setup(() => {
    applied = [];
    files = new Set(['file:/mod/unit.ini', 'file:/mod/open.ini', 'file:/mod/map.map']);
    documents = new Map([
      ['file:/mod/unit.ini', { text: 'Object A\r\n  MaxHealth = 1\r\nEnd\r\n', isDirty: false, saved: 0 }],
      ['file:/mod/open.ini', { text: 'Weapon W\r\nEnd', isDirty: true, saved: 0 }],
    ]);
  });

  test('every file goes into one labelled workspace edit, so one undo takes it back', async () => {
    const written = await writeFileStates(
      [
        { uri: toUri('file:/mod/unit.ini'), state: { text: 'Object A\r\n  MaxHealth = 2\r\nEnd\r\n' } },
        { uri: toUri('file:/mod/new.ini'), state: { text: 'Weapon N\r\nEnd\r\n' } },
        { uri: toUri('file:/mod/map.map'), state: { bytes: Uint8Array.from([1, 2]) } },
        { uri: toUri('file:/mod/old.ini'), state: undefined },
      ],
      'Edit INI',
    );

    assert.strictEqual(written, true);
    assert.deepStrictEqual(applied, [
      [
        'replace file:/mod/unit.ini 1:0-2:0 [Edit INI]: "  MaxHealth = 2\\r\\n"',
        'create file:/mod/new.ini [Edit INI]: Weapon N\r\nEnd\r\n',
        'create file:/mod/map.map [Edit INI]: \u0001\u0002',
        'delete file:/mod/old.ini [Edit INI]',
      ],
    ]);
  });

  test('a document without unsaved edits is saved after the edit, one with unsaved edits is left for the user', async () => {
    await writeFileStates(
      [
        { uri: toUri('file:/mod/unit.ini'), state: { text: 'Object A\r\nEnd\r\n' } },
        { uri: toUri('file:/mod/open.ini'), state: { text: 'Weapon W\r\n  AttackRange = 5\r\nEnd' } },
      ],
      'Edit INI',
    );

    assert.strictEqual(documents.get('file:/mod/unit.ini')!.saved, 1);
    assert.strictEqual(documents.get('file:/mod/open.ini')!.saved, 0);
    assert.deepStrictEqual(applied[0], [
      'replace file:/mod/unit.ini 1:0-2:0 [Edit INI]: ""',
      'replace file:/mod/open.ini 1:0-1:0 [Edit INI]: "  AttackRange = 5\\r\\n"',
    ]);
  });

  test('lines added after the last line, or the last lines removed, change from the end of the line before', async () => {
    await writeFileStates([{ uri: toUri('file:/mod/open.ini'), state: { text: 'Weapon W\r\nEnd\r\nWeapon X\r\nEnd' } }], 'Add');
    await writeFileStates([{ uri: toUri('file:/mod/open.ini'), state: { text: 'Weapon W' } }], 'Cut');

    assert.deepStrictEqual(applied, [
      ['replace file:/mod/open.ini 1:3-1:3 [Add]: "\\r\\nWeapon X\\r\\nEnd"'],
      ['replace file:/mod/open.ini 0:8-1:3 [Cut]: ""'],
    ]);
  });
});
