import * as assert from 'assert';
import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import * as path from 'path';
import {
  computeArchiveLayout,
  serializeIndexTable,
} from '../../formats/big/bigFormat';
import type { BigFileEntry } from '../../formats/big/bigFormat';
import { listBaseArchives } from '../../node/modDiff';

const buildArchive = (files: [string, string][]): Buffer => {
  const entries = new Map<string, BigFileEntry>();

  files.forEach(([name, content], index) => {
    const pendingData = Buffer.from(content, 'latin1');

    entries.set(`${name}#${index}`, {
      name,
      offset: 0,
      size: pendingData.length,
      pendingData,
    });
  });

  const layout = computeArchiveLayout(entries);
  const archive = Buffer.alloc(layout.totalSize);

  serializeIndexTable('BIGF', layout).copy(archive, 0);

  for (const { entry, offset } of layout.placedEntries) {
    Buffer.from(entry.pendingData!).copy(archive, offset);
  }

  return archive;
};

suite('Base game archives', () => {
  let folder: string;

  suiteSetup(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'bigfs-base-'));
    await mkdir(path.join(folder, 'lang'));
    await writeFile(
      path.join(folder, 'ini.big'),
      buildArchive([
        ['data\\ini\\a.ini', 'old'],
        ['data\\ini\\b.ini', 'same'],
      ]),
    );
    await writeFile(
      path.join(folder, 'lang', 'patch.big'),
      buildArchive([
        ['data\\ini\\a.ini', 'lost'],
        ['data\\lotr.str', 'one'],
        ['data\\lotr.str', 'two'],
      ]),
    );
    await writeFile(path.join(folder, 'broken.big'), Buffer.from('nope'));
  });

  suiteTeardown(() => rm(folder, { recursive: true, force: true }));

  test('lists every archive by its path in the install and reports what it cannot read', async () => {
    const { archives, unreadable } = await listBaseArchives(folder);

    assert.deepStrictEqual(unreadable, ['broken.big']);
    assert.deepStrictEqual(archives.map((each) => each.path.replace(/\\/g, '/')).sort(), ['ini.big', 'lang/patch.big']);
    assert.ok(archives.every((each) => each.entries.size > 0));
  });
});
