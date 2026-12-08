import * as assert from 'assert';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { requireWithVscode } from './requireWithVscode';

type FakeUri = { scheme: string; fsPath: string };

const fakeVscode = {
  FileType: { File: 1, Directory: 2 },
  Uri: {
    joinPath: (base: FakeUri, name: string): FakeUri => ({
      scheme: base.scheme,
      fsPath: `${base.fsPath}\\${name}`,
    }),
  },
  workspace: {
    fs: {
      readDirectory: async () => [
        ['asset.dat', 2],
        ['Asset.dat', 1],
        ['INI.big', 1],
      ],
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { findAssetCatalogue } = requireWithVscode(fakeVscode, () => require('../../services/archives/findAssetCatalogue') as typeof import('../../services/archives/findAssetCatalogue'));
/* eslint-enable @typescript-eslint/no-require-imports */

suite('The asset.dat of a source', () => {
  test('is found whatever its casing, under the name the folder spells', async () => {
    const source = { baseUri: { scheme: 'file', fsPath: 'C:\\Mod' } } as unknown as ArchiveSource;

    assert.strictEqual((await findAssetCatalogue(source))?.fsPath, 'C:\\Mod\\Asset.dat');
  });
});
