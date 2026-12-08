import * as assert from 'assert';
import { link, mkdtemp, open, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import {
  MAX_INDEX_TABLE_LENGTH,
  readArchiveIndexTable,
  readEntryData,
  writeArchiveFile,
  writeEntryInPlace,
} from '../../node/archiveFile';

const MISSING_ARCHIVE = path.join(tmpdir(), 'bigfs-does-not-exist.big');

suite('Archive entry reads', () => {
  let directory: string;

  setup(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'bigfs-'));
  });

  teardown(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const writeArchive = async (content: string): Promise<string> => {
    const archivePath = path.join(directory, 'archive.big');

    await writeFile(archivePath, Buffer.from(content, 'utf-8'));

    return archivePath;
  };

  test('reads entry data at its offset', async () => {
    const archivePath = await writeArchive('headerENTRYDATAtail');

    const content = await readEntryData(archivePath, {
      name: 'entry.txt',
      offset: 6,
      size: 9,
    });

    assert.strictEqual(Buffer.from(content).toString('utf-8'), 'ENTRYDATA');
  });

  test('rejects an entry reaching past the end of the archive', async () => {
    const archivePath = await writeArchive('0123456789');

    await assert.rejects(
      readEntryData(archivePath, { name: 'cut.txt', offset: 4, size: 20 }),
      /Archive ends inside entry 'cut.txt', 6 of 20 bytes/,
    );
  });

  test('returns pending data without reading the archive', async () => {
    const pendingData = Buffer.from('not on disk yet', 'utf-8');

    const content = await readEntryData(MISSING_ARCHIVE, {
      name: 'new.txt',
      offset: 0,
      size: pendingData.length,
      pendingData,
    });

    assert.strictEqual(content, pendingData);
  });

  test('returns an empty buffer for an empty entry', async () => {
    const content = await readEntryData(MISSING_ARCHIVE, {
      name: 'empty.txt',
      offset: 0,
      size: 0,
    });

    assert.strictEqual(content.length, 0);
  });
});

const buildShippedArchive = (files: [Buffer, string][]): Buffer => {
  const trailer = Buffer.from('L219\0\0\0\0', 'latin1');
  const tableLength = files.reduce(
    (total, [name]) => total + 9 + name.length,
    0,
  );
  const dataOffset = 16 + tableLength + trailer.length;
  const records: Buffer[] = [];
  let offset = dataOffset;

  for (const [name, content] of files) {
    const record = Buffer.alloc(8);

    record.writeUInt32BE(offset, 0);
    record.writeUInt32BE(content.length, 4);
    records.push(record, name, Buffer.from([0]));
    offset += content.length;
  }

  const header = Buffer.alloc(16);

  header.write('BIG4', 0, 'ascii');
  header.writeUInt32LE(offset, 4);
  header.writeUInt32BE(files.length, 8);
  header.writeUInt32BE(dataOffset, 12);

  return Buffer.concat([
    header,
    ...records,
    trailer,
    ...files.map(([, content]) => Buffer.from(content, 'latin1')),
  ]);
};

