import * as assert from 'assert';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { requireWithVscode } from './requireWithVscode';

class FakeUri {
  readonly scheme = 'file';
  constructor(readonly fsPath: string) {}
  static joinPath(base: FakeUri, ...parts: string[]): FakeUri {
    return new FakeUri(path.join(base.fsPath, ...parts));
  }
}

const errors: string[] = [];
const warnings: string[] = [];
let picked: FakeUri | undefined;
let choice = 'Copy to Mod…';

const fakeVscode = {
  FileType: { File: 1, Directory: 2 },
  Uri: FakeUri,
  window: {
    showWarningMessage: async (message: string) => {
      warnings.push(message);
      return choice;
    },
    showErrorMessage: async (message: string) => void errors.push(message),
    showOpenDialog: async () => (picked ? [picked] : undefined),
  },
  workspace: {
    fs: {
      readDirectory: async (folder: FakeUri) => (await readdir(folder.fsPath, { withFileTypes: true })).map((entry) => [entry.name, entry.isFile() ? 1 : 2]),
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { canWriteCatalogue, chooseCatalogueTarget } = requireWithVscode(
  fakeVscode,
  () => require('../../features/assetCatalogue/chooseCatalogueTarget') as typeof import('../../features/assetCatalogue/chooseCatalogueTarget'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const source = (folder: string, kind: ArchiveSource['kind'], base = false) =>
  ({ id: path.basename(folder), label: path.basename(folder), baseUri: new FakeUri(folder), kind, base, external: false }) as unknown as ArchiveSource;

suite('Where a synced asset.dat is written', () => {
  let root: string;
  let install: string;
  let mod: string;

  setup(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'bigfs-catalogue-target-'));
    install = path.join(root, 'game');
    mod = path.join(root, 'mod');
    await mkdir(install);
    await mkdir(mod);
    await writeFile(path.join(install, 'lotrbfme2.exe'), '');
    errors.length = 0;
    warnings.length = 0;
    picked = undefined;
    choice = 'Copy to Mod…';
  });

  teardown(() => rm(root, { recursive: true, force: true }));

  test("a mod folder's catalogue is written over itself, an install's not unasked", async () => {
    const sources = [source(install, 'bfme2', true), source(mod, 'mod')];
    const modCatalogue = new FakeUri(path.join(mod, 'asset.dat'));
    const gameCatalogue = new FakeUri(path.join(install, 'asset.dat'));

    assert.strictEqual(await canWriteCatalogue(modCatalogue as never, sources), true);
    assert.strictEqual(await canWriteCatalogue(gameCatalogue as never, sources), false);
    assert.strictEqual(await chooseCatalogueTarget(modCatalogue as never, sources[1], sources), modCatalogue);
    assert.deepStrictEqual(warnings, []);
  });

  test("an install's catalogue goes into the mod folder picked, and a picked install is refused", async () => {
    const sources = [source(install, 'bfme2', true), source(mod, 'mod')];
    const gameCatalogue = new FakeUri(path.join(install, 'asset.dat'));

    picked = new FakeUri(mod);
    assert.strictEqual((await chooseCatalogueTarget(gameCatalogue as never, sources[0], sources))?.fsPath, path.join(mod, 'asset.dat'));
    assert.strictEqual(warnings.length, 1);

    picked = new FakeUri(path.join(install, 'data'));
    await mkdir(picked.fsPath);
    assert.strictEqual(await chooseCatalogueTarget(gameCatalogue as never, sources[0], sources), undefined);
    assert.strictEqual(errors.length, 1);
  });

  test("an install's catalogue is written over itself when Overwrite is chosen", async () => {
    const sources = [source(install, 'bfme2', true), source(mod, 'mod')];
    const gameCatalogue = new FakeUri(path.join(install, 'asset.dat'));

    choice = 'Overwrite';
    assert.strictEqual(await chooseCatalogueTarget(gameCatalogue as never, sources[0], sources), gameCatalogue);
  });

  test('a folder holding the game is an install even when no source names it', async () => {
    const elsewhere = path.join(root, 'copy');

    await mkdir(elsewhere);
    await writeFile(path.join(elsewhere, 'lotrbfme2ep1.exe'), '');
    assert.strictEqual(await canWriteCatalogue(new FakeUri(path.join(elsewhere, 'asset.dat')) as never, [source(mod, 'mod')]), false);
  });
});
