import * as assert from 'assert';
import type { LogOutputChannel, Uri } from 'vscode';
import type { Archive, EntryChange } from '../../services/archives/archive';
import type { ArchivePolicy } from '../../services/archives/archivePolicy';
import type { ArchiveOperations } from '../../services/archives/archiveOperations';
import type { ArchiveRegistry } from '../../services/archives/archiveRegistry';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import type { VirtualNode } from '../../services/archives/virtualNode';
import { requireWithVscode } from './requireWithVscode';

class FakeFileSystemError extends Error {
  constructor(
    readonly code: string,
    message: unknown,
  ) {
    super(String(message));
  }
}

const fakeVscode = {
  FileType: { File: 1, Directory: 2 },
  FileSystemError: {
    NoPermissions: (message: unknown) =>
      new FakeFileSystemError('NoPermissions', message),
    FileNotFound: (message: unknown) =>
      new FakeFileSystemError('FileNotFound', message),
    FileNotADirectory: (message: unknown) =>
      new FakeFileSystemError('FileNotADirectory', message),
    FileIsADirectory: (message: unknown) =>
      new FakeFileSystemError('FileIsADirectory', message),
  },
  EventEmitter: class {
    event = () => ({ dispose: () => undefined });
    fire(): void {}
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { policies, operationsModule, registries, nodes } = requireWithVscode(fakeVscode, () => ({
  policies: require('../../services/archives/archivePolicy') as typeof import('../../services/archives/archivePolicy'),
  operationsModule: require('../../services/archives/archiveOperations') as typeof import('../../services/archives/archiveOperations'),
  registries: require('../../services/archives/archiveRegistry') as typeof import('../../services/archives/archiveRegistry'),
  nodes: require('../../services/archives/virtualTree') as typeof import('../../services/archives/virtualTree'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const log = {
  info: () => undefined,
  error: () => undefined,
} as unknown as LogOutputChannel;

const uriOf = (path: string) => ({ path }) as unknown as Uri;

const sourceOf = (id: string, external: boolean, kind = 'mod'): ArchiveSource =>
  ({ id, label: id, external, base: external, kind, baseUri: { scheme: 'file', fsPath: `/disk/${id}` } }) as unknown as ArchiveSource;

const fakeArchive = (sourceId: string, entryPaths: string[], name = 'data.big') => {
  const applied: (readonly EntryChange[])[] = [];
  const rootPath = `/${sourceId}/${name}`;
  const archive = {
    name,
    sourceId,
    pathInSource: name,
    archivePath: `${sourceId}/${name}`,
    rootPath,
    rootKey: rootPath.toLowerCase(),
    isLoaded: true,
    applyChanges: async (changes: readonly EntryChange[]) => {
      applied.push(changes);
    },
    readFileNodes: async <T extends { node: VirtualNode }>(
      items: readonly T[],
      onFile: (item: T, content: Uint8Array) => Promise<void>,
    ) => {
      for (const item of items) {
        await onFile(item, new Uint8Array([1, 2, 3]));
      }
    },
  } as unknown as Archive & { root: VirtualNode };

  archive.root = nodes.buildVirtualTree(archive, entryPaths);

  return { archive, applied };
};

const childOf = (archive: Archive, entryPath: string): VirtualNode => {
  const node = nodes.findChild(archive.root, entryPath);

  assert.ok(node, `no node at ${entryPath}`);

  return node;
};

const recordPolicy = (inner: ArchivePolicy) => {
  const asked: string[] = [];
  const policy: ArchivePolicy = {
    isProtectedPath: (archivePath) => inner.isProtectedPath(archivePath),
    isFileReadOnly: (uri, sources) => inner.isFileReadOnly(uri, sources),
    isGameArchive: (archive) => inner.isGameArchive(archive),
    isArchiveReadOnly: (archive) => {
      asked.push(archive.sourceId);
      return inner.isArchiveReadOnly(archive);
    },
    ensureArchiveWritable: (archive) => {
      asked.push(archive.sourceId);
      inner.ensureArchiveWritable(archive);
    },
  };

  return { policy, asked };
};

const setUp = () => {
  const registry: ArchiveRegistry = registries.createArchiveRegistry(log, {
    whenReady: async () => undefined,
    discover: async () => undefined,
    retryLater: () => undefined,
  });
  const base = fakeArchive('base', ['data/ini/a.ini', 'data/ini/b.ini'], 'INI.big');
  const own = fakeArchive('base', ['data/ini/d.ini'], 'MyMod.big');
  const mod = fakeArchive('mod', ['data/ini/c.ini']);

  registry.sources = [sourceOf('mod', false), sourceOf('base', true, 'bfme2')];
  registry.archives = new Map([
    [base.archive.rootKey, base.archive],
    [own.archive.rootKey, own.archive],
    [mod.archive.rootKey, mod.archive],
  ]);

  const { policy, asked } = recordPolicy(
    policies.createArchivePolicy(() => registry.sources),
  );
  const operations = operationsModule.createArchiveOperations(
    registry,
    policy,
    log,
  );

  return { base, own, mod, operations, asked };
};

type Setup = ReturnType<typeof setUp>;

const WRITES_INTO_BASE: Record<
  keyof ArchiveOperations,
  (setup: Setup) => Promise<unknown>
> = {
  writeFile: ({ operations }) =>
    operations.writeFile(uriOf('/base/INI.big/data/new.ini'), new Uint8Array()),
  writeFiles: ({ operations }) =>
    operations.writeFiles([
      { uri: uriOf('/base/INI.big/data/new.ini'), content: new Uint8Array() },
    ]),
  createDirectory: ({ operations }) =>
    operations.createDirectory(uriOf('/base/INI.big/data/new')),
  delete: ({ operations }) =>
    operations.delete(uriOf('/base/INI.big/data/ini/a.ini')),
  deleteNodes: ({ operations, base }) =>
    operations.deleteNodes([childOf(base.archive, 'data/ini/a.ini')]),
  rename: ({ operations }) =>
    operations.rename(
      uriOf('/base/INI.big/data/ini/a.ini'),
      uriOf('/base/INI.big/data/ini/z.ini'),
    ),
  moveNodes: ({ operations, base }) =>
    operations.moveNodes(
      [childOf(base.archive, 'data/ini/a.ini')],
      childOf(base.archive, 'data'),
    ),
  copyNodes: ({ operations, base }) =>
    operations.copyNodes(
      [{ source: childOf(base.archive, 'data/ini/a.ini'), targetName: 'z.ini' }],
      childOf(base.archive, 'data'),
    ),
  addFiles: ({ operations, base }) =>
    operations.addFiles(childOf(base.archive, 'data'), [
      { name: 'new.ini', size: 0, content: new Uint8Array() },
    ]),
  transferNodes: ({ operations, base, mod }) =>
    operations.transferNodes(
      [childOf(mod.archive, 'data/ini/c.ini')],
      childOf(base.archive, 'data'),
      true,
      async () => 'replace',
    ),
};

suite('archive policy', () => {
  test("the game's own archives in an install of the workspace are read-only while protected", () => {
    let isProtecting = true;
    const policy = policies.createArchivePolicy(
      () => [sourceOf('install', false, 'rotwk')],
      () => isProtecting,
    );
    const game = { sourceId: 'install', pathInSource: 'INI.big', name: 'INI.big' };
    const mod = { sourceId: 'install', pathInSource: '___mymod.big', name: '___mymod.big' };

    assert.deepStrictEqual(
      [policy.isArchiveReadOnly(game), policy.isArchiveReadOnly(mod)],
      [true, false],
    );
    assert.throws(
      () => policy.ensureArchiveWritable(game),
      (error: unknown) =>
        error instanceof FakeFileSystemError &&
        error.code === 'NoPermissions' &&
        error.message.includes('bigfs.protectGameArchives'),
    );
    assert.doesNotThrow(() => policy.ensureArchiveWritable(mod));

    isProtecting = false;
    assert.strictEqual(policy.isArchiveReadOnly(game), false);
    assert.doesNotThrow(() => policy.ensureArchiveWritable(game));
  });

  test("the game's own archives are told apart from a mod's whether or not they are protected", () => {
    let isProtecting = true;
    const policy = policies.createArchivePolicy(
      () => [sourceOf('install', false, 'rotwk'), sourceOf('mod', false)],
      () => isProtecting,
    );
    const shipped = [
      { sourceId: 'install', pathInSource: 'INI.big', name: 'INI.big' },
      { sourceId: 'install', pathInSource: '___mymod.big', name: '___mymod.big' },
      { sourceId: 'mod', pathInSource: 'INI.big', name: 'INI.big' },
    ];

    assert.deepStrictEqual(shipped.map((archive) => policy.isGameArchive(archive)), [true, false, false]);
    isProtecting = false;
    assert.deepStrictEqual(shipped.map((archive) => policy.isGameArchive(archive)), [true, false, false]);
  });

  test('an archive whose source a scan dropped is read-only', () => {
    const policy = policies.createArchivePolicy(() => [sourceOf('mod', false)]);
    const dropped = { sourceId: 'base', pathInSource: 'data.big', name: 'data.big' };

    assert.strictEqual(policy.isArchiveReadOnly(dropped), true);
    assert.throws(
      () => policy.ensureArchiveWritable(dropped),
      (error: unknown) =>
        error instanceof FakeFileSystemError && error.code === 'NoPermissions',
    );
  });

  for (const [name, write] of Object.entries(WRITES_INTO_BASE)) {
    test(`${name} asks the policy and leaves the game's own archive in a base game folder untouched`, async () => {
      const setup = setUp();

      await assert.rejects(
        write(setup),
        (error: unknown) =>
          error instanceof FakeFileSystemError &&
          error.code === 'NoPermissions',
      );
      assert.ok(setup.asked.includes('base'));
      assert.deepStrictEqual(setup.base.applied, []);
    });
  }

  test('every operation is a write path the table above covers', () => {
    const { operations } = setUp();

    assert.deepStrictEqual(
      Object.keys(operations).sort(),
      Object.keys(WRITES_INTO_BASE).sort(),
    );
  });

  test("a move out of the game's own archive copies and leaves the source in place", async () => {
    const { operations, base, mod, asked } = setUp();

    const result = await operations.transferNodes(
      [childOf(base.archive, 'data/ini/a.ini')],
      childOf(mod.archive, 'data'),
      true,
      async () => 'replace',
    );

    assert.deepStrictEqual(result, { transferred: 1, removed: 0 });
    assert.ok(asked.includes('base'));
    assert.deepStrictEqual(base.applied, []);
    assert.strictEqual(mod.applied.length, 1);
  });

  test('the same writes reach an archive of your own in a base game folder', async () => {
    const { operations, own, asked } = setUp();

    await operations.writeFile(uriOf('/base/MyMod.big/data/new.ini'), new Uint8Array());
    await operations.addFiles(childOf(own.archive, 'data'), [
      { name: 'more.ini', size: 0, content: new Uint8Array() },
    ]);
    await operations.deleteNodes([childOf(own.archive, 'data/ini/d.ini')]);

    assert.deepStrictEqual(asked, ['base', 'base', 'base']);
    assert.strictEqual(own.applied.length, 3);
  });

  test('the same writes reach an archive of the workspace', async () => {
    const { operations, mod, asked } = setUp();

    await operations.writeFile(
      uriOf('/mod/data.big/data/new.ini'),
      new Uint8Array(),
    );
    await operations.deleteNodes([childOf(mod.archive, 'data/ini/c.ini')]);

    assert.deepStrictEqual(asked, ['mod', 'mod']);
    assert.strictEqual(mod.applied.length, 2);
  });

  test('a move onto a folder above the entry is refused, since replacing it would take the entry along', async () => {
    const { operations, mod } = setUp();

    await assert.rejects(
      operations.rename(uriOf('/mod/data.big/data/ini/c.ini'), uriOf('/mod/data.big/data/ini')),
      /Cannot replace a folder with an entry inside it/,
    );
    assert.strictEqual(mod.applied.length, 0);
  });
});
