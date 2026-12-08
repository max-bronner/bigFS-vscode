import * as assert from 'assert';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { writeFileAtomically } from '../../node/writeFileAtomically';

suite('writeFileAtomically', () => {
  let directory: string;

  setup(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'bigfs-atomic-'));
  });

  teardown(() => rm(directory, { recursive: true, force: true }));

  test('writes to one file at the same time each land whole, the last asked for last', async () => {
    const target = path.join(directory, 'asset.dat');
    const contents = [0x61, 0x62, 0x63, 0x64].map((byte) => Buffer.alloc(4 * 1024 * 1024, byte));

    await Promise.all(contents.map((content) => writeFileAtomically(target, content)));

    assert.ok((await readFile(target)).equals(contents[3]));
    assert.deepStrictEqual(await readdir(directory), ['asset.dat']);
  });

  test('writes to one file under two spellings of its path run in the order asked for', async () => {
    await mkdir(path.join(directory, 'sub'));
    const spellings = [
      path.join(directory, 'asset.dat'),
      path.join(directory, 'sub', '..', process.platform === 'win32' ? 'ASSET.dat' : 'asset.dat'),
    ];
    const contents = [Buffer.alloc(32 * 1024 * 1024, 0x61), Buffer.from('last')];

    await Promise.all(spellings.map((spelling, index) => writeFileAtomically(spelling, contents[index])));

    assert.ok((await readFile(spellings[0])).equals(contents[1]));
  });
});
