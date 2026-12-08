import * as assert from 'assert';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import type { GameId } from '../../game/install/installLayers';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchivePolicy } from '../../services/archives/archivePolicy';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import type { ExtensionContext, LogOutputChannel, Uri } from 'vscode';
import type { Archive, EntryChange } from '../../services/archives/archive';
import type { ArchiveLookup } from '../../services/archives/archiveOperations';
import type { ExplorerRow } from '../../services/archives/explorerRow';
import type { ExplorerSelection } from '../../services/archives/explorerSelection';
import type { VirtualNode } from '../../services/archives/virtualNode';
import { requireWithVscode } from './requireWithVscode';

type FakeUri = { scheme: 'file'; fsPath: string; path: string };

const toUri = (fsPath: string): FakeUri => ({ scheme: 'file', fsPath, path: fsPath.replace(/\\/g, '/') });
const fileAt = (...parts: string[]) => toUri(path.join(...parts)) as unknown as Uri;
const warnings: string[] = [];
const errors: string[] = [];
const handlers = new Map<string, (...args: unknown[]) => unknown>();
let typedName = '';
let validation: string | undefined;
let saveTarget: FakeUri | undefined;

class FakeFileSystemError extends Error {
  constructor(
    readonly code: string,
    message: unknown,
  ) {
    super(String(message));
  }
}

