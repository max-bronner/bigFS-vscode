import * as assert from 'assert';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { EventEmitter } from 'vscode';
import type { CatalogueChange } from '../../features/assetCatalogue/catalogueChange';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { requireWithVscode } from './requireWithVscode';

class FakeUri {
  readonly scheme = 'file';
  constructor(readonly fsPath: string) {}
  static joinPath(base: FakeUri, ...parts: string[]): FakeUri {
    return new FakeUri(path.join(base.fsPath, ...parts));
  }
}

class FakeTabInputCustom {
  constructor(readonly uri: FakeUri) {}
}

const shown: string[] = [];
const asked: string[] = [];
let activeInput: unknown;

const fakeVscode = {
  FileType: { File: 1, Directory: 2 },
  Uri: FakeUri,
  TabInputCustom: FakeTabInputCustom,
  window: {
    tabGroups: {
      get activeTabGroup() {
        return { activeTab: { input: activeInput } };
      },
    },
    showInformationMessage: async (message: string) => void shown.push(message),
    showErrorMessage: async (message: string) => void shown.push(message),
    showWarningMessage: async (message: string) => {
      asked.push(message);
      return 'Restore';
    },
  },
  workspace: {
    fs: {
      readDirectory: async (folder: FakeUri) =>
        (await readdir(folder.fsPath)).map((name) => [name, 1]),
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { restoreAssetCatalogue } = requireWithVscode(fakeVscode, () => require('../../features/assetCatalogue/restoreAssetCatalogue') as typeof import('../../features/assetCatalogue/restoreAssetCatalogue'));
/* eslint-enable @typescript-eslint/no-require-imports */

suite('Restore Original asset.dat', () => {
  let directory: string;

  setup(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'bigfs-restore-'));
    shown.length = 0;
    asked.length = 0;
  });

  teardown(() => rm(directory, { recursive: true, force: true }));

  test('from the Command Palette, leaves the file of another custom editor alone', async () => {
    const model = path.join(directory, 'model.w3d');

    await writeFile(model, 'edited');
    await writeFile(`${model}.org`, 'kept by another tool');
    activeInput = new FakeTabInputCustom(new FakeUri(model));

    await restoreAssetCatalogue(
      undefined,
      { getSources: () => [] } as unknown as ArchiveModel,
      { fire: () => undefined } as unknown as EventEmitter<CatalogueChange>,
    );

    assert.match(shown[0] ?? '', /works on an asset\.dat on disk/);
    assert.deepStrictEqual(asked, []);
    assert.strictEqual(await readFile(model, 'utf-8'), 'edited');
  });
});
