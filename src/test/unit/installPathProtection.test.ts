import * as assert from 'assert';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { isGameArchiveBelow } from '../../game/install/gameArchives';
import { requireWithVscode } from './requireWithVscode';

type FakeUri = { scheme: 'file'; fsPath: string };

const toUri = (fsPath: string): FakeUri => ({ scheme: 'file', fsPath });

const fakeVscode = {
  Uri: { file: toUri },
  FileSystemError: { NoPermissions: (message: string) => new Error(message) },
  workspace: { getConfiguration: () => ({ get: () => undefined }) },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { policies, sourcesModule } = requireWithVscode(fakeVscode, () => ({
  policies: require('../../services/archives/archivePolicy') as typeof import('../../services/archives/archivePolicy'),
  sourcesModule: require('../../services/archives/archiveSource') as typeof import('../../services/archives/archiveSource'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const sourceAt = (id: string, fsPath: string): ArchiveSource =>
  ({ id, label: id, kind: 'mod', external: false, base: false, baseUri: toUri(fsPath) }) as unknown as ArchiveSource;

const work = sourceAt('work', '/work');
const INSTALL_PATHS = ['', '/work/Games/BFME2/'];

const createPolicy = (isProtecting = true) =>
  policies.createArchivePolicy(
    () => [work],
    () => isProtecting,
    () => undefined,
    () => INSTALL_PATHS,
  );

const archiveAt = (pathInSource: string) => ({
  sourceId: 'work',
  pathInSource,
  name: pathInSource.split('/').at(-1) ?? '',
});

suite("The game's own archives below a known install path", () => {
  test('are read-only in a folder below the opened one that no scan marked as an install', () => {
    const policy = createPolicy();

    for (const pathInSource of ['Games/BFME2/INI.big', 'Games/BFME2/lang/English.big']) {
      assert.strictEqual(policy.isArchiveReadOnly(archiveAt(pathInSource)), true, pathInSource);
      assert.throws(
        () => policy.ensureArchiveWritable(archiveAt(pathInSource)),
        /bigfs\.protectGameArchives/,
      );
      assert.strictEqual(policy.isProtectedPath(`/work/${pathInSource}`), true, pathInSource);
    }
    assert.strictEqual(policy.isArchiveReadOnly(archiveAt('Games/BFME2/___mymod.big')), false);
  });

  test('are matched by a name either game ships, the game there being unknown', () => {
    const policy = createPolicy();

    for (const pathInSource of [
      'Games/BFME2/_patch101.big',
      'Games/BFME2/data2.big',
      'Games/BFME2/lang/EnglishPatch103.big',
      'Games/BFME2/apt/libSnow.big',
    ]) {
      assert.strictEqual(policy.isArchiveReadOnly(archiveAt(pathInSource)), true, pathInSource);
    }
  });

  test('leave an archive of the same name outside every install path writable', () => {
    const policy = createPolicy();

    assert.strictEqual(policy.isArchiveReadOnly(archiveAt('Mods/INI.big')), false);
    assert.strictEqual(policy.isArchiveReadOnly(archiveAt('Games/INI.big')), false);
    assert.doesNotThrow(() => policy.ensureArchiveWritable(archiveAt('Mods/INI.big')));
  });

  test('do not claim a sibling folder that shares the start of a path', () => {
    const policy = createPolicy();
    const sources = [sourceAt('a', '/mods/a'), sourceAt('a2', '/mods/a2x')];

    assert.strictEqual(policy.isArchiveReadOnly(archiveAt('Games/BFME2-mods/INI.big')), false);
    assert.strictEqual(policy.isProtectedPath('/work/Games/BFME2-mods/lang/English.big'), false);
    assert.strictEqual(
      sourcesModule.findSourceFor(sources, toUri('/mods/a2/INI.big') as never),
      undefined,
    );
    assert.strictEqual(
      sourcesModule.findSourceFor(sources, toUri('/mods/a/INI.big') as never)?.id,
      'a',
    );
  });

  test('are writable once the setting is off', () => {
    const policy = createPolicy(false);

    assert.strictEqual(policy.isArchiveReadOnly(archiveAt('Games/BFME2/INI.big')), false);
    assert.strictEqual(policy.isProtectedPath('/work/Games/BFME2/INI.big'), false);
    assert.doesNotThrow(() => policy.ensureArchiveWritable(archiveAt('Games/BFME2/INI.big')));
  });

  test('are matched without casing and by either separator where the file system ignores case', () => {
    const installPaths = ['C:\\Games\\BFME2\\'];

    assert.strictEqual(isGameArchiveBelow('c:/games/bfme2/lang/english.big', installPaths, true), true);
    assert.strictEqual(isGameArchiveBelow('C:\\Games\\BFME2\\ini.big', installPaths, true), true);
    assert.strictEqual(isGameArchiveBelow('c:/games/bfme2/ini.big', ['C:/Games/BFME2'], false), false);
  });
});
