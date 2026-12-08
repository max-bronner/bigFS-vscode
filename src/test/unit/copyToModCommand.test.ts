import * as assert from 'assert';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { Memento } from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import type { ExplorerSelection } from '../../services/archives/explorerSelection';
import { requireWithVscode } from './requireWithVscode';

class FakeUri {
  readonly scheme = 'file';
  readonly path: string;

  private constructor(readonly fsPath: string) {
    this.path = fsPath.replace(/\\/g, '/');
  }

  static file(fsPath: string): FakeUri {
    return new FakeUri(fsPath);
  }

  static joinPath(base: FakeUri, ...parts: string[]): FakeUri {
    return new FakeUri(path.join(base.fsPath, ...parts));
  }

  toString(): string {
    return `file:${this.path}`;
  }
}

interface PickItem {
  label: string;
  description?: string;
  target?: unknown;
}

const handlers = new Map<string, (...args: unknown[]) => unknown>();
const errors: string[] = [];
const replaceWarnings: string[] = [];
const pickLists: PickItem[][] = [];
let pickLabel = '';
let openDialogAnswer: FakeUri | undefined;

const fakeVscode = {
  FileType: { File: 1, Directory: 2 },
  Uri: FakeUri,
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(id, handler);
      return { dispose: () => undefined };
    },
    executeCommand: async () => undefined,
  },
  window: {
    showQuickPick: async (items: PickItem[]) => {
      pickLists.push(items);
      return items.find((item) => item.label.endsWith(pickLabel));
    },
    showOpenDialog: async () => (openDialogAnswer ? [openDialogAnswer] : undefined),
    showWarningMessage: async (message: string) => {
      replaceWarnings.push(message);
      return 'Replace';
    },
    showInformationMessage: async () => undefined,
    showErrorMessage: async (message: string) => void errors.push(message),
  },
  workspace: {
    workspaceFolders: [],
    fs: {
      stat: async (uri: FakeUri) => {
        const facts = await stat(uri.fsPath);

        return { type: facts.isDirectory() ? 2 : 1, size: facts.size };
      },
      readDirectory: async (folder: FakeUri) =>
        (await readdir(folder.fsPath, { withFileTypes: true })).map((entry) => [
          entry.name,
          entry.isDirectory() ? 2 : 1,
        ]),
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { copyToMod, loadOrders } = requireWithVscode(fakeVscode, () => ({
  copyToMod: require('../../features/mods/copyToMod') as typeof import('../../features/mods/copyToMod'),
  loadOrders: require('../../services/archives/loadOrder') as typeof import('../../services/archives/loadOrder'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const createState = (): Memento => {
  const values = new Map<string, unknown>();

  return {
    keys: () => [...values.keys()],
    get: (key: string) => values.get(key),
    update: async (key: string, value: unknown) => void values.set(key, value),
  } as unknown as Memento;
};

suite('Copy to Mod command', () => {
  let root: string;
  let modFolder: string;
  let target: string;
  let written: unknown[];

  const register = () => {
    const source: ArchiveSource = {
      id: 'mod',
      label: 'Mod',
      baseUri: FakeUri.file(modFolder) as never,
      kind: 'mod',
      base: false,
      external: false,
    };
    const loadOrder = new loadOrders.LoadOrder({ getSources: () => [source], getArchivesOf: () => [] });
    const model = {
      loadOrder,
      getSources: () => [source],
      getArchivesOf: () => [],
      isReadOnlyUri: (uri: FakeUri) => path.basename(uri.fsPath).toLowerCase() === 'ini.big',
      readFiles: async () => undefined,
      writeFiles: async (files: unknown[]) => void written.push(...files),
      getArchiveByPath: () => undefined,
    } as unknown as ArchiveModel;

    copyToMod.registerCopyToMod(model, { rows: [] } as unknown as ExplorerSelection, createState());

    return handlers.get('bigfs.overrideInFolder')!;
  };

  setup(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'bigfs-copy-to-mod-'));
    modFolder = path.join(root, 'Mod');
    target = path.join(root, 'Target');
    written = [];
    errors.length = 0;
    replaceWarnings.length = 0;
    pickLists.length = 0;
    openDialogAnswer = undefined;

    await mkdir(path.join(modFolder, 'Data', 'INI', 'Sub'), { recursive: true });
    await mkdir(path.join(modFolder, '.git'), { recursive: true });
    await mkdir(target);
    await writeFile(path.join(modFolder, 'Data', 'INI', 'A.ini'), 'a');
    await writeFile(path.join(modFolder, 'Data', 'INI', 'Sub', 'B.ini'), 'b');
    await writeFile(path.join(modFolder, '.git', 'HEAD'), 'ref');
    await writeFile(path.join(modFolder, 'Data', 'Art.ini'), 'art');
  });

  teardown(() => rm(root, { recursive: true, force: true }));

  test('selected Explorer files and folders land in the mod folder at their game paths, and the folder is offered first next time', async () => {
    const run = register();
    const folder = FakeUri.file(path.join(modFolder, 'Data', 'INI'));
    const file = FakeUri.file(path.join(modFolder, 'Data', 'Art.ini'));

    pickLabel = 'Choose Folder…';
    openDialogAnswer = FakeUri.file(target);
    await run(folder, [folder, file]);

    assert.deepStrictEqual(errors, []);
    assert.strictEqual(await readFile(path.join(target, 'Data', 'INI', 'A.ini'), 'utf-8'), 'a');
    assert.strictEqual(await readFile(path.join(target, 'Data', 'INI', 'Sub', 'B.ini'), 'utf-8'), 'b');
    assert.strictEqual(await readFile(path.join(target, 'Data', 'Art.ini'), 'utf-8'), 'art');

    pickLabel = 'Target';
    await run(file, [file]);

    assert.deepStrictEqual(pickLists[1][0].description, 'last used');
    assert.deepStrictEqual(replaceWarnings.length, 1, 'replacing a file asks first');
  });

  test('a folder copies without its hidden files', async () => {
    const run = register();

    pickLabel = 'Choose Folder…';
    openDialogAnswer = FakeUri.file(target);
    await run(FakeUri.file(modFolder));

    assert.deepStrictEqual(errors, []);
    assert.deepStrictEqual((await readdir(target)).sort(), ['Data']);
  });

  test("an archive the game ships is refused as the target, and nothing is written", async () => {
    const run = register();

    pickLabel = 'Choose Archive…';
    openDialogAnswer = FakeUri.file(path.join(root, 'INI.big'));
    await run(FakeUri.file(path.join(modFolder, 'Data', 'Art.ini')));

    assert.match(errors[0] ?? '', /INI\.big came with the game/);
    assert.deepStrictEqual(written, []);
  });

  test('a file below no source is refused with the reason, before any target is asked for', async () => {
    const run = register();
    const outsider = path.join(root, 'loose.ini');

    await writeFile(outsider, 'x');
    await run(FakeUri.file(outsider));

    assert.match(errors[0] ?? '', /loose\.ini is not in a game or mod folder bigFS knows.*Nothing was copied/);
    assert.deepStrictEqual(pickLists, []);
  });
});
