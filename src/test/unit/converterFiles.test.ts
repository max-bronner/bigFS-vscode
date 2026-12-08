import * as assert from 'assert';
import os from 'os';
import path from 'path';
import type { Uri } from 'vscode';
import { requireWithVscode } from './requireWithVscode';

const makeUri = (filePath: string): Uri =>
  ({ scheme: 'file', path: filePath, fsPath: filePath, toString: () => `file://${filePath}` }) as unknown as Uri;

let openDialogs = 0;
let picked: Uri[] | undefined;
const warnings: string[] = [];

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  Uri: {
    joinPath: (base: Uri, ...parts: string[]) => makeUri(path.posix.join(base.path, ...parts)),
  },
  window: {
    showOpenDialog: async () => {
      openDialogs++;
      return picked;
    },
    showWarningMessage: async (text: string) => {
      warnings.push(text);
      return undefined;
    },
  },
  workspace: {
    workspaceFolders: undefined,
    fs: { stat: () => Promise.reject(new Error('not there')) },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { collectConverterFiles, resolveOutputUris, noteDroppedCopies } = requireWithVscode(vscodeStub, () => ({
  noteDroppedCopies: (require('../../platform/noteDroppedCopies') as typeof import('../../platform/noteDroppedCopies'))
    .noteDroppedCopies,
  collectConverterFiles: (
    require('../../platform/collectConverterFiles') as typeof import('../../platform/collectConverterFiles')
  ).collectConverterFiles,
  resolveOutputUris: (require('../../platform/resolveOutputUris') as typeof import('../../platform/resolveOutputUris'))
    .resolveOutputUris,
}));
/* eslint-enable @typescript-eslint/no-require-imports */

suite('converter files', () => {
  setup(() => {
    openDialogs = 0;
    picked = undefined;
    warnings.length = 0;
  });

  test('an active editor on a file the converter does not take opens the picker instead', async () => {
    const strings = { extensions: ['str', 'csf'], kind: 'string tables' };

    picked = [makeUri('/mod/lotr.str')];

    const asked = await collectConverterFiles([], { ...strings, active: makeUri('/mod/object.ini') });

    assert.strictEqual(openDialogs, 1);
    assert.deepStrictEqual(asked?.accepted.map((uri) => uri.path), ['/mod/lotr.str']);
    assert.deepStrictEqual(warnings, []);

    const taken = await collectConverterFiles([], { ...strings, active: makeUri('/mod/Lotr.CSF') });

    assert.strictEqual(openDialogs, 1, 'a string table in the active editor needs no picker');
    assert.deepStrictEqual(taken?.accepted.map((uri) => uri.path), ['/mod/Lotr.CSF']);
  });

  test('two sources that would be written to one file are refused by name', async () => {
    const sources = [makeUri('/art/a.png'), makeUri('/art/A.tga'), makeUri('/art/b.png')];

    await assert.rejects(
      resolveOutputUris(sources, ['a.dds', 'A.dds', 'b.dds'], 'beside', () => true),
      /a\.png and A\.tga would both be written as A\.dds/,
    );

    const outputs = await resolveOutputUris(sources, ['a.dds', 'a2.dds', 'b.dds'], 'beside', () => true);

    assert.deepStrictEqual(outputs?.map((uri) => uri.path), ['/art/a.dds', '/art/a2.dds', '/art/b.dds']);
  });

  test('the copy of a dropped file is written to a folder asked for, never beside it in the temporary folder', async () => {
    const copy = makeUri(path.join(os.tmpdir(), 'bigfs-drop-Ab12Cd', 'intro.png'));
    const sources = [makeUri('/art/a.png'), copy];

    picked = [makeUri('/out')];

    const outputs = await resolveOutputUris(sources, ['a.dds', 'intro.dds'], 'beside', () => true);

    assert.strictEqual(openDialogs, 1);
    assert.deepStrictEqual(outputs?.map((uri) => uri.path), ['/art/a.dds', '/out/intro.dds']);

    const review = { errors: [], warnings: [], notes: [] as string[], hidden: [] };

    noteDroppedCopies(review, sources, 'beside');
    assert.match(review.notes.join(), /^1 of the files were dropped from outside VS Code/);
    noteDroppedCopies(review, sources, 'folder');
    noteDroppedCopies(review, [sources[0]], 'beside');
    assert.strictEqual(review.notes.length, 1);
  });
});
