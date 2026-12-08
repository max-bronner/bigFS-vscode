import * as assert from 'assert';
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { GameId } from '../../game/install/installLayers';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { requireWithVscode } from './requireWithVscode';

type FakeUri = { scheme: 'file'; fsPath: string };

const toUri = (fsPath: string): FakeUri => ({ scheme: 'file', fsPath });

const fakeVscode = {
  Uri: {
    file: toUri,
    joinPath: (base: FakeUri, ...parts: string[]) => toUri(path.join(base.fsPath, ...parts)),
  },
  FileSystemError: { NoPermissions: (message: string) => new Error(message) },
  workspace: { getConfiguration: () => ({ get: () => undefined }) },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { recorders, policies, sourcesModule } = requireWithVscode(fakeVscode, () => ({
  recorders: require('../../services/archives/recordInstallFolders') as typeof import('../../services/archives/recordInstallFolders'),
  policies: require('../../services/archives/archivePolicy') as typeof import('../../services/archives/archivePolicy'),
  sourcesModule: require('../../services/archives/archiveSource') as typeof import('../../services/archives/archiveSource'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

suite('An install nested in a workspace folder', () => {
  let workspaceFolder: string;

  setup(async () => {
    workspaceFolder = await mkdtemp(path.join(tmpdir(), 'bigfs-nested-'));
    await mkdir(path.join(workspaceFolder, 'Games', 'BFME2'), { recursive: true });
    await writeFile(path.join(workspaceFolder, 'Games', 'BFME2', 'lotrbfme2.exe'), '');
  });

  teardown(() => rm(workspaceFolder, { recursive: true, force: true }));

  test("keeps the game's own archives read-only, and reads its folder once", async () => {
    const source = {
      id: 'work',
      label: 'work',
      kind: 'mod',
      external: false,
      baseUri: toUri(workspaceFolder),
    } as unknown as ArchiveSource;
    const installFolders = new Map<string, GameId>();
    const checked = new Map();
    const paths = [
      'Games/BFME2/INI.big',
      'Games/BFME2/lang/English.big',
      'Games/BFME2/Maps.big',
      'Games/BFME2/___mymod.big',
      'Games/INI.big',
    ];

    for (const pathInSource of paths) {
      await recorders.recordInstallFolders(source, pathInSource, installFolders, checked);
    }

    const policy = policies.createArchivePolicy(
      () => [source],
      () => true,
      (sourceId, folder) =>
        installFolders.get(sourcesModule.getInstallFolderKey(sourceId, folder)),
    );

    assert.deepStrictEqual(
      paths.map((pathInSource) =>
        policy.isArchiveReadOnly({ sourceId: 'work', pathInSource, name: path.basename(pathInSource) }),
      ),
      [true, true, true, false, false],
    );
    assert.deepStrictEqual([...checked.keys()].sort(), ['work/games', 'work/games/bfme2']);
  });

  test("protects only the archives the install's own game ships", async () => {
    await mkdir(path.join(workspaceFolder, 'Games', 'ROTWK'), { recursive: true });
    await writeFile(path.join(workspaceFolder, 'Games', 'ROTWK', 'lotrbfme2ep1.exe'), '');
    const source = {
      id: 'work',
      label: 'work',
      kind: 'mod',
      external: false,
      baseUri: toUri(workspaceFolder),
    } as unknown as ArchiveSource;
    const installFolders = new Map<string, GameId>();
    const checked = new Map();
    const names = ['_patch101.big', 'lang/EnglishPatch103.big', '_patch201.big', 'apt/libSnow.big'];

    for (const name of names) {
      for (const install of ['Games/BFME2', 'Games/ROTWK']) {
        await recorders.recordInstallFolders(source, `${install}/${name}`, installFolders, checked);
      }
    }

    const policy = policies.createArchivePolicy(
      () => [source],
      () => true,
      (sourceId, folder) => installFolders.get(sourcesModule.getInstallFolderKey(sourceId, folder)),
      () => [path.join(workspaceFolder, 'Games', 'BFME2'), path.join(workspaceFolder, 'Games', 'ROTWK')],
    );
    const isReadOnly = (pathInSource: string) =>
      policy.isArchiveReadOnly({ sourceId: 'work', pathInSource, name: path.basename(pathInSource) });

    assert.deepStrictEqual(
      names.map((name) => [isReadOnly(`Games/BFME2/${name}`), isReadOnly(`Games/ROTWK/${name}`)]),
      [
        [true, false],
        [true, false],
        [false, true],
        [false, true],
      ],
    );
  });

  test('judges an archive at the root of an install source by the game the source holds', () => {
    const sourceOf = (kind: string) =>
      ({ id: kind, label: kind, kind, external: true, baseUri: toUri(workspaceFolder) }) as unknown as ArchiveSource;
    const isReadOnly = (kind: string, pathInSource: string) =>
      policies
        .createArchivePolicy(
          () => [sourceOf(kind)],
          () => true,
          () => undefined,
          () => [workspaceFolder],
        )
        .isArchiveReadOnly({ sourceId: kind, pathInSource, name: path.basename(pathInSource) });

    assert.strictEqual(isReadOnly('bfme2', '_patch103.big'), true);
    assert.strictEqual(isReadOnly('rotwk', '_patch103.big'), false);
    assert.strictEqual(isReadOnly('rotwk', 'data2.big'), true);
    assert.strictEqual(isReadOnly('bfme2', 'data2.big'), false);
  });
});