suite('Archive rewrites', () => {
  let directory: string;

  setup(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'bigfs-'));
  });

  teardown(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test('keeps names, trailer and content of an archive it rewrites', async () => {
    const archivePath = path.join(directory, 'shipped.big');
    const names = [
      Buffer.from('data\\ini\\object.ini', 'latin1'),
      Buffer.from('Palantir_geometry/115.ru', 'latin1'),
      Buffer.from('art\\caf\xe9.tga', 'latin1'),
    ];

    await writeFile(
      archivePath,
      buildShippedArchive([
        [names[0], 'Object A'],
        [names[1], 'shape'],
        [names[2], 'pixels'],
      ]),
    );

    const parsed = await readArchiveIndexTable(archivePath);

    await writeArchiveFile(archivePath, parsed, parsed.entries);

    const written = await readFile(archivePath);
    const reread = await readArchiveIndexTable(archivePath);

    names.forEach((name) => assert.ok(written.includes(name)));
    assert.deepStrictEqual(reread.trailer, parsed.trailer);
    assert.strictEqual(written.readUInt32LE(4), written.length);
    assert.strictEqual(written.readUInt32BE(12), reread.entries[0].offset);

    const contents = await Promise.all(
      reread.entries.map(async (entry) =>
        Buffer.from(await readEntryData(archivePath, entry)).toString('latin1'),
      ),
    );

    assert.deepStrictEqual(contents, ['Object A', 'shape', 'pixels']);
  });

  test('refuses at open an entry whose data runs past the file', async () => {
    const archivePath = path.join(directory, 'damaged.big');
    const archive = buildShippedArchive([[Buffer.from('a.txt'), 'abc']]);

    archive.writeUInt32BE(1024, 16 + 4);
    await writeFile(archivePath, archive);

    await assert.rejects(
      readArchiveIndexTable(archivePath),
      /past the archive end/,
    );
  });

  test('writes an entry that fits over its old data, and leaves the rest', async () => {
    const archivePath = path.join(directory, 'large.big');

    await writeFile(
      archivePath,
      buildShippedArchive([
        [Buffer.from('a.ini'), 'Object A\nEnd\n'],
        [Buffer.from('b.ini'), 'Object B\nEnd\n'],
      ]),
    );

    const before = await readArchiveIndexTable(archivePath);
    const fits = await writeEntryInPlace(
      archivePath,
      before.entries[0],
      Buffer.from('Object Z\nEnd'),
    );
    const after = await readArchiveIndexTable(archivePath);
    const read = async (index: number) =>
      Buffer.from(
        await readEntryData(archivePath, after.entries[index]),
      ).toString();

    assert.ok(fits);
    assert.strictEqual(await read(0), 'Object Z\nEnd');
    assert.strictEqual(await read(1), 'Object B\nEnd\n');
    assert.strictEqual(after.entries[1].offset, before.entries[1].offset);
  });

  test('refuses an entry that outgrows its slot, and changes nothing', async () => {
    const archivePath = path.join(directory, 'large.big');
    const original = buildShippedArchive([
      [Buffer.from('a.ini'), 'short'],
      [Buffer.from('b.ini'), 'next'],
    ]);

    await writeFile(archivePath, original);

    const { entries } = await readArchiveIndexTable(archivePath);
    const fits = await writeEntryInPlace(
      archivePath,
      entries[0],
      Buffer.from('much longer than before'),
    );

    assert.strictEqual(fits, false);
    assert.deepStrictEqual(await readFile(archivePath), original);
  });

  test('never writes in place through a hard link, whose other name may be a game archive', async () => {
    const archivePath = path.join(directory, 'large.big');
    const original = buildShippedArchive([
      [Buffer.from('a.ini'), 'Object A'],
      [Buffer.from('b.ini'), 'next'],
    ]);

    await writeFile(archivePath, original);
    await link(archivePath, path.join(directory, 'INI.big'));

    const { entries } = await readArchiveIndexTable(archivePath);
    const fits = await writeEntryInPlace(archivePath, entries[0], Buffer.from('Object Z'));

    assert.strictEqual(fits, false);
    assert.deepStrictEqual(await readFile(path.join(directory, 'INI.big')), original);
  });

  test('refuses an index table longer than it reads, before allocating it', async () => {
    const archivePath = path.join(directory, 'crafted.big');
    const header = Buffer.alloc(16);
    const dataOffset = 16 + MAX_INDEX_TABLE_LENGTH + 1;

    header.write('BIGF', 0, 'latin1');
    header.writeUInt32BE(dataOffset, 12);

    const file = await open(archivePath, 'w');

    await file.write(header, 0, header.length, 0);
    await file.truncate(dataOffset);
    await file.close();

    await assert.rejects(readArchiveIndexTable(archivePath), /Index table of \d+ bytes is longer/);
  });

  test('grows the last entry, and the header size with it', async () => {
    const archivePath = path.join(directory, 'large.big');

    await writeFile(
      archivePath,
      buildShippedArchive([
        [Buffer.from('a.ini'), 'first'],
        [Buffer.from('b.ini'), 'last'],
      ]),
    );

    const { entries } = await readArchiveIndexTable(archivePath);

    assert.ok(
      await writeEntryInPlace(
        archivePath,
        entries[1],
        Buffer.from('the last, longer'),
      ),
    );

    const written = await readFile(archivePath);

    assert.strictEqual(written.readUInt32LE(4), written.length);
    assert.strictEqual(written.subarray(-16).toString(), 'the last, longer');
  });

  suite('entries sharing an offset', () => {
    const save = async (
      files: [Buffer, string][],
      index: number,
      text: string,
    ) => {
      const archivePath = path.join(directory, 'shared.big');

      await writeFile(archivePath, buildShippedArchive(files));

      const { entries } = await readArchiveIndexTable(archivePath);
      const fits = await writeEntryInPlace(
        archivePath,
        { ...entries[index], storedName: undefined },
        Buffer.from(text),
      );
      const after = await readArchiveIndexTable(archivePath);
      const read = async (at: number) =>
        Buffer.from(
          await readEntryData(archivePath, after.entries[at]),
        ).toString();

      return { fits, read };
    };

    test('refuses to fill an empty entry in front of a real one', async () => {
      const { fits, read } = await save(
        [
          [Buffer.from('a.ini'), ''],
          [Buffer.from('b.ini'), 'REAL'],
        ],
        0,
        'abc',
      );

      assert.strictEqual(fits, false);
      assert.strictEqual(await read(1), 'REAL');
    });

    test('refuses to fill one of two empty entries', async () => {
      const { fits, read } = await save(
        [
          [Buffer.from('a.ini'), ''],
          [Buffer.from('b.ini'), ''],
        ],
        0,
        'abc',
      );

      assert.strictEqual(fits, false);
      assert.strictEqual(await read(1), '');
    });

    test('writes the entry matching by name when sizes and offsets agree', async () => {
      const { fits, read } = await save(
        [
          [Buffer.from('a.ini'), ''],
          [Buffer.from('b.ini'), 'REAL'],
        ],
        1,
        'NEW!',
      );

      assert.ok(fits);
      assert.strictEqual(await read(1), 'NEW!');
      assert.strictEqual(await read(0), '');
    });
  });
});
