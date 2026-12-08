import * as assert from 'assert';
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'fs/promises';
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
const { Archive } = requireWithVscode(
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
