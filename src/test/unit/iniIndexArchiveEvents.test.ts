import * as assert from 'assert';
import type { LogOutputChannel, Uri } from 'vscode';
import type { Archive } from '../../services/archives/archive';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveChange } from '../../services/archives/archiveRegistry';
import type { VirtualNode } from '../../services/archives/virtualNode';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const makeUri = (scheme: string, path: string): Uri =>
  ({ scheme, path, fsPath: '', toString: () => `${scheme}:${path}` }) as unknown as Uri;

const noEvent = () => ({ dispose: () => undefined });

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  ProgressLocation: { Window: 10 },
  Uri: {
    from: ({ scheme, path }: { scheme: string; path: string }) => makeUri(scheme, path),
  },
  EventEmitter: class {
    event = noEvent;
    fire(): void {}
    dispose(): void {}
  },
  window: { withProgress: (_: unknown, task: () => unknown) => task() },
  workspace: {
    createFileSystemWatcher: () => ({
      onDidChange: noEvent,
      onDidCreate: noEvent,
      onDidDelete: noEvent,
      dispose: () => undefined,
    }),
    getConfiguration: () => ({ get: (_: string, defaultValue: unknown) => defaultValue }),
    onDidChangeConfiguration: noEvent,
    onDidChangeTextDocument: noEvent,
    onDidCloseTextDocument: noEvent,
    findFiles: async () => [],
    textDocuments: [],
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { SageIniIndex } = requireWithVscode(
  vscodeStub,
  () => require('../../services/ini/sageIniIndex') as typeof import('../../services/ini/sageIniIndex'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const schema = loadSageIniSchema();
const log = { error: () => undefined } as unknown as LogOutputChannel;

const ROOT_PATH = '/rotwk/ini.big';

const makeModel = (weaponCount = 1, entrySize = 17) => {
  const listeners: ((change: ArchiveChange) => void)[] = [];
  const archive = {
    archivePath: `C:${ROOT_PATH}`,
    rootPath: ROOT_PATH,
    rootKey: ROOT_PATH,
  } as unknown as Archive;
  const files = new Map(
    Array.from({ length: weaponCount }, (_, at): [string, VirtualNode] => {
      const name = `weapon${at}.ini`;

      return [name, { name, type: 1, entryPath: `data/ini/${name}`, archive }];
    }),
  );
  const root: VirtualNode = {
    name: 'ini.big',
    type: 2,
    entryPath: '',
    archive,
    children: new Map([['data', {
      name: 'data',
      type: 2,
      entryPath: 'data',
      archive,
      children: new Map([['ini', {
        name: 'ini',
        type: 2,
        entryPath: 'data/ini',
        archive,
        children: files,
      }]]),
    }]]),
  };
  const model = {
    reads: 0,
    batches: [] as { entryPaths: string[]; definitionsAtEnd: number }[],
    countDefinitions: () => 0,
    weaponPrefix: 'weapon',
    onRelease: undefined as (() => void) | undefined,
    getArchiveRoots: (): VirtualNode[] => [root],
    getSources: () => [],
    getArchivesOf: () => [],
    loadArchiveOf: async () => undefined,
    getFileSize: () => entrySize,
    readFiles: async (
      items: { node: VirtualNode }[],
      onFile: (item: { node: VirtualNode }, content: Uint8Array) => Promise<void>,
    ) => {
      for (const item of items) {
        model.reads += 1;
        const name = item.node.name.replace('weapon', model.weaponPrefix).replace('.ini', '');

        await onFile(item, Buffer.from(`Weapon ${name}\nEnd\n`));
      }
      model.batches.push({
        entryPaths: items.map(({ node }) => node.entryPath),
        definitionsAtEnd: model.countDefinitions(),
      });
      model.onRelease?.();
    },
    onDidChangeArchive: (listener: (change: ArchiveChange) => void) => {
      listeners.push(listener);
      return { dispose: () => undefined };
    },
    onDidScan: noEvent,
    fire: (change: Partial<ArchiveChange>) =>
      listeners.forEach((listener) =>
        listener({ type: 'changed', archivePath: archive.archivePath, rootPath: ROOT_PATH, ...change }),
      ),
  };

  return model;
};

suite('INI index and archive events', () => {
  test('an archive made read-only after the build keeps its definitions', async () => {
    const model = makeModel();
    const index = new SageIniIndex(model as unknown as ArchiveModel, async () => schema, log);

    await index.whenReady();
    model.fire({ loaded: true });
    await index.whenReady();

    assert.strictEqual(index.countDefinitions('Weapon'), 1);
    assert.strictEqual(model.reads, 1);
    index.dispose();
  });

  test('an archive changed on disk is read again at the next lookup', async () => {
    const model = makeModel();
    const index = new SageIniIndex(model as unknown as ArchiveModel, async () => schema, log);

    await index.whenReady();
    model.fire({});
    await index.whenReady();

    assert.strictEqual(index.countDefinitions('Weapon'), 1);
    assert.strictEqual(model.reads, 2);
    index.dispose();
  });

  test('the string tables are built again only when a string table is dropped', () => {
    const index = new SageIniIndex(makeModel() as unknown as ArchiveModel, async () => schema, log);
    const internals = index as unknown as {
      indexText(uri: Uri, entryPath: string, text: string, schema: unknown): void;
      purge(rootKey: string): void;
      activeStrings: Map<string, unknown>;
    };

    internals.indexText(makeUri('bigfs', '/rotwk/ini.big/data/ini/weapon.ini'), 'data/ini/weapon.ini', 'Weapon Sword\nEnd\n', schema);
    internals.indexText(makeUri('bigfs', '/rotwk/english.big/data/lotr.str'), 'data/lotr.str', 'OBJECT:Sword\n"Sword"\nEND\n', schema);

    assert.strictEqual(index.stringCount, 1);
    internals.purge('/rotwk/ini.big');
    assert.strictEqual(internals.activeStrings.size, 1);
    internals.purge('/rotwk/english.big');
    assert.strictEqual(internals.activeStrings.size, 0);
    assert.strictEqual(index.stringCount, 0);
    index.dispose();
  });

  test('an archive saved between two batches of the build is read again at the next lookup', async () => {
    const model = makeModel(5, 1.5 * 1024 * 1024);
    const index = new SageIniIndex(model as unknown as ArchiveModel, async () => schema, log);

    model.onRelease = () => {
      model.onRelease = undefined;
      model.weaponPrefix = 'saved';
      model.fire({});
    };
    await index.whenReady();
    await index.whenReady();

    assert.deepStrictEqual(
      index.getNames('Weapon').sort(),
      ['saved0', 'saved1', 'saved2', 'saved3', 'saved4'],
    );
    assert.strictEqual(model.reads, 2 + 5);
    index.dispose();
  });

  test('an archive removed between two batches of the build answers no lookup', async () => {
    const model = makeModel(5, 1.5 * 1024 * 1024);
    const index = new SageIniIndex(model as unknown as ArchiveModel, async () => schema, log);

    model.onRelease = () => {
      model.onRelease = undefined;
      model.getArchiveRoots = () => [];
      model.fire({ type: 'removed' });
    };
    await index.whenReady();

    assert.deepStrictEqual(index.getNames('Weapon'), []);
    assert.strictEqual(model.reads, 2);
    index.dispose();
  });

  test('an entry missing mid-read drops the batches already parsed', async () => {
    const model = makeModel(5, 1.5 * 1024 * 1024);
    const index = new SageIniIndex(model as unknown as ArchiveModel, async () => schema, log);
    const readFiles = model.readFiles;

    model.readFiles = async (items, onFile) => {
      if (model.batches.length) {
        throw new Error('Entry missing from archive');
      }
      return readFiles(items, onFile);
    };
    await index.whenReady();

    assert.deepStrictEqual(index.getNames('Weapon'), []);
    index.dispose();
  });

  test('a lookup that arrives during the build, after a scan found another archive, waits until that archive is read too', async () => {
    const model = makeModel(5, 1.5 * 1024 * 1024);
    const scanListeners: (() => void)[] = [];
    const extra = { archivePath: 'C:/rotwk/extra.big', rootPath: '/rotwk/extra.big', rootKey: '/rotwk/extra.big' } as unknown as Archive;
    const extraRoot: VirtualNode = {
      name: 'extra.big',
      type: 2,
      entryPath: '',
      archive: extra,
      children: new Map([['extra.ini', { name: 'extra.ini', type: 1, entryPath: 'extra.ini', archive: extra }]]),
    };
    const roots = model.getArchiveRoots();
    let lookup: Promise<void> | undefined;

    (model as { onDidScan: unknown }).onDidScan = (listener: () => void) => {
      scanListeners.push(listener);
      return { dispose: () => undefined };
    };

    const index = new SageIniIndex(model as unknown as ArchiveModel, async () => schema, log);

    model.onRelease = () => {
      model.onRelease = undefined;
      model.getArchiveRoots = () => [...roots, extraRoot];
      scanListeners.forEach((listener) => listener());
      lookup = index.whenReady();
    };
    await index.whenReady();
    await lookup;

    assert.ok(index.getNames('Weapon').includes('extra'), 'the archive the scan found is read');
    index.dispose();
  });

  test('an archive is read in batches of bounded size and parsed after each read, outside its queue', async () => {
    const model = makeModel(5, 1.5 * 1024 * 1024);
    const index = new SageIniIndex(model as unknown as ArchiveModel, async () => schema, log);

    model.countDefinitions = () => index.countDefinitions('Weapon');
    await index.whenReady();

    assert.deepStrictEqual(
      model.batches.map(({ entryPaths }) => entryPaths.length),
      [2, 2, 1],
    );
    assert.deepStrictEqual(
      model.batches.map(({ definitionsAtEnd }) => definitionsAtEnd),
      [0, 2, 4],
    );
    assert.strictEqual(index.countDefinitions('Weapon'), 5);
    index.dispose();
  });
});
