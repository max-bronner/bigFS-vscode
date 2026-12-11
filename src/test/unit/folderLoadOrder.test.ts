import * as assert from 'assert';
import type { LogOutputChannel, Uri } from 'vscode';
import { explainFileNotLoaded } from '../../features/iniLanguage/explainFileNotLoaded';
import { explainUnresolvedReference } from '../../features/iniLanguage/explainUnresolvedReference';
import { compareLoadPositions } from '../../game/install/gameView';
import { buildStacks } from '../../game/install/installLayers';
import type { InstallKind, GameId } from '../../game/install/installLayers';
import type { Archive } from '../../services/archives/archive';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import type { VirtualNode } from '../../services/archives/virtualNode';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const makeUri = (scheme: string, path: string): Uri =>
  ({
    scheme,
    path,
    fsPath: scheme === 'file' ? path : '',
    toString: () => `${scheme}:${path}`,
  }) as unknown as Uri;

const noEvent = () => ({ dispose: () => undefined });
const looseFiles = new Map<string, string[]>();
const configuration = new Map<string, unknown>();

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  ProgressLocation: { Window: 10 },
  Uri: {
    from: ({ scheme, path }: { scheme: string; path: string }) => makeUri(scheme, path),
    file: (path: string) => makeUri('file', path),
    joinPath: (base: Uri, ...parts: string[]) =>
      makeUri(base.scheme, [base.path, ...parts].join('/')),
  },
  EventEmitter: class {
    event = noEvent;
    fire(): void {}
    dispose(): void {}
  },
  window: { withProgress: (_: unknown, task: () => unknown) => task() },
  workspace: {
    createFileSystemWatcher: () => ({
      onDidChange: noEvent,
      onDidCreate: noEvent,
      onDidDelete: noEvent,
      dispose: () => undefined,
    }),
    getConfiguration: () => ({
      get: (key: string, defaultValue: unknown) => (configuration.has(key) ? configuration.get(key) : defaultValue),
    }),
    onDidChangeConfiguration: noEvent,
    onDidChangeTextDocument: noEvent,
    onDidCloseTextDocument: noEvent,
    textDocuments: [],
    fs: {
      readDirectory: async (folder: Uri) =>
        (looseFiles.get(folder.path) ?? []).map((name) => [name, 1]),
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { loadOrders, indexes, libraries } = requireWithVscode(vscodeStub, () => ({
  loadOrders: require('../../services/archives/loadOrder') as typeof import('../../services/archives/loadOrder'),
  indexes: require('../../services/ini/sageIniIndex') as typeof import('../../services/ini/sageIniIndex'),
  libraries: require('../../features/apt/aptLibrary') as typeof import('../../features/apt/aptLibrary'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const schema = loadSageIniSchema();

const makeSource = (
  id: string,
  kind: InstallKind,
  options: { base?: boolean; game?: GameId } = {},
): ArchiveSource => ({
  id,
  label: id,
  baseUri: makeUri('file', `/games/${id}`),
  kind,
  base: options.base ?? false,
  external: options.base ?? false,
  game: options.game,
});

const makeArchive = (source: ArchiveSource, pathInSource: string, entries: string[]) => {
  const rootPath = `/${source.id}/${pathInSource}`;
  const archive = {
    sourceId: source.id,
    pathInSource,
    rootPath,
    rootKey: rootPath.toLowerCase(),
  } as unknown as Archive;
  const root: VirtualNode = {
    name: pathInSource,
    type: 2,
    entryPath: '',
    archive,
    children: new Map(),
  };

  for (const entryPath of entries) {
    root.children!.set(entryPath.toLowerCase(), {
      name: entryPath,
      type: 1,
      entryPath,
      archive,
    });
  }

  return Object.assign(archive, { root });
};

const makeModel = (
  sources: ArchiveSource[],
  archives: (Archive & { root: VirtualNode })[],
  moddingGame?: GameId,
) => {
  const host = {
    getSources: () => sources,
    getModdingGame: () => moddingGame,
    getArchivesOf: (id: string) => archives.filter((archive) => archive.sourceId === id),
  };
  const loadOrder = new loadOrders.LoadOrder(host);

  return {
    ...host,
    loadOrder,
    whenReady: async () => undefined,
    loadArchiveOf: async () => undefined,
    onDidChangeArchive: noEvent,
    onDidScan: noEvent,
  } as unknown as ArchiveModel;
};

const entryUri = (source: ArchiveSource, pathInSource: string, entryPath: string) =>
  makeUri('bigfs', `/${source.id}/${pathInSource}/${entryPath}`);

const looseUri = (source: ArchiveSource, entryPath: string) =>
  makeUri('file', `${source.baseUri.path}/${entryPath}`);

const bfme2 = makeSource('bfme2', 'bfme2');
const rotwk = makeSource('rotwk', 'rotwk');
const rotwkMod = makeSource('edain', 'mod', { game: 'rotwk' });
const bfme2Mod = makeSource('oldmod', 'mod', { game: 'bfme2' });
const sources = [rotwkMod, bfme2Mod, rotwk, bfme2];

const ids = (stack: readonly ArchiveSource[]) => stack.map((source) => source.id);

suite('Load order per folder', () => {
  test('a BFME II install never sees a ROTWK install, wherever it is listed', () => {
    const stacks = buildStacks(sources);

    assert.deepStrictEqual(ids(stacks.get(bfme2)!), ['bfme2']);
  });

  test('a ROTWK install resolves against itself, then BFME II', () => {
    assert.deepStrictEqual(ids(buildStacks(sources).get(rotwk)!), ['rotwk', 'bfme2']);
  });

  test('a mod resolves against itself and its own game, other folders left out', () => {
    const stacks = buildStacks(sources);

    assert.deepStrictEqual(ids(stacks.get(rotwkMod)!), ['edain', 'rotwk', 'bfme2']);
    assert.deepStrictEqual(ids(stacks.get(bfme2Mod)!), ['oldmod', 'bfme2']);
  });

  test('a mod with no stated game takes ROTWK when a ROTWK install is known, else BFME II', () => {
    const mod = makeSource('mod', 'mod');

    assert.deepStrictEqual(
      ids(buildStacks([mod, rotwk, bfme2]).get(mod)!),
      ['mod', 'rotwk', 'bfme2'],
    );
    assert.deepStrictEqual(ids(buildStacks([mod, bfme2]).get(mod)!), ['mod', 'bfme2']);
  });

  test('of two installs of one game, the base folder of the settings is the one beneath a mod', () => {
    const workspaceCopy = makeSource('copy', 'bfme2');
    const base = makeSource('base', 'bfme2', { base: true });

    assert.deepStrictEqual(
      ids(buildStacks([bfme2Mod, workspaceCopy, base]).get(bfme2Mod)!),
      ['oldmod', 'base'],
    );
    assert.deepStrictEqual(ids(buildStacks([workspaceCopy, base]).get(workspaceCopy)!), ['copy']);
  });

  test('with a game being modded, a file of an install beneath it resolves through the mod', () => {
    const stacks = buildStacks(sources, 'rotwk');

    assert.deepStrictEqual(ids(stacks.get(bfme2)!), ['edain', 'rotwk', 'bfme2']);
    assert.deepStrictEqual(ids(stacks.get(rotwk)!), ['edain', 'rotwk', 'bfme2']);
    assert.deepStrictEqual(ids(stacks.get(bfme2Mod)!), ['oldmod', 'bfme2']);
    assert.deepStrictEqual(ids(buildStacks(sources, 'bfme2').get(rotwk)!), ['rotwk', 'bfme2']);
    assert.deepStrictEqual(ids(buildStacks(sources, 'bfme2').get(bfme2)!), ['oldmod', 'bfme2']);
  });

  test('the game being modded decides what an install file and no file resolve against', () => {
    const { loadOrder } = makeModel(sources, [makeArchive(bfme2, 'W3D.big', [])], 'bfme2');

    assert.deepStrictEqual(ids(loadOrder.getStack(entryUri(bfme2, 'W3D.big', 'art/a.w3d'))), ['oldmod', 'bfme2']);
    assert.deepStrictEqual(ids(loadOrder.getStack()), ['oldmod', 'bfme2']);
  });

  test('loose files beat archives, and `___a.big` beats `b.big`, inside one layer', () => {
    const sorted = [
      { layer: 1 },
      { layer: 0, archive: 'b.big' },
      { layer: 0, archive: '___a.big' },
      { layer: 0 },
      { layer: 0, archive: 'Data/_b.big' },
    ].sort(compareLoadPositions);

    assert.deepStrictEqual(sorted, [
      { layer: 0 },
      { layer: 0, archive: '___a.big' },
      { layer: 0, archive: 'b.big' },
      { layer: 0, archive: 'Data/_b.big' },
      { layer: 1 },
    ]);
  });

  test("a language's patch archives go ahead of it, the newest first", () => {
    const sorted = [
      { layer: 0, archive: 'lang/EnglishAudio.big' },
      { layer: 0, archive: 'lang/English.big' },
      { layer: 0, archive: 'lang/englishpatch102.big' },
      { layer: 0, archive: 'lang/EnglishPatch105.big' },
      { layer: 0, archive: 'lang/German.big' },
    ].sort(compareLoadPositions);

    assert.deepStrictEqual(
      sorted.map(({ archive }) => archive),
      ['lang/EnglishPatch105.big', 'lang/englishpatch102.big', 'lang/English.big', 'lang/EnglishAudio.big', 'lang/German.big'],
    );
  });

  test('a file resolves against the stack of the folder holding it', () => {
    const model = makeModel(sources, [makeArchive(bfme2, 'INI.big', [])]);
    const { loadOrder } = model;

    assert.deepStrictEqual(ids(loadOrder.getStack(entryUri(bfme2, 'INI.big', 'data/ini/a.ini'))), ['bfme2']);
    assert.deepStrictEqual(ids(loadOrder.getStack(looseUri(rotwk, 'data/ini/a.ini'))), ['rotwk', 'bfme2']);
    assert.deepStrictEqual(ids(loadOrder.getStack(makeUri('untitled', 'Untitled-1'))), ['edain', 'rotwk', 'bfme2']);
  });

  test('a file is looked up by its path below the deepest folder or in its archive', () => {
    const inner = { ...makeSource('inner', 'mod'), baseUri: makeUri('file', `${rotwkMod.baseUri.path}/inner`) };
    const { loadOrder } = makeModel([inner, ...sources], [makeArchive(rotwk, 'INI.big', [])]);

    assert.strictEqual(loadOrder.getGamePath(makeUri('file', `${inner.baseUri.path}/Data/INI/A.ini`)), 'data/ini/a.ini');
    assert.strictEqual(loadOrder.getGamePath(looseUri(rotwkMod, 'Data/INI/B.ini')), 'data/ini/b.ini');
    assert.strictEqual(loadOrder.getGamePath(entryUri(rotwk, 'INI.big', 'Data/INI/C.ini')), 'data/ini/c.ini');
    assert.strictEqual(loadOrder.getGamePath(makeUri('untitled', 'Untitled-1')), undefined);
    assert.strictEqual(loadOrder.getGamePath(entryUri(rotwk, 'Missing.big', 'data/ini/c.ini')), undefined);
  });

  test('a BFME II movie imports BFME II movies even when ROTWK holds the same names', async () => {
    const menuExport = (source: ArchiveSource) =>
      makeArchive(source, 'apt/MenuExport.big', ['MenuExport.apt']);
    const model = makeModel([rotwk, bfme2], [menuExport(rotwk), menuExport(bfme2)]);
    const library = new libraries.AptLibrary(model);

    try {
      const fromBfme2 = await library.locate(
        'MenuExport',
        entryUri(bfme2, 'apt/MainMenu.big', 'MainMenu.apt'),
      );
      const fromRotwk = await library.locate(
        'MenuExport',
        entryUri(rotwk, 'apt/MainMenu.big', 'MainMenu.apt'),
      );

      assert.strictEqual(fromBfme2?.uri.path, '/bfme2/apt/MenuExport.big/MenuExport.apt');
      assert.strictEqual(fromRotwk?.uri.path, '/rotwk/apt/MenuExport.big/MenuExport.apt');
    } finally {
      library.dispose();
    }
  });

  test('a movie loose at a folder root beats its archives, and ROTWK falls back to BFME II', async () => {
    looseFiles.set(bfme2.baseUri.path, ['menuexport.apt']);

    try {
      const model = makeModel(
        [rotwk, bfme2],
        [makeArchive(bfme2, 'apt/MenuExport.big', ['MenuExport.apt'])],
      );
      const library = new libraries.AptLibrary(model);
      const found = await library.locate(
        'menuexport',
        entryUri(rotwk, 'apt/MainMenu.big', 'MainMenu.apt'),
      );

      library.dispose();
      assert.strictEqual(found?.uri.path, '/games/bfme2/menuexport.apt');
    } finally {
      looseFiles.clear();
    }
  });
});

suite('INI index by load order', () => {
  const log = { error: () => undefined } as unknown as LogOutputChannel;
  const archives = [
    makeArchive(bfme2, 'INI.big', []),
    makeArchive(rotwk, 'INI.big', []),
    makeArchive(rotwk, '___patch.big', []),
    makeArchive(rotwkMod, 'mod.big', []),
    makeArchive(rotwk, 'lang/English.big', []),
    makeArchive(rotwk, 'lang/German.big', []),
    makeArchive(rotwk, 'lang/englishpatch201.big', []),
  ];

  const makeIndex = (files: [Uri, string, string, string?][]) => {
    const index = new indexes.SageIniIndex(makeModel(sources, archives), async () => schema, log);
    const reader = index as unknown as {
      indexText(uri: Uri, entryPath: string, text: string, schema: unknown, language?: string): void;
    };

    for (const [uri, entryPath, text, language] of files) {
      reader.indexText(uri, entryPath, text, schema, language);
    }
    return index;
  };
  const object = (name: string) => `Object ${name}\nEnd\n`;
  const strings = (label: string, text: string) => `${label}\n"${text}"\nEND\n`;

  test('a definition resolves to the winner of the asking folder, never another folder', () => {
    const modLoose = looseUri(rotwkMod, 'data/ini/object/fighter.ini');
    const rotwkPatch = entryUri(rotwk, '___patch.big', 'data/ini/object/fighter.ini');
    const rotwkIni = entryUri(rotwk, 'INI.big', 'data/ini/object/fighter.ini');
    const bfme2Ini = entryUri(bfme2, 'INI.big', 'data/ini/object/fighter.ini');
    const index = makeIndex([
      [rotwkIni, 'data/ini/object/fighter.ini', object('Fighter')],
      [bfme2Ini, 'data/ini/object/fighter.ini', object('Fighter')],
      [modLoose, 'data/ini/object/fighter.ini', object('Fighter')],
      [rotwkPatch, 'data/ini/object/fighter.ini', object('Fighter')],
      [entryUri(rotwk, 'INI.big', 'data/ini/object/new.ini'), 'data/ini/object/new.ini', object('RotwkOnly')],
    ]);

    try {
      const winner = (from: Uri) => index.findDefinitions('Object', 'Fighter', from)[0]?.uri;

      assert.strictEqual(winner(looseUri(bfme2, 'data/ini/x.ini')), bfme2Ini);
      assert.strictEqual(winner(looseUri(rotwk, 'data/ini/x.ini')), rotwkPatch);
      assert.strictEqual(winner(looseUri(rotwkMod, 'data/ini/x.ini')), modLoose);
      assert.deepStrictEqual(
        index.findDefinitions('Object', 'Fighter', looseUri(rotwk, 'data/ini/x.ini')).map(({ uri }) => uri),
        [rotwkPatch],
      );
      assert.deepStrictEqual(index.findDefinitions('Object', 'RotwkOnly', bfme2Ini), []);
      assert.strictEqual(index.findDefinitions('Object', 'Fighter').length, 4);
      assert.strictEqual(index.findDefinitions('Object', 'Fighter')[0].uri, modLoose);
    } finally {
      index.dispose();
    }
  });

  test('the uses of a name are those of the asking folder, never another game\'s', () => {
    const user = (name: string) => `Object ${name}\n  CommandSet = FighterCommandSet\nEnd\n`;
    const bfme2Ini = entryUri(bfme2, 'INI.big', 'data/ini/object/fighter.ini');
    const rotwkIni = entryUri(rotwk, 'INI.big', 'data/ini/object/new.ini');
    const index = makeIndex([
      [rotwkIni, 'data/ini/object/new.ini', user('RotwkOnly')],
      [bfme2Ini, 'data/ini/object/fighter.ini', user('Fighter')],
    ]);

    try {
      const users = (from?: Uri) => index.findReferences('CommandSet', 'FighterCommandSet', from).map(({ uri }) => uri);

      assert.deepStrictEqual(users(looseUri(bfme2, 'data/ini/x.ini')), [bfme2Ini]);
      assert.deepStrictEqual(users(looseUri(rotwk, 'data/ini/x.ini')), [rotwkIni, bfme2Ini]);
      assert.strictEqual(users().length, 2);
    } finally {
      index.dispose();
    }
  });

  test('a string resolves to the winner of the asking folder', () => {
    const index = makeIndex([
      [entryUri(rotwk, 'INI.big', 'data/lotr.str'), 'data/lotr.str', strings('OBJECT:Fighter', 'Rotwk fighter')],
      [entryUri(bfme2, 'INI.big', 'data/lotr.str'), 'data/lotr.str', strings('OBJECT:Fighter', 'Bfme2 fighter')],
      [looseUri(rotwkMod, 'data/lotr.str'), 'data/lotr.str', strings('OBJECT:Fighter', 'Mod fighter')],
    ]);

    try {
      const text = (from: Uri) => index.findString('OBJECT:Fighter', from)?.text;

      assert.strictEqual(text(looseUri(bfme2, 'data/ini/x.ini')), 'Bfme2 fighter');
      assert.strictEqual(text(looseUri(rotwk, 'data/ini/x.ini')), 'Rotwk fighter');
      assert.strictEqual(text(looseUri(rotwkMod, 'data/ini/x.ini')), 'Mod fighter');
      assert.strictEqual(index.findString('OBJECT:Fighter')?.text, 'Mod fighter');
    } finally {
      index.dispose();
    }
  });

  test('a string table competes only with tables of the chosen language', () => {
    const english = entryUri(rotwk, 'lang/English.big', 'data/lotr.str');
    const german = entryUri(rotwk, 'lang/German.big', 'data/lotr.str');
    const index = makeIndex([
      [english, 'data/lotr.str', strings('OBJECT:Fighter', 'Fighter'), 'english'],
      [german, 'data/lotr.str', strings('OBJECT:Fighter', 'Kaempfer'), 'german'],
      [looseUri(bfme2, 'data/lotr.str'), 'data/lotr.str', strings('OBJECT:Fighter', 'Any language')],
    ]);

    try {
      const from = looseUri(rotwk, 'data/ini/x.ini');

      index.setLanguage('german');
      assert.strictEqual(index.findString('OBJECT:Fighter', from)?.text, 'Kaempfer');
      index.setLanguage('english');
      assert.strictEqual(index.findString('OBJECT:Fighter', from)?.text, 'Fighter');
      index.setLanguage('french');
      assert.strictEqual(index.findString('OBJECT:Fighter', from)?.text, 'Any language');
    } finally {
      index.dispose();
    }
  });

  test('an INI file of a language archive competes only with files of the chosen language', () => {
    const english = entryUri(rotwk, 'lang/English.big', 'data/ini/commandmap.ini');
    const german = entryUri(rotwk, 'lang/German.big', 'data/ini/commandmap.ini');
    const index = makeIndex([
      [english, 'data/ini/commandmap.ini', object('Fighter'), 'english'],
      [german, 'data/ini/commandmap.ini', object('Fighter'), 'german'],
    ]);

    try {
      const from = looseUri(rotwk, 'data/ini/x.ini');
      const places = () => index.findDefinitions('Object', 'Fighter', from).map(({ uri }) => uri);

      index.setLanguage('german');
      assert.ok(places().includes(german));
      index.setLanguage('english');
      assert.ok(places().includes(english));
    } finally {
      index.dispose();
    }
  });

  test("a language's patch archive replaces its string table", () => {
    const english = entryUri(rotwk, 'lang/English.big', 'data/lotr.str');
    const patch = entryUri(rotwk, 'lang/englishpatch201.big', 'data/lotr.str');
    const index = makeIndex([
      [english, 'data/lotr.str', strings('OBJECT:Fighter', 'Old fighter'), 'english'],
      [patch, 'data/lotr.str', strings('OBJECT:Fighter', 'Fighter') + strings('OBJECT:Archer', 'Archer'), 'english'],
    ]);

    try {
      const from = looseUri(rotwk, 'data/ini/x.ini');

      index.setLanguage('english');
      assert.strictEqual(index.findString('OBJECT:Fighter', from)?.text, 'Fighter');
      assert.strictEqual(index.findString('OBJECT:Archer', from)?.text, 'Archer');
      assert.strictEqual(index.findString('OBJECT:Fighter')?.text, 'Fighter');
    } finally {
      index.dispose();
    }
  });

  test('a macro resolves to the winner of the asking folder', () => {
    const index = makeIndex([
      [entryUri(bfme2, 'INI.big', 'data/ini/gamedata.inc'), 'data/ini/gamedata.inc', '#define HEALTH 100\n'],
      [entryUri(rotwk, 'INI.big', 'data/ini/gamedata.inc'), 'data/ini/gamedata.inc', '#define HEALTH 200\n'],
    ]);

    try {
      assert.strictEqual(index.findMacro('HEALTH', looseUri(bfme2, 'a.ini'))?.value, '100');
      assert.strictEqual(index.findMacro('HEALTH', looseUri(rotwk, 'a.ini'))?.value, '200');
    } finally {
      index.dispose();
    }
  });

  const weapon = (name: string) => `Weapon ${name}\nEnd\n`;
  const legend = [
    'LoadSubsystem TheWeaponStore',
    '  InitFile = Data\\INI\\Weapon.ini',
    'End',
    'LoadSubsystem TheThingFactory',
    '  InitPath = Data\\INI\\Object',
    'End',
  ].join('\n');
  const legendFile = (): [Uri, string, string] => [
    entryUri(rotwk, 'INI.big', 'data/ini/default/subsystemlegendexpansion1.ini'),
    'data/ini/default/subsystemlegendexpansion1.ini',
    legend,
  ];

  test('a file a higher layer replaces answers for none of its definitions', () => {
    const modWeapons = looseUri(rotwkMod, 'data/ini/weapon.ini');
    const rotwkWeapons = entryUri(rotwk, 'INI.big', 'data/ini/weapon.ini');
    const index = makeIndex([
      [rotwkWeapons, 'data/ini/weapon.ini', weapon('Sword') + weapon('Bow')],
      [modWeapons, 'data/ini/weapon.ini', weapon('Sword')],
    ]);

    try {
      const from = looseUri(rotwkMod, 'data/ini/object/x.ini');

      assert.deepStrictEqual(index.findDefinitions('Weapon', 'Bow', from), []);
      assert.deepStrictEqual(index.findDefinitions('Weapon', 'Sword', from).map(({ uri }) => uri), [modWeapons]);
      assert.strictEqual(index.findDefinitions('Weapon', 'Bow', rotwkWeapons)[0]?.uri, rotwkWeapons);
      assert.strictEqual(index.findDefinitions('Weapon', 'Sword').length, 2);
    } finally {
      index.dispose();
    }
  });

  test('a known unloaded file is never loaded and its definitions rank last; any other .ini loads', () => {
    const unused = looseUri(rotwkMod, 'data/ini/default/weapon.ini');
    const weapons = looseUri(rotwkMod, 'data/ini/weapon.ini');
    const object = looseUri(rotwkMod, 'data/ini/object/new.ini');
    const extra = looseUri(rotwkMod, 'data/ini/weapon2.ini');
    const index = makeIndex([
      legendFile(),
      [unused, 'data/ini/default/weapon.ini', weapon('Sword') + weapon('Axe')],
      [weapons, 'data/ini/weapon.ini', weapon('Sword')],
      [object, 'data/ini/object/new.ini', 'Object New\nEnd\n'],
      [extra, 'data/ini/weapon2.ini', ''],
    ]);

    try {
      assert.strictEqual(index.isNeverLoaded(unused), true);
      assert.strictEqual(index.isNeverLoaded(weapons), false, 'an InitFile of the legend');
      assert.strictEqual(index.isNeverLoaded(object), false, 'below an InitPath of the legend');
      assert.strictEqual(index.isNeverLoaded(extra), false, 'an .ini the legend misses still loads');
      assert.deepStrictEqual(index.findDefinitions('Weapon', 'Sword', weapons).map(({ uri }) => uri), [weapons, unused]);
      assert.strictEqual(index.findDefinitions('Weapon', 'Axe', weapons)[0]?.uri, unused);
    } finally {
      index.dispose();
    }
  });

  test('only a BFME II or ROTWK stack calls a file unloaded', () => {
    const unusedIn = (source: ArchiveSource) => looseUri(source, 'data/ini/default/weapon.ini');
    const mod = makeSource('mod', 'mod');
    const model = makeModel([mod, ...sources], archives);
    const index = new indexes.SageIniIndex(model, async () => schema, log);
    const reader = index as unknown as {
      indexText(uri: Uri, entryPath: string, text: string, schema: unknown): void;
    };

    for (const source of [mod, rotwkMod, rotwk]) {
      reader.indexText(looseUri(source, 'data/ini/default/subsystemlegendexpansion1.ini'), 'data/ini/default/subsystemlegendexpansion1.ini', legend, schema);
      reader.indexText(unusedIn(source), 'data/ini/default/weapon.ini', weapon('Axe'), schema);
    }

    try {
      assert.strictEqual(index.isNeverLoaded(unusedIn(mod)), true, 'a mod stating no game is taken for its default game');
      configuration.set('bigfs.ini.game', 'bfme1');
      assert.strictEqual(index.isNeverLoaded(unusedIn(mod)), false, 'a mod stating no game, read as BFME');
      assert.strictEqual(index.isNeverLoaded(unusedIn(rotwkMod)), true, 'a mod stating its game');
      assert.strictEqual(index.isNeverLoaded(unusedIn(rotwk)), true, 'an install');
    } finally {
      configuration.clear();
      index.dispose();
    }
  });

  test('a stack with no legend calls nothing unloaded', () => {
    const extra = looseUri(rotwkMod, 'data/ini/weapon2.ini');
    const index = makeIndex([[extra, 'data/ini/weapon2.ini', weapon('Axe')]]);

    try {
      assert.strictEqual(index.isNeverLoaded(extra), false);
    } finally {
      index.dispose();
    }
  });

  test('a legend with no entries is no legend', () => {
    const stray = looseUri(rotwkMod, 'data/ini/stray.inc');
    const index = makeIndex([
      [looseUri(rotwkMod, 'data/ini/default/subsystemlegendexpansion1.ini'), 'data/ini/default/subsystemlegendexpansion1.ini', '; emptied\nLoadSubsystem\n'],
      [stray, 'data/ini/stray.inc', weapon('Axe')],
    ]);

    try {
      assert.strictEqual(index.isNeverLoaded(stray), false);
    } finally {
      index.dispose();
    }
  });

  test('a file a loaded file includes is loaded through it, every level down', () => {
    const weapons = looseUri(rotwkMod, 'data/ini/weapon.ini');
    const included = looseUri(rotwkMod, 'data/ini/includes/bows.inc');
    const nested = looseUri(rotwkMod, 'data/ini/includes/longbows.inc');
    const orphan = looseUri(rotwkMod, 'data/ini/includes/axes.inc');
    const index = makeIndex([
      legendFile(),
      [weapons, 'data/ini/weapon.ini', '#include "Includes\\Bows.inc"\n'],
      [included, 'data/ini/includes/bows.inc', '#include "..\\Includes\\LongBows.inc"\n'],
      [nested, 'data/ini/includes/longbows.inc', weapon('LongBow')],
      [orphan, 'data/ini/includes/axes.inc', weapon('Axe')],
    ]);

    try {
      assert.strictEqual(index.isNeverLoaded(included), false);
      assert.strictEqual(index.isNeverLoaded(nested), false);
      assert.strictEqual(index.isNeverLoaded(orphan), true);
    } finally {
      index.dispose();
    }
  });

  test('an unresolved reference says whether a replaced copy, an unloaded file or nothing defines it', () => {
    const modWeapons = looseUri(rotwkMod, 'data/ini/weapon.ini');
    const index = makeIndex([
      legendFile(),
      [entryUri(rotwk, 'INI.big', 'data/ini/weapon.ini'), 'data/ini/weapon.ini', weapon('Sword') + weapon('Bow')],
      [modWeapons, 'data/ini/weapon.ini', weapon('Sword')],
      [looseUri(rotwkMod, 'data/ini/default/weapon.ini'), 'data/ini/default/weapon.ini', weapon('Axe')],
    ]);

    try {
      const explain = (name: string) =>
        explainUnresolvedReference(index, name, ['Weapon'], looseUri(rotwkMod, 'data/ini/object/x.ini'));

      assert.strictEqual(explain('Bow'), "'Bow' is defined only in a copy of weapon.ini that the one in edain (loose) replaces");
      assert.strictEqual(explain('Axe'), "'Axe' is defined only in weapon.ini, a file the game never loads");
      assert.strictEqual(explain('Mace'), "No Weapon named 'Mace' is defined in the workspace");
    } finally {
      index.dispose();
    }
  });

  test('reading a file again decides again which files load', () => {
    const weapons = looseUri(rotwkMod, 'data/ini/weapon.ini');
    const stray = looseUri(rotwkMod, 'data/ini/stray.inc');
    const index = makeIndex([
      legendFile(),
      [weapons, 'data/ini/weapon.ini', weapon('Sword')],
      [stray, 'data/ini/stray.inc', weapon('Axe')],
    ]);
    const reader = index as unknown as {
      indexText(uri: Uri, entryPath: string, text: string, schema: unknown): void;
    };

    try {
      assert.strictEqual(index.isNeverLoaded(stray), true);
      reader.indexText(weapons, 'data/ini/weapon.ini', `#include "stray.inc"\n${weapon('Sword')}`, schema);
      assert.strictEqual(index.isNeverLoaded(stray), false);
      reader.indexText(weapons, 'data/ini/weapon.ini', weapon('Sword'), schema);
      assert.strictEqual(index.isNeverLoaded(stray), true);
    } finally {
      index.dispose();
    }
  });

  test("dropping a mod's copy of a file lets the copy beneath answer again", () => {
    const modWeapons = looseUri(rotwkMod, 'data/ini/weapon.ini');
    const rotwkWeapons = entryUri(rotwk, 'INI.big', 'data/ini/weapon.ini');
    const index = makeIndex([
      [rotwkWeapons, 'data/ini/weapon.ini', weapon('Sword') + weapon('Bow')],
      [modWeapons, 'data/ini/weapon.ini', weapon('Sword')],
    ]);
    const reader = index as unknown as { purge(rootKey: string): void };

    try {
      const from = looseUri(rotwkMod, 'data/ini/object/x.ini');

      assert.deepStrictEqual(index.findDefinitions('Weapon', 'Bow', from), []);
      reader.purge(modWeapons.path.toLowerCase());
      assert.strictEqual(index.findDefinitions('Weapon', 'Bow', from)[0]?.uri, rotwkWeapons);
      assert.strictEqual(index.findReplacement(rotwkWeapons, from), undefined);
    } finally {
      index.dispose();
    }
  });

  test('a file the game does not load says why on its first line', () => {
    const replaced = entryUri(rotwk, 'INI.big', 'data/ini/weapon.ini');
    const unused = entryUri(rotwk, 'INI.big', 'data/ini/default/weapon.ini');
    const patch = entryUri(rotwk, '___patch.big', 'data/ini/weapon.ini');
    const index = makeIndex([
      legendFile(),
      [replaced, 'data/ini/weapon.ini', weapon('Sword')],
      [patch, 'data/ini/weapon.ini', weapon('Sword')],
      [unused, 'data/ini/default/weapon.ini', weapon('Axe')],
    ]);

    try {
      assert.strictEqual(
        explainFileNotLoaded(index, replaced),
        'The game loads the copy of weapon.ini in rotwk › ___patch.big instead of this one',
      );
      assert.match(explainFileNotLoaded(index, unused) ?? '', /^The game never loads weapon\.ini:/);
      assert.strictEqual(explainFileNotLoaded(index, patch), undefined);
    } finally {
      index.dispose();
    }
  });
});
