import * as assert from 'assert';
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { findRecycledFile, restoreRecycledFile } from '../../node/recycleBin';

const buildRecord = (originalPath: string, deletedAt: number, version: 1 | 2 = 2): Buffer => {
  const header = Buffer.alloc(24);

  header.writeBigUInt64LE(BigInt(version), 0);
  header.writeBigUInt64LE(100n, 8);
  header.writeBigUInt64LE((BigInt(deletedAt) + 11_644_473_600_000n) * 10_000n, 16);

  const text = Buffer.from(`${originalPath}\0`, 'utf16le');

  if (version === 1) {
    const field = Buffer.alloc(520);

    text.copy(field);
    return Buffer.concat([header, field]);
  }

  const length = Buffer.alloc(4);

  length.writeUInt32LE(originalPath.length + 1);
  return Buffer.concat([header, length, text]);
};

suite('Recycle Bin', () => {
  const DELETED_AT = 1_790_000_000_000;
  let folder: string;
  let bin: string;
  let userBin: string;
  let archivePath: string;

  const recycle = async (id: string, originalPath: string, content: string, deletedAt = DELETED_AT, version: 1 | 2 = 2) => {
    await writeFile(path.join(userBin, `$I${id}.big`), buildRecord(originalPath, deletedAt, version));
    await writeFile(path.join(userBin, `$R${id}.big`), content);
  };

  const find = (since = DELETED_AT) => findRecycledFile(archivePath, since, bin);

  setup(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'bigfs-recycle-'));
    bin = path.join(folder, '$Recycle.Bin');
    userBin = path.join(bin, 'S-1-5-21-1');
    archivePath = path.join(folder, 'mods', 'MyMod.big');
    await mkdir(userBin, { recursive: true });
  });

  teardown(() => rm(folder, { recursive: true, force: true }));

  test('finds the latest deletion of a path since a time, whatever its casing', async () => {
    await recycle('OLD000', archivePath, 'before the delete', DELETED_AT - 60_000);
    await recycle('NEW000', archivePath.toUpperCase(), 'the one', DELETED_AT + 20);
    await recycle('OTHER0', path.join(folder, 'Other.big'), 'another file', DELETED_AT + 30);
    await writeFile(path.join(userBin, '$IJUNK00.big'), 'not a record');

    const found = await find();

    assert.strictEqual(found?.contentPath, path.join(userBin, '$RNEW000.big'));
    assert.strictEqual(found.deletedAt, DELETED_AT + 20);
    assert.strictEqual(await find(DELETED_AT + 60_000), undefined);
  });

  test('reads the records older versions of Windows wrote', async () => {
    await recycle('V10000', archivePath, 'content', DELETED_AT, 1);

    assert.strictEqual((await find())?.originalPath, archivePath);
  });

  test('finds nothing without a bin', async () => {
    assert.strictEqual(await findRecycledFile(archivePath, 0, path.join(folder, 'none')), undefined);
  });

  test('restores a file, making its folder again, and clears it from the bin', async () => {
    await recycle('ABC123', archivePath, 'content');

    assert.strictEqual(await restoreRecycledFile((await find())!), 'restored');
    assert.strictEqual(await readFile(archivePath, 'utf8'), 'content');
    assert.deepStrictEqual(await readdir(userBin), []);
  });

  test('never replaces a file that is at the path again', async () => {
    await recycle('ABC123', archivePath, 'deleted');
    await mkdir(path.dirname(archivePath));
    await writeFile(archivePath, 'newer');

    const found = (await find())!;

    assert.strictEqual(await restoreRecycledFile(found), 'taken');
    assert.strictEqual(await readFile(archivePath, 'utf8'), 'newer');
    assert.strictEqual(await readFile(found.contentPath, 'utf8'), 'deleted');

    await unlink(archivePath);
    assert.strictEqual(await restoreRecycledFile(found), 'restored');
    assert.strictEqual(await readFile(archivePath, 'utf8'), 'deleted');
  });

  test('says so when the bin was emptied', async () => {
    await recycle('ABC123', archivePath, 'content');

    const found = (await find())!;

    await unlink(found.contentPath);
    assert.strictEqual(await restoreRecycledFile(found), 'gone');
    await unlink(found.recordPath);
    assert.strictEqual(await restoreRecycledFile(found), 'gone');
  });
});