const fakeVscode = {
  FileType: { File: 1, Directory: 2 },
  ProgressLocation: { Notification: 15 },
  Uri: {
    file: toUri,
    parse: toUri,
    joinPath: (base: FakeUri, ...parts: string[]) => toUri(path.join(base.fsPath, ...parts)),
  },
  EventEmitter: class {
    event = () => ({ dispose: () => undefined });
    fire() {}
    dispose() {}
  },
  WorkspaceEdit: class {},
  FileSystemError: {
    NoPermissions: (message: unknown) => new FakeFileSystemError('NoPermissions', message),
    FileNotADirectory: (message: unknown) => new FakeFileSystemError('FileNotADirectory', message),
  },
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(id, handler);
      return { dispose: () => undefined };
    },
  },
  window: {
    showWarningMessage: (message: string) => void warnings.push(message),
    showInformationMessage: () => undefined,
    showErrorMessage: (message: string) => void errors.push(message),
    showSaveDialog: async () => saveTarget,
    showQuickPick: async () => undefined,
    withProgress: (_options: unknown, task: () => unknown) => task(),
    showInputBox: async (options: { validateInput: (value: string) => string | undefined }) => {
      validation = options.validateInput(typedName);
      return validation ? undefined : typedName;
    },
  },
  workspace: {
    textDocuments: [],
    getConfiguration: () => ({ get: () => undefined }),
    fs: {
      readDirectory: async (folder: FakeUri) =>
        (await readdir(folder.fsPath).catch(() => [])).map((name) => [name, 1]),
      stat: async () => ({ size: 1 }),
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { actions, fileActions, operations, tree, gameViews, nodeCommands, policies, mods, recorders, sourcesModule } = requireWithVscode(fakeVscode, () => ({
  actions: require('../../features/explorer/archiveFileActions') as typeof import('../../features/explorer/archiveFileActions'),
  fileActions: require('../../features/explorer/fileActions') as typeof import('../../features/explorer/fileActions'),
  operations: require('../../services/archives/archiveOperations') as typeof import('../../services/archives/archiveOperations'),
  tree: require('../../services/archives/virtualTree') as typeof import('../../services/archives/virtualTree'),
  gameViews: require('../../game/install/gameView') as typeof import('../../game/install/gameView'),
  nodeCommands: require('../../services/archives/nodeCommands') as typeof import('../../services/archives/nodeCommands'),
  policies: require('../../services/archives/archivePolicy') as typeof import('../../services/archives/archivePolicy'),
  mods: require('../../features/mods/modCommands') as typeof import('../../features/mods/modCommands'),
  recorders: require('../../services/archives/recordInstallFolders') as typeof import('../../services/archives/recordInstallFolders'),
  sourcesModule: require('../../services/archives/archiveSource') as typeof import('../../services/archives/archiveSource'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

type Reach = 'workspace' | 'nested' | 'external';

const REACHES: readonly Reach[] = ['workspace', 'nested', 'external'];

const ORIGINALS = [
  'INI.big',
  'lang/English.big',
  'lang/EnglishAudio.big',
  'lang/germanpatch105.big',
  'apt/MainMenu.big',
  '_patch101.big',
  '_patch103.big',
];

const OWN_ARCHIVES = ['MyMod.big', 'lang/MyLang.big', 'apt/MyMovie.big', 'lang/englishstrings202_v9.0.0.big'];

interface Install {
  folder: string;
  folderInSource: string;
  source: ArchiveSource;
  policy: ArchivePolicy;
  row: ExplorerRow;
  model: ArchiveModel;
}

suite('Archives of your own in a game install', () => {
  let root: string;
  let isProtecting: boolean;

  const setUpInstall = async (reach: Reach): Promise<Install> => {
    const base = path.join(root, reach);
    const folderInSource = reach === 'nested' ? 'Games/BFME2' : '';
    const folder = path.join(base, ...folderInSource.split('/').filter(Boolean));

    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'lotrbfme2.exe'), '');

    const source = {
      id: reach,
      label: reach,
      kind: reach === 'nested' ? 'mod' : 'bfme2',
      base: reach === 'external',
      external: reach === 'external',
      baseUri: toUri(base),
    } as unknown as ArchiveSource;
    const installFolders = new Map<string, GameId>();
    const checked = new Map();

    for (const original of [...ORIGINALS, ...OWN_ARCHIVES]) {
      await recorders.recordInstallFolders(
        source,
        folderInSource ? `${folderInSource}/${original}` : original,
        installFolders,
        checked,
      );
    }

    const policy = policies.createArchivePolicy(
      () => [source],
      () => isProtecting,
      (sourceId, inSource) => installFolders.get(sourcesModule.getInstallFolderKey(sourceId, inSource)),
      () => (reach === 'external' ? [folder] : []),
    );
    const model = {
      getSources: () => [source],
      isReadOnly: policy.isArchiveReadOnly,
      isReadOnlyUri: (uri: Uri) => policy.isFileReadOnly(uri),
      getArchiveByPath: () => undefined,
    } as unknown as ArchiveModel;
    const row = (
      folderInSource
        ? { kind: 'folder', sourceId: reach, path: folderInSource, name: 'BFME2' }
        : { kind: 'source', source }
    ) as ExplorerRow;

    return { folder, folderInSource, source, policy, row, model };
  };

  const archiveIn = (install: Install, pathInInstall: string) => {
    const pathInSource = install.folderInSource ? `${install.folderInSource}/${pathInInstall}` : pathInInstall;

    return { sourceId: install.source.id, pathInSource, name: path.posix.basename(pathInSource) };
  };

  setup(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'bigfs-scope-'));
    await mkdir(path.join(root, 'work'));
    await writeFile(path.join(root, 'work', 'a.ini'), 'x');
    isProtecting = true;
    warnings.length = 0;
    errors.length = 0;
    validation = undefined;
  });

  teardown(() => rm(root, { recursive: true, force: true }));

  for (const reach of REACHES) {
    test(`a new archive is created in an install reached as ${reach}`, async () => {
      const install = await setUpInstall(reach);

      typedName = 'MyMod';
      await actions.createArchive(install.model, install.row);

      assert.deepStrictEqual(warnings, []);
      assert.strictEqual(validation, undefined);
      assert.ok((await readdir(install.folder)).includes('MyMod.big'));
    });

    test(`a folder is packed into a new archive in an install reached as ${reach}`, async () => {
      const install = await setUpInstall(reach);
      const packed = path.join(install.folder, 'MyMod.big');

      saveTarget = toUri(packed);
      mods.registerModCommands(install.model);
      await handlers.get('bigfs.packFolder')?.(toUri(path.join(root, 'work')));

      assert.deepStrictEqual(errors, []);
      assert.ok((await readdir(install.folder)).includes('MyMod.big'));
    });

    test(`an archive of your own is writable in an install reached as ${reach}`, async () => {
      const install = await setUpInstall(reach);

      for (const pathInInstall of OWN_ARCHIVES) {
        const own = archiveIn(install, pathInInstall);

        assert.strictEqual(install.policy.isArchiveReadOnly(own), false, pathInInstall);
        assert.doesNotThrow(() => install.policy.ensureArchiveWritable(own), pathInInstall);
        assert.strictEqual(
          install.policy.isFileReadOnly(fileAt(install.folder, ...pathInInstall.split('/'))),
          false,
          pathInInstall,
        );
      }
      assert.strictEqual(install.policy.isFileReadOnly(fileAt(install.folder, 'art', 'shot.tga')), false);
    });

    test(`the game's own archives stay read-only in an install reached as ${reach}`, async () => {
      const install = await setUpInstall(reach);

      for (const original of ORIGINALS) {
        const archive = archiveIn(install, original);

        assert.strictEqual(install.policy.isArchiveReadOnly(archive), true, original);
        assert.strictEqual(install.policy.isFileReadOnly(fileAt(install.folder, ...original.split('/'))), true, original);
        assert.throws(
          () => install.policy.ensureArchiveWritable(archive),
          (error: unknown) =>
            error instanceof FakeFileSystemError &&
            error.code === 'NoPermissions' &&
            error.message.includes('bigfs.protectGameArchives'),
          original,
        );
      }

      typedName = 'ini';
      await actions.createArchive(install.model, install.row);
      assert.match(validation ?? '', /ini\.big.*came with the game|ini\.big.*game's own archives/is);

      saveTarget = toUri(path.join(install.folder, 'INI.big'));
      mods.registerModCommands(install.model);
      await handlers.get('bigfs.packFolder')?.(toUri(path.join(root, 'work')));
      assert.match(errors[0] ?? '', /INI\.big was not packed/);
      assert.ok(!(await readdir(install.folder)).some((name) => /\.big$/i.test(name)));
    });

    test(`the game's own archives are writable with the protection off in an install reached as ${reach}`, async () => {
      const install = await setUpInstall(reach);

      isProtecting = false;
      for (const original of ORIGINALS) {
        assert.strictEqual(install.policy.isArchiveReadOnly(archiveIn(install, original)), false, original);
        assert.doesNotThrow(() => install.policy.ensureArchiveWritable(archiveIn(install, original)));
        assert.strictEqual(install.policy.isFileReadOnly(fileAt(install.folder, ...original.split('/'))), false);
      }
    });
  }

  interface FakeArchive {
    sourceId: string;
    pathInSource: string;
    name: string;
    archivePath: string;
    root: VirtualNode;
    applyChanges(changes: readonly EntryChange[]): Promise<void>;
  }

  const setUpTransfers = (install: Install) => {
    const applied: string[] = [];
    const archiveAt = (pathInInstall: string, entryPaths: string[]): FakeArchive => {
      const pathInSource = install.folderInSource ? `${install.folderInSource}/${pathInInstall}` : pathInInstall;
      const archive = {
        sourceId: install.source.id,
        pathInSource,
        name: path.posix.basename(pathInSource),
        archivePath: path.join(install.folder, pathInInstall),
        applyChanges: async (changes: readonly EntryChange[]) =>
          void applied.push(...changes.map((change) => `${archive.name}: ${change.kind} ${'path' in change ? change.path : change.from}`)),
      } as FakeArchive;

      archive.root = tree.buildVirtualTree(archive as unknown as Archive, entryPaths);
      return archive;
    };
    const lookup = {
      getArchiveOf: (node: VirtualNode) => node.archive,
      getDirectoryContent: (directory: VirtualNode) => ({
        files: tree.getFileNodes(directory).map((node) => tree.getRelativeEntryPath(directory, node)),
        directories: [],
      }),
      readFiles: async <T extends { node: VirtualNode }>(items: readonly T[], onFile: (item: T, content: Uint8Array) => Promise<void>) => {
        for (const item of items) {
          await onFile(item, Buffer.from('x'));
        }
      },
      fireChanged: () => undefined,
    } as unknown as ArchiveLookup;
    const archiveOperations = operations.createArchiveOperations(lookup, install.policy, {
      error: () => undefined,
    } as unknown as LogOutputChannel);
    const model = {
      ...install.model,
      getDirectoryContent: lookup.getDirectoryContent,
      transferNodes: archiveOperations.transferNodes,
      copyNodes: archiveOperations.copyNodes,
      moveNodes: archiveOperations.moveNodes,
    } as unknown as ArchiveModel;

    return { applied, archiveAt, model };
  };

  const MAPS_ENTRIES = ['maps/map mp fords of isen/map mp fords of isen.map', 'maps/map mp fords of isen/map.str'];

  for (const reach of ['external', 'workspace'] as const) {
    for (const operation of ['copy', 'move'] as const) {
      test(`a folder of the game's Maps.big is ${operation === 'copy' ? 'pasted' : 'dragged'} into an archive of your own in an install reached as ${reach}`, async () => {
        const install = await setUpInstall(reach);
        const { applied, archiveAt, model } = setUpTransfers(install);
        const maps = archiveAt('Maps.big', MAPS_ENTRIES);
        const own = archiveAt('MyMaps.big', ['data/ini/x.ini']);
        const mapsFolder = maps.root.children?.get('maps') as VirtualNode;

        const outcome = await fileActions.transferNodes(model, [mapsFolder], own.root, operation);

        assert.deepStrictEqual(warnings, []);
        assert.deepStrictEqual(outcome, { transferred: 2, moved: false });
        assert.deepStrictEqual(
          applied,
          MAPS_ENTRIES.map((entryPath) => `MyMaps.big: put ${entryPath}`),
        );
      });
    }
  }

  test('a folder of the game view is copied into an archive of your own, whichever archives its files come from', async () => {
    const install = await setUpInstall('workspace');
    const { applied, archiveAt, model } = setUpTransfers(install);
    const own = archiveAt('MyMaps.big', ['maps/my map/my map.map', 'copies/readme.txt']);
    const maps = archiveAt('Maps.big', MAPS_ENTRIES);
    const gameRoot = gameViews.buildGameTree(
      [own, maps].flatMap((archive) =>
        tree.getFileNodes(archive.root).map((node) => ({
          entryPath: node.entryPath,
          ref: { kind: 'entry' as const, node, base: false },
          origin: archive.name,
        })),
      ),
    );
    const mapsRow = { kind: 'game', node: gameRoot.children?.get('maps') } as ExplorerRow;
    let copied: VirtualNode[] = [];
    const register = nodeCommands.createNodeCommandRegistrar(
      { subscriptions: [] } as unknown as ExtensionContext,
      { rows: [] } as unknown as ExplorerSelection,
    );

    register('bigfs.copy', async (targets) => {
      copied = targets;
    });
    await handlers.get('bigfs.copy')?.(mapsRow);
    assert.strictEqual(copied.length, 1, 'the game view folder is offered to the copy');

    const copies = own.root.children?.get('copies') as VirtualNode;
    const outcome = await fileActions.transferNodes(model, copied, copies, 'copy');

    assert.deepStrictEqual(warnings, []);
    assert.deepStrictEqual(outcome, { transferred: 3, moved: false });
    assert.deepStrictEqual(applied.sort(), [
      'MyMaps.big: put copies/maps/map mp fords of isen/map mp fords of isen.map',
      'MyMaps.big: put copies/maps/map mp fords of isen/map.str',
      'MyMaps.big: put copies/maps/my map/my map.map',
    ]);
  });
});
