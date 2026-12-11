import * as assert from 'assert';
import { chmod, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { writeArchiveFile } from '../../node/archiveFile';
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
const { Archive, ArchiveChangedError } = requireWithVscode(
  vscodeStub,
  () => require('../../services/archives/archive') as typeof import('../../services/archives/archive'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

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

const keepMtime = async (file: string, mtimeMs: number) => {
  const at = new Date(mtimeMs);

  await utimes(file, at, at);
};

suite('Archive reload', () => {
  let directory: string;
  let file: string;

  setup(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'bigfs-reload-'));
    file = path.join(directory, 'mod.big');
  });

  teardown(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test('a rescan reads an archive again only when its mtime or size changed', async () => {
    await writeArchive(file, ['a.ini']);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();

    assert.strictEqual(await archive.reloadIfChanged(), false);

    await writeArchive(file, ['a.ini', 'b.ini']);

    assert.strictEqual(await archive.reloadIfChanged(), true);
    assert.ok(archive.getEntry('b.ini'));
    assert.strictEqual(await archive.reloadIfChanged(), false);
  });

  test('a change the watcher reports is read even with the mtime and size the archive was read at', async () => {
    await writeArchive(file, ['a.ini']);
    const { mtimeMs } = await stat(file);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();
    await writeArchive(file, ['b.ini']);
    await keepMtime(file, mtimeMs);

    assert.strictEqual(await archive.reload(), true);
    assert.ok(archive.getEntry('b.ini'));
    assert.strictEqual(archive.getEntry('a.ini'), undefined);
  });

  test('a reload that fails to read the archive is tried again by the next rescan', async () => {
    const valid = path.join(directory, 'valid.big');

    await writeArchive(file, ['a.ini']);
    await writeArchive(valid, ['b.ini']);
    const content = await readFile(valid);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();
    const mtimeMs = (await stat(file)).mtimeMs + 2000;

    await writeFile(file, Buffer.alloc(content.length));
    await keepMtime(file, mtimeMs);

    await assert.rejects(archive.reloadIfChanged());
    await writeFile(file, content);
    await keepMtime(file, mtimeMs);

    assert.strictEqual(await archive.reloadIfChanged(), true);
    assert.ok(archive.getEntry('b.ini'));
  });

  test('a write around the archive that forgets its stamp is read by the next rescan', async () => {
    await writeArchive(file, ['a.ini']);
    const { mtimeMs } = await stat(file);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();
    await writeArchive(file, ['b.ini']);
    await keepMtime(file, mtimeMs);
    archive.forgetFileStamp();

    assert.strictEqual(await archive.reloadIfChanged(), true);
    assert.ok(archive.getEntry('b.ini'));
  });

  test('an own save is kept, and a rescan after it reads nothing again', async () => {
    await writeArchive(file, ['a.ini']);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();
    await archive.applyChanges([
      { kind: 'put', path: 'b.ini', source: { kind: 'data', content: Buffer.from('b') } },
    ]);

    assert.strictEqual(await archive.reloadIfChanged(), false);
    assert.ok(archive.getEntry('a.ini'));
    assert.ok(archive.getEntry('b.ini'));
  });

  test('a save into an archive changed on disk is refused, reads it again and the next save lands in the new file', async () => {
    const put = (name: string, text: string) => ({
      kind: 'put' as const,
      path: name,
      source: { kind: 'data' as const, content: Buffer.from(text) },
    });

    await writeArchive(file, ['a.ini', 'b.ini']);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();
    await archive.applyChanges([put('a.ini', 'first')]);
    await archive.applyChanges([put('a.ini', 'second')]);

    await writeArchive(file, ['art/new.tga', 'a.ini', 'b.ini']);
    await keepMtime(file, Date.now() + 2000);
    const repacked = await readFile(file);

    await assert.rejects(
      archive.applyChanges([put('a.ini', 'saved')]),
      ArchiveChangedError,
    );
    assert.deepStrictEqual(await readFile(file), repacked);
    assert.ok(archive.getEntry('art/new.tga'));

    await archive.applyChanges([put('a.ini', 'saved')]);

    assert.strictEqual(Buffer.from((await archive.readEntry('a.ini'))!).toString(), 'saved');
    assert.strictEqual(Buffer.from((await archive.readEntry('b.ini'))!).toString(), 'b.ini');
    assert.strictEqual(Buffer.from((await archive.readEntry('art/new.tga'))!).toString(), 'art/new.tga');
  });

  test('a save the system refuses leaves the archive as read, so the next save is no outside change', async () => {
    const put = { kind: 'put' as const, path: 'a.ini', source: { kind: 'data' as const, content: Buffer.from('saved') } };

    await writeArchive(file, ['a.ini']);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();
    await chmod(file, 0o444);
    await chmod(directory, 0o555);
    try {
      await assert.rejects(archive.applyChanges([put]), (error) => !(error instanceof ArchiveChangedError));
    } finally {
      await chmod(directory, 0o755);
      await chmod(file, 0o666);
    }

    await archive.applyChanges([put]);
    assert.strictEqual(Buffer.from((await archive.readEntry('a.ini'))!).toString(), 'saved');
  });

  test('an outside write after an own save is read by the next rescan', async () => {
    await writeArchive(file, ['a.ini']);
    const archive = Archive.create(file, 'mod', 'mod.big');

    await archive.ensureLoaded();
    await archive.applyChanges([
      { kind: 'put', path: 'b.ini', source: { kind: 'data', content: Buffer.from('b') } },
    ]);
    await writeArchive(file, ['c.ini']);
    await keepMtime(file, Date.now() + 2000);

    assert.strictEqual(await archive.reloadIfChanged(), true);
    assert.ok(archive.getEntry('c.ini'));
    assert.strictEqual(archive.getEntry('b.ini'), undefined);
  });
});
