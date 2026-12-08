import * as assert from 'assert';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { requireWithVscode } from './requireWithVscode';

class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}

class Range {
  constructor(
    readonly start: Position,
    readonly end: Position,
  ) {}
}

class WorkspaceEdit {
  readonly inserts: { uri: string; text: string }[] = [];

  insert(uri: { toString(): string }, _at: Position, text: string) {
    this.inserts.push({ uri: uri.toString(), text });
  }
}

const createDocument = (uri: string, text: string) => {
  const lines = text.split('\r\n');

  return {
    uri: { toString: () => uri, path: uri },
    eol: 2,
    lineCount: lines.length,
    lineAt: (line: number) => ({ text: lines[line], range: { end: new Position(line, lines[line].length) } }),
  };
};

const UNIT = createDocument('file:///mod/dup.ini', 'Object DupTester\r\n  DisplayName = OBJECT:DupTester\r\nEnd');
const TABLE = createDocument('file:///mod/dup.str', 'OBJECT:DupTester\r\n"Tester"\r\nEND\r\n');
const documents = new Map([UNIT, TABLE].map((document) => [document.uri.toString(), document]));

const handlers = new Map<string, (...args: unknown[]) => unknown>();
const applied: WorkspaceEdit[] = [];

const fakeVscode = {
  Disposable: class {},
  EndOfLine: { LF: 1, CRLF: 2 },
  CodeActionKind: { Refactor: 'refactor' },
  CodeAction: class {},
  Position,
  Range,
  Selection: Range,
  WorkspaceEdit,
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(id, handler);
      return { dispose: () => undefined };
    },
  },
  languages: { registerCodeActionsProvider: () => ({ dispose: () => undefined }) },
  window: {
    activeTextEditor: undefined,
    showTextDocument: async () => ({ selection: undefined, revealRange: () => undefined }),
    showInformationMessage: async () => undefined,
    showErrorMessage: async () => undefined,
  },
  workspace: {
    openTextDocument: async (uri: { toString(): string }) => documents.get(uri.toString()),
    applyEdit: async (edit: WorkspaceEdit) => {
      applied.push(edit);
      return true;
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { registerDuplicateDefinition } = requireWithVscode(
  fakeVscode,
  () => require('../../features/iniLanguage/duplicateDefinition') as typeof import('../../features/iniLanguage/duplicateDefinition'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const parsed = {
  blocks: [{ keyword: 'Object', name: 'DupTester', startLine: 0, endLine: 2, isClosed: true }],
};

suite('Duplicate definition command', () => {
  test("waits for the index before looking for the label's string table, so a copy made while it reads still gets its text", async () => {
    let isTableRead = false;
    const index = {
      whenReady: async () => {
        isTableRead = true;
      },
      findDefinitions: () => [],
      findString: (label: string) =>
        isTableRead && label === 'OBJECT:DupTester' ? { uri: TABLE.uri, line: 0, text: 'Tester' } : undefined,
    } as unknown as SageIniIndex;

    registerDuplicateDefinition([], { parse: async () => parsed } as unknown as SageIniDocuments, index);

    const result = (await handlers.get('bigfs.duplicateDefinition')!(UNIT.uri, 0, 'DupTesterElite')) as { labels: string[] };

    assert.deepStrictEqual(result.labels, ['OBJECT:DupTesterElite']);
    assert.deepStrictEqual(
      applied[0].inserts.map((insert) => insert.uri),
      ['file:///mod/dup.ini', 'file:///mod/dup.str'],
    );
  });
});
