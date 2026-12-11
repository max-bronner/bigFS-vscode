import * as assert from 'assert';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { requireWithVscode } from './requireWithVscode';

type FakeUri = { scheme: 'file'; fsPath: string; path: string };

const toUri = (fsPath: string): FakeUri => ({ scheme: 'file', fsPath, path: fsPath.replace(/\\/g, '/') });
const handlers = new Map<string, (...args: unknown[]) => unknown>();
const errors: string[] = [];
let saveTarget: FakeUri | undefined;

const fakeVscode = {
  FileType: { File: 1, Directory: 2 },
  ProgressLocation: { Notification: 15 },
  Uri: { file: toUri, joinPath: (base: FakeUri, ...parts: string[]) => toUri(path.join(base.fsPath, ...parts)) },
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(id, handler);
      return { dispose: () => undefined };
    },
  },
  window: {
    showSaveDialog: async () => saveTarget,
    showOpenDialog: async () => undefined,
    showErrorMessage: (message: string) => void errors.push(message),
    showWarningMessage: () => undefined,
    showInformationMessage: () => undefined,
    withProgress: (_options: unknown, task: () => unknown) => task(),
  },
  workspace: {
    fs: {
      readDirectory: async () => [['a.ini', 1]],
      readFile: async () => new Uint8Array(),
      stat: async () => ({ size: 0 }),
    },
    getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback, inspect: () => undefined }),
  },
  DiagnosticSeverity: { Error: 0, Warning: 1 },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { mods, packageMod } = requireWithVscode(fakeVscode, () => ({
  mods: require('../../features/mods/modCommands') as typeof import('../../features/mods/modCommands'),
  packageMod: require('../../features/mods/packageModCommand') as typeof import('../../features/mods/packageModCommand'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

suite('Pack Folder', () => {
  let directory: string;

  setup(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'bigfs-pack-'));
    errors.length = 0;
  });

  teardown(() => rm(directory, { recursive: true, force: true }));

  test("refuses to replace one of the game's own archives", async () => {
    const retail = path.join(directory, 'INI.big');

    await writeFile(retail, 'the game\'s own');
    saveTarget = toUri(retail);
    mods.registerModCommands({
      isReadOnlyUri: (uri: FakeUri) => uri.fsPath === retail,
    } as unknown as ArchiveModel);

    await handlers.get('bigfs.packFolder')?.(toUri(path.join(directory, 'mod')));

    assert.match(errors[0] ?? '', /INI\.big was not packed/);
    assert.strictEqual(await readFile(retail, 'utf-8'), 'the game\'s own');
  });

  test("Package Mod refuses to replace one of the game's own archives", async () => {
    const retail = path.join(directory, 'INI.big');

    await writeFile(retail, 'the game\'s own');
    packageMod.registerPackageMod(
      { getSchema: async () => ({}) } as unknown as Parameters<typeof packageMod.registerPackageMod>[0],
      { isReadOnlyUri: (uri: FakeUri) => uri.fsPath === retail } as unknown as ArchiveModel,
    );

    const answer = (await handlers.get('bigfs.packageMod')?.({
      folder: toUri(path.join(directory, 'mod')),
      name: 'INI.big',
      delivery: 'gameFolder',
      target: toUri(retail),
      confirm: false,
    })) as { packed: number } | undefined;

    assert.strictEqual(answer?.packed, 0);
    assert.match(errors[0] ?? '', /INI\.big was not packed/);
    assert.strictEqual(await readFile(retail, 'utf-8'), 'the game\'s own');
  });
});
