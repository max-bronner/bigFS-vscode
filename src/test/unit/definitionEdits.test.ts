import * as assert from 'assert';
import type { FileEdit } from '../../core/fileEdits';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const schema = loadSageIniSchema();

const FILE_URI = 'file:///mod/data/ini/fxlist.ini';
const USER_URI = 'file:///mod/data/ini/weapon.ini';

const toUri = (value: string) => ({ scheme: 'file', path: value.replace(/^file:\/\//, ''), fsPath: value.replace(/^file:\/\//, ''), toString: () => value });

const files = new Map<string, string[]>();

const openDocument = (uri: { toString(): string }) => ({ uri, version: 7, getText: () => (files.get(uri.toString()) ?? []).join('\r\n') });

const vscodeStub = {
  Uri: { parse: toUri },
  workspace: {
    openTextDocument: async (uri: { toString(): string }) => openDocument(uri),
    get textDocuments() {
      return [...files.keys()].map((key) => openDocument(toUri(key)));
    },
    asRelativePath: (uri: { path: string }) => uri.path,
  },
  window: {},
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { deleteDefinition, duplicateBlock, pasteIntoBlock, readBlockText, renameDefinition } = requireWithVscode(
  vscodeStub,
  () => require('../../services/definitions/definitionEdits') as typeof import('../../services/definitions/definitionEdits'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const FX_LIST = ['FXList TestBurst', '  ParticleSystem', '    Name = TestSparks', '  End', 'End'];
const WEAPON = ['Weapon TestSword', '  FireFX = TestBurst', 'End'];

const services = {
  archives: { isReadOnlyUri: () => false },
  documents: { parse: async (document: { getText(): string }) => parseSageIni(document.getText().split(/\r?\n/), schema), getSchema: async () => schema },
  parses: {
    getFile: async (uri: { toString(): string }) => {
      const lines = files.get(uri.toString()) ?? [];

      return { lines, parsed: parseSageIni(lines, schema) };
    },
  },
  index: {
    syncOpenDocuments: async () => undefined,
    findDefinitions: () => [],
    findReferences: () => [{ uri: toUri(USER_URI), line: 1, start: 11, end: 20, field: 'FireFX' }],
  },
  isDryRun: true,
} as never;

const seen = { namespace: 'FXList', name: 'TestBurst', uri: toUri(FILE_URI), path: 'data/ini/fxlist.ini', snapshot: { startLine: 0, lines: FX_LIST } } as never;

const applyTo = (uri: string, edits: readonly FileEdit[]) => {
  const out = [...(files.get(uri) ?? [])];

  for (const each of edits.filter((edit) => edit.uri === uri).reverse()) {
    if (each.kind === 'edit') {
      out.splice(each.edit.line, each.edit.remove, ...each.edit.insert);
    }
  }
  return out;
};

const CHANGED = ['FXList TestBurst', '  ParticleSystem', '    Name = OtherSparks', '  End', 'End'];

suite('Definition edits on a definition of any kind', () => {
  setup(() => {
    files.clear();
    files.set(FILE_URI, [...FX_LIST]);
    files.set(USER_URI, [...WEAPON]);
  });

  test("a block's text is read without the header's indent, and not once the definition changed", async () => {
    const read = await readBlockText(services, seen, 1);

    files.set(FILE_URI, CHANGED);
    assert.deepStrictEqual([read, await readBlockText(services, seen, 1)], [
      { text: 'ParticleSystem\r\n  Name = TestSparks\r\nEnd' },
      'The file changed since it was read',
    ]);
  });

  test('a nugget pasted into an FX list goes after the last block inside it, and nothing is pasted into a changed one', async () => {
    const pasted = await pasteIntoBlock(services, seen, 0, toUri(FILE_URI) as never, { text: 'Sound\r\n  Name = TestBang\r\nEnd' });

    assert.strictEqual(pasted.kind, 'applied');
    assert.deepStrictEqual(applyTo(FILE_URI, pasted.kind === 'applied' ? pasted.edits : []).slice(4, 7), ['  Sound', '    Name = TestBang', '  End']);

    files.set(FILE_URI, CHANGED);
    assert.strictEqual((await pasteIntoBlock(services, seen, 0, toUri(FILE_URI) as never, { text: 'Sound\r\nEnd' })).kind, 'stale');
  });

  test('a nugget is duplicated right after itself, and not in a changed definition', async () => {
    const duplicated = await duplicateBlock(services, seen, 1, toUri(FILE_URI) as never, {});

    assert.deepStrictEqual(applyTo(FILE_URI, duplicated.kind === 'applied' ? duplicated.edits : []), [
      ...FX_LIST.slice(0, 4),
      ...FX_LIST.slice(1, 4),
      'End',
    ]);

    files.set(FILE_URI, CHANGED);
    assert.strictEqual((await duplicateBlock(services, seen, 1, toUri(FILE_URI) as never, {})).kind, 'stale');
  });

  test('a definition is deleted whole, and not once it changed', async () => {
    const deleted = await deleteDefinition(services, seen);

    assert.deepStrictEqual(applyTo(FILE_URI, deleted.kind === 'applied' ? deleted.edits : []).filter(Boolean), []);

    files.set(FILE_URI, CHANGED);
    assert.strictEqual((await deleteDefinition(services, seen)).kind, 'stale');
  });

  test('a rename changes the header and every name referring to it, and nothing once the definition changed', async () => {
    const renamed = await renameDefinition(services, seen, toUri(FILE_URI) as never, { name: 'TestBlast', isAsking: false });
    const edits = renamed.kind === 'applied' ? renamed.edits : [];

    assert.deepStrictEqual([applyTo(FILE_URI, edits)[0], applyTo(USER_URI, edits)[1]], ['FXList TestBlast', '  FireFX = TestBlast']);

    files.set(FILE_URI, CHANGED);
    assert.strictEqual((await renameDefinition(services, seen, toUri(FILE_URI) as never, { name: 'TestBlast', isAsking: false })).kind, 'stale');
  });
});
