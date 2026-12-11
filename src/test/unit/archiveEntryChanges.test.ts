import * as assert from 'assert';
import { mkdtemp, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { readArchiveIndexTable, writeArchiveFile } from '../../node/archiveFile';
import type { BigFileEntry } from '../../formats/big/bigFormat';
import { requireWithVscode } from './requireWithVscode';

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  workspace: {
    fs: {
      stat: async ({ fsPath }: { fsPath: string }) => {
        const { mtimeMs, size } = await stat(fsPath);

        return { type: 1, mtime: Math.trunc(mtimeMs), size };
      },
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { Archive, getFileNodes } = requireWithVscode(vscodeStub, () => ({
  ...(require('../../services/archives/archive') as typeof import('../../services/archives/archive')),
  ...(require('../../services/archives/virtualTree') as typeof import('../../services/archives/virtualTree')),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

type LoadedArchive = ReturnType<typeof Archive.create>;

const writeArchive = (file: string, names: string[]) =>
  writeArchiveFile(
    file,
    { magic: 'BIG4', trailer: new Uint8Array(8) },
    new Map<string, BigFileEntry>(
      names.map((name) => {
        const pendingData = Buffer.from(name);

        return [name, { name, offset: 0, size: pendingData.length, pendingData }];
      }),
    ),
  );

const listTree = (archive: LoadedArchive) =>
  getFileNodes(archive.root).map((node) => node.entryPath).sort();

const listStored = async (file: string) =>
  (await readArchiveIndexTable(file)).entries.map((entry) => entry.name).sort();

suite('Archive entry changes', () => {
  let directory: string;
  let file: string;

  const open = async (names: string[]): Promise<LoadedArchive> => {
    await writeArchive(file, names);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();

    return archive;
  };

  const reopen = async (): Promise<LoadedArchive> => {
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();

    return archive;
  };

  setup(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'bigfs-changes-'));
    file = path.join(directory, 'mod.big');
  });

  teardown(() => rm(directory, { recursive: true, force: true }));

  test('a folder moved onto a file of its name replaces the file, and the archive opens again', async () => {
    const archive = await open(['data/foo', 'other/foo/x.ini']);

    await archive.applyChanges([{ kind: 'move', from: 'other/foo', to: 'data/foo' }]);

    assert.deepStrictEqual(await listStored(file), ['data/foo/x.ini']);
    assert.deepStrictEqual(listTree(archive), ['data/foo/x.ini']);
    assert.deepStrictEqual(listTree(await reopen()), ['data/foo/x.ini']);
  });

  test('a file moved onto a folder of its name replaces the folder', async () => {
    const archive = await open(['other/foo', 'data/foo/x.ini']);

    await archive.applyChanges([{ kind: 'move', from: 'other/foo', to: 'data/foo' }]);

    assert.deepStrictEqual(await listStored(file), ['data/foo']);
    assert.deepStrictEqual(listTree(archive), ['data/foo']);
    assert.deepStrictEqual(listTree(await reopen()), ['data/foo']);
  });

  test('a folder moved onto a folder of its name replaces it, so the tree shows what is stored', async () => {
    const archive = await open(['art/textures/a.dds', 'data/textures/a.dds', 'data/textures/b.dds']);

    await archive.applyChanges([{ kind: 'move', from: 'art/textures', to: 'data/textures' }]);

    assert.deepStrictEqual(await listStored(file), ['data/textures/a.dds']);
    assert.deepStrictEqual(listTree(archive), ['data/textures/a.dds']);
    assert.strictEqual(
      Buffer.from((await archive.readEntry('data/textures/a.dds'))!).toString(),
      'art/textures/a.dds',
    );
  });

  test('a rename that only changes the casing keeps the entry', async () => {
    const archive = await open(['data/readme.txt']);

    await archive.applyChanges([{ kind: 'move', from: 'data/readme.txt', to: 'data/README.txt' }]);

    assert.deepStrictEqual(await listStored(file), ['data/README.txt']);
  });

  test('an archive holding both a and a/b opens, either way round', async () => {
    assert.deepStrictEqual(listTree(await open(['a', 'a/b'])), ['a/b']);
    assert.deepStrictEqual(listTree(await open(['a/b', 'a'])), ['a/b']);
  });

  test('a folder pasted into its own subfolder is copied once', async () => {
    const archive = await open(['data/x.ini', 'data/ini/y.ini']);

    await archive.applyChanges([{ kind: 'copy', from: 'data', to: 'data/ini/data' }]);

    const expected = ['data/ini/data/ini/y.ini', 'data/ini/data/x.ini', 'data/ini/y.ini', 'data/x.ini'];

    assert.deepStrictEqual(await listStored(file), expected);
    assert.deepStrictEqual(listTree(archive), expected);
  });
});
