import * as assert from 'assert';
import { buildGameTree } from '../../game/install/gameView';
import type { ModTarget } from '../../services/archives/modTargets';
import { requireWithVscode } from './requireWithVscode';

class FakeUri {
  private constructor(
    readonly scheme: string,
    readonly path: string,
  ) {}

  get fsPath() {
    return this.path;
  }

  static file(fsPath: string) {
    return new FakeUri('file', fsPath.replace(/\\/g, '/'));
  }

  static from({ scheme, path }: { scheme: string; path: string }) {
    return new FakeUri(scheme, path);
  }

  static parse(value: string) {
    const [, scheme, path] = /^([a-z]+):(.*)$/.exec(value)!;

    return new FakeUri(scheme, path);
  }

  static joinPath(base: FakeUri, ...parts: string[]) {
    return new FakeUri(base.scheme, [base.path, ...parts].join('/'));
  }

  toString() {
    return `${this.scheme}:${this.path}`;
  }
}

interface PickItem {
  label: string;
  target?: ModTarget;
}

const pickLists: PickItem[][] = [];
const errorsShown: string[][] = [];
let pickLabel: string | undefined;

const vscodeStub = {
  Uri: FakeUri,
  window: {
    showQuickPick: async (items: PickItem[]) => {
      pickLists.push(items);
      return items.find((item) => item.label.includes(pickLabel ?? '\0'));
    },
    showWarningMessage: async () => undefined,
    showErrorMessage: async (message: string, ...items: string[]) => void errorsShown.push([message, ...items]),
  },
  WorkspaceEdit: class {
    createFile() {}
  },
  workspace: {
    workspaceFolders: [],
    asRelativePath: (uri: FakeUri) => uri.path,
    fs: { stat: async () => Promise.reject(new Error('not there')) },
    applyEdit: async () => false,
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { askWriteTarget, getTargetPrefix } = requireWithVscode(
  vscodeStub,
  () => require('../../features/objectGraph/writeTarget') as typeof import('../../features/objectGraph/writeTarget'),
);
const { checkTargetWins, findWriteTarget, getTargetUri, isInTarget, resolveWriteTarget, createWriteTargetStore } = requireWithVscode(
  vscodeStub,
  () => require('../../services/archives/writeTargets') as typeof import('../../services/archives/writeTargets'),
);
const { readCopyTarget } = requireWithVscode(
  vscodeStub,
  () => require('../../services/archives/modGame') as typeof import('../../services/archives/modGame'),
);
const { writeModEdits } = requireWithVscode(
  vscodeStub,
  () => require('../../services/archives/writeModEdits') as typeof import('../../services/archives/writeModEdits'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const game = { id: 'rotwk', label: 'ROTWK', kind: 'rotwk', base: true, external: true, baseUri: FakeUri.file('C:/Games/ROTWK') };
const mod = { id: 'mymod', label: 'MyMod', kind: 'mod', base: false, external: false, baseUri: FakeUri.file('C:/Mods/MyMod') };
const other = { id: 'bfme', label: 'BFME', kind: 'bfme', base: false, external: false, baseUri: FakeUri.file('C:/Other') };

const makeArchive = (name: string, folder = 'C:/Games/ROTWK', sourceId = 'rotwk') => {
  const archive = { archivePath: `${folder}/${name}`, sourceId, pathInSource: name, rootPath: `/${sourceId}/${name}` };

  return { ...archive, root: { archive, entryPath: '' } };
};

const quickgame = makeArchive('__quickgame.big');
const late = makeArchive('zmod.big');
const retail = makeArchive('ini.big');
const mine = makeArchive('__mine.big', 'C:/Mods/MyMod', 'mymod');

const createArchives = (sources: (typeof game | typeof mod | typeof other)[]) => {
  const archives = [late, retail, quickgame, mine];
  const findArchive = (uri: FakeUri) =>
    archives.find((each) => uri.scheme === 'bigfs' && uri.path.toLowerCase().startsWith(`${each.rootPath.toLowerCase()}/`));

  return {
    getSources: () => sources,
    getArchivesOf: (id: string) => archives.filter((each) => each.sourceId === id),
    getArchiveByPath: (archivePath: string) => archives.find((each) => each.archivePath.toLowerCase() === archivePath.replace(/\\/g, '/').toLowerCase()),
    isReadOnlyUri: (uri: FakeUri) => uri.path.toLowerCase().endsWith('ini.big') || !!findArchive(uri)?.archivePath.endsWith('ini.big'),
    resolveUri: (uri: FakeUri) => {
      const archive = findArchive(uri);

      return archive && { archive, entryPath: uri.path.slice(archive.rootPath.length + 1) };
    },
    scanWorkspace: async () => undefined,
    loadOrder: {
      findSource: (uri: FakeUri) =>
        uri.path.startsWith('/rotwk') || uri.path.startsWith('C:/Games') ? game : uri.path.startsWith('C:/Mods/MyMod') ? mod : uri.path.startsWith('C:/Other') ? other : undefined,
      getStack: (uri: FakeUri) => (uri.path.startsWith('C:/Mods/MyMod') ? [mod, game] : uri.path.startsWith('C:/Other') ? [other] : [game]),
      findPosition: (uri: FakeUri) => {
        const archive = findArchive(uri);

        return archive ? { layer: 0, archive: archive.pathInSource } : undefined;
      },
      describeOrigin: (uri: FakeUri) => `ROTWK › ${findArchive(uri)?.pathInSource}`,
    },
  };
};

const createState = () => {
  const held = new Map<string, unknown>();

  return { get: (key: string) => held.get(key), update: async (key: string, value: unknown) => void held.set(key, value), keys: () => [...held.keys()] };
};

const gameFile = FakeUri.from({ scheme: 'bigfs', path: '/rotwk/ini.big/data/ini/object/unit.ini' });

suite('Where the object graph writes', () => {
  setup(() => {
    pickLists.length = 0;
    pickLabel = undefined;
  });

  test('with no mod folder, the place is asked among the mod archives of the game folder, never its own, and kept', async () => {
    const archives = createArchives([game]) as never;
    const store = createWriteTargetStore(createState() as never);

    assert.strictEqual(findWriteTarget(archives, store, gameFile as never), undefined);

    pickLabel = '__quickgame.big';
    const chosen = await askWriteTarget(archives, store, gameFile as never);

    assert.deepStrictEqual(
      pickLists[0].map((item) => item.label),
      ['$(file-zip) __quickgame.big', '$(file-zip) zmod.big', '$(file-zip) Choose Archive…', '$(new-file) New Archive…'],
    );
    assert.strictEqual(typeof chosen === 'object' && chosen.archive, quickgame);
    assert.deepStrictEqual(store.get(), { kind: 'archive', fsPath: 'C:/Games/ROTWK/__quickgame.big' });
    assert.strictEqual(findWriteTarget(archives, store, gameFile as never)?.archive, quickgame);
    assert.strictEqual(pickLists.length, 1);
  });

  test('a kept place wins over the one mod folder, and one that is gone or became the game\'s is dropped', async () => {
    const archives = createArchives([mod, game]) as never;
    const state = createState();
    const store = createWriteTargetStore(state as never);

    assert.strictEqual(findWriteTarget(archives, store, gameFile as never)?.fsPath, 'C:/Mods/MyMod');
    await store.set({ kind: 'archive', fsPath: 'C:/Games/ROTWK/__quickgame.big' });
    assert.strictEqual(findWriteTarget(archives, store, gameFile as never)?.label, '__quickgame.big');
    assert.deepStrictEqual(
      [
        resolveWriteTarget(archives, { kind: 'archive', fsPath: 'C:/Games/ROTWK/ini.big' }),
        resolveWriteTarget(archives, { kind: 'archive', fsPath: 'C:/Games/ROTWK/gone.big' }),
        resolveWriteTarget(archives, { kind: 'folder', fsPath: 'C:/Mods/Other' }),
      ],
      [undefined, undefined, undefined],
    );
    await state.update('bigfs.objectGraph.writeTarget', { kind: 'disk', fsPath: 3 });
    assert.strictEqual(store.get(), undefined);
  });

  test("a file of a mod folder is written in its own mod, and a kept place of a game that does not load the file is not used", async () => {
    const archives = createArchives([mod, game, other]) as never;
    const store = createWriteTargetStore(createState() as never);

    await store.set({ kind: 'archive', fsPath: 'C:/Games/ROTWK/__quickgame.big' });

    assert.deepStrictEqual(
      [
        findWriteTarget(archives, store, FakeUri.file('C:/Mods/MyMod/data/ini/object/unit.ini') as never)?.fsPath,
        findWriteTarget(archives, store, gameFile as never)?.label,
        findWriteTarget(archives, store, FakeUri.file('C:/Other/data/ini/object/unit.ini') as never)?.fsPath,
      ],
      ['C:/Mods/MyMod', '__quickgame.big', 'C:/Mods/MyMod'],
    );

    await store.set({ kind: 'archive', fsPath: 'C:/Mods/MyMod/__mine.big' });
    assert.strictEqual(findWriteTarget(archives, store, FakeUri.file('C:/Mods/MyMod/data/ini/object/unit.ini') as never)?.label, '__mine.big');
  });

  test('a file goes into the archive at its game path, which is inside the place and nowhere else', async () => {
    const archives = createArchives([game]);
    const target = resolveWriteTarget(archives as never, { kind: 'archive', fsPath: 'C:/Games/ROTWK/__quickgame.big' })!;
    const uri = getTargetUri(target, 'data/ini/weapon.ini');
    const created = await readCopyTarget(target, { root: buildGameTree([]), isModFile: () => false } as never, 'data/ini/weapon.ini');

    assert.deepStrictEqual([uri.toString(), getTargetPrefix(target)], ['bigfs:/rotwk/__quickgame.big/data/ini/weapon.ini', 'Quickgame']);
    assert.deepStrictEqual(created, { kind: 'create', uri: uri.toString(), lines: [], holdsDefinition: false });
    assert.deepStrictEqual(
      [isInTarget(archives as never, target, uri as never), isInTarget(archives as never, target, FakeUri.parse('bigfs:/rotwk/zmod.big/data/ini/weapon.ini') as never)],
      [true, false],
    );
  });

  test("an archive that sorts after the game's loses its path, and the write is refused with a name that wins", async () => {
    const archives = createArchives([game]);
    const winner = { entryPath: 'data/ini/weapon.ini', origin: 'ini.big', ref: { kind: 'entry', node: { archive: retail, entryPath: 'data/ini/weapon.ini' } } };
    const gameView = { getRoot: async () => buildGameTree([winner]) };
    const losing = resolveWriteTarget(archives as never, { kind: 'archive', fsPath: 'C:/Games/ROTWK/zmod.big' })!;
    const winning = resolveWriteTarget(archives as never, { kind: 'archive', fsPath: 'C:/Games/ROTWK/__quickgame.big' })!;
    const winnerUri = FakeUri.parse('bigfs:/rotwk/ini.big/data/ini/weapon.ini');
    const planned = [{ kind: 'create' as const, uri: getTargetUri(losing, 'data/ini/weapon.ini').toString(), lines: ['Weapon A', 'End'] }];
    const outcome = await writeModEdits({ archives, gameView } as never, losing, planned, 'New weapon');

    assert.deepStrictEqual(
      [checkTargetWins(archives as never, winning, 'data/ini/weapon.ini', winnerUri as never), checkTargetWins(archives as never, losing, 'data/ini/weapon.ini', winnerUri as never)],
      [{ wins: true }, { wins: false, suggestion: '_zmod.big' }],
    );
    assert.deepStrictEqual(outcome, {
      kind: 'refused',
      reason: 'zmod.big loses to ROTWK › ini.big at data/ini/weapon.ini, so the game would go on loading that copy. Renamed _zmod.big, the archive would win.',
    });

    const shadowed = { entryPath: 'data/ini/weapon.ini', origin: 'zmod.big', ref: { kind: 'entry', node: { archive: late, entryPath: 'data/ini/weapon.ini' } } };
    const again = await readCopyTarget(losing, { root: buildGameTree([winner, shadowed]), isModFile: () => false } as never, 'data/ini/weapon.ini');

    assert.strictEqual(again, 'zmod.big holds data/ini/weapon.ini already, but the game loads another copy of it; rename the archive so it sorts first');
  });

  test('a refused save of the archive says the system refused it, in the words a refused write uses', async () => {
    const archives = createArchives([game]);
    const target = { ...resolveWriteTarget(archives as never, { kind: 'archive', fsPath: 'C:/Games/ROTWK/__quickgame.big' })!, fsPath: 'C:/bigfs-missing-folder/__quickgame.big' };
    const planned = [{ kind: 'create' as const, uri: getTargetUri(target, 'data/ini/weapon.ini').toString(), lines: ['Weapon A', 'End'] }];
    const outcome = await writeModEdits({ archives, gameView: { getRoot: async () => buildGameTree([]) } } as never, target, planned, 'New weapon');

    assert.match(typeof outcome === 'object' && outcome.kind === 'refused' ? outcome.reason : '', /allow writing __quickgame\.big/);
    assert.match(errorsShown.at(-1)?.[0] ?? '', /allow writing __quickgame\.big/);
  });

  test('a new file outside the chosen place is refused before anything is written', async () => {
    const archives = createArchives([game]);
    const target = resolveWriteTarget(archives as never, { kind: 'archive', fsPath: 'C:/Games/ROTWK/__quickgame.big' })!;
    const planned = [{ kind: 'create' as const, uri: 'bigfs:/rotwk/zmod.big/data/ini/weapon.ini', lines: ['Weapon A', 'End'] }];
    const outcome = await writeModEdits({ archives, gameView: {} } as never, target, planned, 'New weapon');

    assert.deepStrictEqual(outcome, { kind: 'refused', reason: '/rotwk/zmod.big/data/ini/weapon.ini is read-only' });
  });
});
