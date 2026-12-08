import * as assert from 'assert';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { CopyArchives } from '../../services/archives/writeModCopies';
import type { ModCopy } from '../../services/archives/modCopies';
import { requireWithVscode } from './requireWithVscode';

const makeFileUri = (fsPath: string) => ({ scheme: 'file', fsPath, path: fsPath.replace(/\\/g, '/'), toString: () => `file:${fsPath}` });

const fakeVscode = {
  FileType: { File: 1, Directory: 2 },
  Uri: { file: makeFileUri },
  workspace: { fs: { stat: (uri: { fsPath: string }) => stat(uri.fsPath) } },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { planModCopies, writeModCopies } = requireWithVscode(
  fakeVscode,
  () => require('../../services/archives/writeModCopies') as typeof import('../../services/archives/writeModCopies'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const NO_ARCHIVES = { readFiles: async () => undefined } as unknown as CopyArchives;

suite('Writing copies into a mod folder', () => {
  let root: string;
  let source: string;
  let mod: string;
  const copy = (gamePath: string): ModCopy => ({ gamePath, source: { kind: 'loose', uri: makeFileUri(path.join(source, ...gamePath.split('/'))) as never } });

  setup(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'bigfs-modcopies-'));
    source = path.join(root, 'game');
    mod = path.join(root, 'mod');
    await mkdir(path.join(source, 'data', 'ini'), { recursive: true });
    await writeFile(path.join(source, 'data', 'ini', 'weapon.ini'), 'Weapon Spear\nEnd\n');
    await writeFile(path.join(source, 'data', 'ini', 'armor.ini'), 'Armor Plate\nEnd\n');
    await mkdir(path.join(mod, 'data', 'ini'), { recursive: true });
    await writeFile(path.join(mod, 'data', 'ini', 'armor.ini'), 'Armor Mine\nEnd\n');
  });

  teardown(() => rm(root, { recursive: true, force: true }));

  test('a plan names where each copy lands and the places that hold a file already, writing nothing', async () => {
    const plan = await planModCopies(NO_ARCHIVES, [copy('data/ini/weapon.ini'), copy('data/ini/armor.ini')], { kind: 'folder', fsPath: mod });

    assert.deepStrictEqual(
      plan.files.map(({ uri }) => path.relative(mod, uri.fsPath)),
      [path.join('data', 'ini', 'weapon.ini'), path.join('data', 'ini', 'armor.ini')],
    );
    assert.deepStrictEqual(plan.existing, ['data/ini/armor.ini']);
    await assert.rejects(stat(path.join(mod, 'data', 'ini', 'weapon.ini')));
  });

  test('declining to replace writes nothing; agreeing writes every copy at its game path', async () => {
    const copies = [copy('data/ini/weapon.ini'), copy('data/ini/armor.ini')];
    const asked: (readonly string[])[] = [];

    assert.strictEqual(
      await writeModCopies(NO_ARCHIVES, copies, { kind: 'folder', fsPath: mod }, async (existing) => (asked.push(existing), false)),
      undefined,
    );
    assert.deepStrictEqual(asked, [['data/ini/armor.ini']]);
    await assert.rejects(stat(path.join(mod, 'data', 'ini', 'weapon.ini')));

    const written = await writeModCopies(NO_ARCHIVES, copies, { kind: 'folder', fsPath: mod }, async () => true);

    assert.strictEqual(written?.length, 2);
    assert.strictEqual(await readFile(path.join(mod, 'data', 'ini', 'weapon.ini'), 'utf8'), 'Weapon Spear\nEnd\n');
    assert.strictEqual(await readFile(path.join(mod, 'data', 'ini', 'armor.ini'), 'utf8'), 'Armor Plate\nEnd\n');
  });

  test('a loose file already where it would land is left as it is', async () => {
    const inPlace: ModCopy = { gamePath: 'data/ini/armor.ini', source: { kind: 'loose', uri: makeFileUri(path.join(mod, 'data', 'ini', 'armor.ini')) as never } };
    const plan = await planModCopies(NO_ARCHIVES, [inPlace], { kind: 'folder', fsPath: mod });

    assert.deepStrictEqual(plan, { files: [], existing: [] });
  });
});
