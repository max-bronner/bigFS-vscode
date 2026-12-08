import * as assert from 'assert';
import type { Uri } from 'vscode';
import type { InstallKind } from '../../game/install/installLayers';
import type { Archive } from '../../services/archives/archive';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import type { GameViewNode } from '../../services/archives/gameViewModel';
import type { VirtualNode } from '../../services/archives/virtualNode';
import { listModTargets } from '../../services/archives/modTargets';
import { requireWithVscode } from './requireWithVscode';

const makeUri = (scheme: string, path: string): Uri =>
  ({
    scheme,
    path,
    fsPath: scheme === 'file' ? path : '',
    toString: () => `${scheme}:${path}`,
  }) as unknown as Uri;

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  Uri: {
    from: ({ scheme, path }: { scheme: string; path: string }) => makeUri(scheme, path),
    file: (path: string) => makeUri('file', path),
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { modCopies, loadOrders } = requireWithVscode(vscodeStub, () => ({
  modCopies: require('../../services/archives/modCopies') as typeof import('../../services/archives/modCopies'),
  loadOrders: require('../../services/archives/loadOrder') as typeof import('../../services/archives/loadOrder'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const { dropRepeatedCopies, getLooseGamePath, listLooseCopies, listRowCopies } = modCopies;

const makeSource = (id: string, folder: string, kind: InstallKind, base = false): ArchiveSource => ({
  id,
  label: id,
  baseUri: makeUri('file', folder),
  kind,
  base,
  external: base,
});

const sources = [
  makeSource('edain', '/work/Edain', 'mod'),
  makeSource('bfme2', '/games/BFME2', 'bfme2', true),
  makeSource('nested', '/games/BFME2/Mods/Nested', 'mod'),
];
const loadOrder = new loadOrders.LoadOrder({ getSources: () => sources, getArchivesOf: () => [] });

const makeArchive = (entryPaths: string[]): VirtualNode => {
  const archive = { name: 'mod.big' } as unknown as Archive;
  const root: VirtualNode = { name: 'mod.big', type: 2, entryPath: '', archive, children: new Map() };

  for (const entryPath of entryPaths) {
    const segments = entryPath.split('/');
    let parent = root;

    segments.forEach((name, index) => {
      const key = name.toLowerCase();
      const isFile = index === segments.length - 1;
      const existing = parent.children!.get(key);
      const node: VirtualNode = existing ?? {
        name,
        type: isFile ? 1 : 2,
        entryPath: segments.slice(0, index + 1).join('/'),
        archive,
        parent,
        children: isFile ? undefined : new Map(),
      };

      parent.children!.set(key, node);
      parent = node;
    });
  }

  return root;
};

const findNode = (root: VirtualNode, entryPath: string): VirtualNode =>
  entryPath
    .toLowerCase()
    .split('/')
    .reduce((node, segment) => node.children!.get(segment)!, root);

const toGamePaths = (copies: { gamePath: string }[]): string[] => copies.map((copy) => copy.gamePath);

suite('Copy to Mod', () => {
  test('a loose file in a workspace mod folder keeps its path below that folder, as cased on disk', () => {
    assert.strictEqual(
      getLooseGamePath(loadOrder, makeUri('file', '/work/Edain/Data/INI/Object/Gondor.ini')),
      'Data/INI/Object/Gondor.ini',
    );
  });

  test('a loose file in the base game folder keeps its path below the install', () => {
    assert.strictEqual(
      getLooseGamePath(loadOrder, makeUri('file', '/games/BFME2/data/ini/weapon.ini')),
      'data/ini/weapon.ini',
    );
  });

  test('a loose file of a mod nested in an install takes its path below the mod, the deepest source', () => {
    assert.strictEqual(
      getLooseGamePath(loadOrder, makeUri('file', '/games/BFME2/Mods/Nested/data/ini/unit.ini')),
      'data/ini/unit.ini',
    );
  });

  test('a file outside every source has no game path and is set aside, not copied', () => {
    const outsider = makeUri('file', '/elsewhere/data/ini/object.ini');
    const inside = makeUri('file', '/work/Edain/data/ini/a.ini');
    const { copies, outside } = listLooseCopies(loadOrder, [inside, outsider]);

    assert.strictEqual(getLooseGamePath(loadOrder, outsider), undefined);
    assert.deepStrictEqual(toGamePaths(copies), ['data/ini/a.ini']);
    assert.deepStrictEqual(outside, [outsider]);
  });

  test('the source folder itself has no game path of its own', () => {
    assert.strictEqual(getLooseGamePath(loadOrder, makeUri('file', '/work/Edain')), undefined);
  });

  test('a folder of an archive copies every file below it at its full entry path', () => {
    const root = makeArchive(['data/ini/object/gondor.ini', 'data/ini/object/sub/rohan.ini', 'art/a.tga']);

    assert.deepStrictEqual(toGamePaths(listRowCopies([findNode(root, 'data/ini')])).sort(), [
      'data/ini/object/gondor.ini',
      'data/ini/object/sub/rohan.ini',
    ]);
  });

  test('the archive item copies its whole content at the entry paths', () => {
    const root = makeArchive(['data/ini/a.ini', 'Art/Textures/b.tga']);
    const copies = listRowCopies([root]);

    assert.deepStrictEqual(toGamePaths(copies).sort(), ['Art/Textures/b.tga', 'data/ini/a.ini']);
    assert.ok(copies.every((copy) => copy.source.kind === 'entry'));
  });

  test('several selected rows copy all their files, a file inside a selected folder once', () => {
    const root = makeArchive(['data/ini/a.ini', 'data/ini/b.ini', 'art/c.tga']);
    const copies = dropRepeatedCopies(
      listRowCopies([findNode(root, 'data/ini'), findNode(root, 'data/ini/a.ini'), findNode(root, 'art/c.tga')]),
    );

    assert.deepStrictEqual(toGamePaths(copies).sort(), ['art/c.tga', 'data/ini/a.ini', 'data/ini/b.ini']);
  });

  test('a game view folder copies the copy the game loads of each file, loose or archived', () => {
    const root = makeArchive(['data/ini/a.ini']);
    const looseUri = makeUri('file', '/work/Edain/data/ini/B.ini');
    const folder: GameViewNode = {
      name: 'ini',
      path: 'data/ini',
      children: new Map<string, GameViewNode>([
        ['a.ini', {
          name: 'a.ini',
          path: 'data/ini/a.ini',
          winner: { entryPath: 'data/ini/a.ini', ref: { kind: 'entry', node: findNode(root, 'data/ini/a.ini') }, origin: '' },
        }],
        ['b.ini', {
          name: 'B.ini',
          path: 'data/ini/b.ini',
          winner: { entryPath: 'data/ini/B.ini', ref: { kind: 'loose', uri: looseUri }, origin: '' },
        }],
      ]),
    };
    const copies = listRowCopies([{ kind: 'game', node: folder }]);

    assert.deepStrictEqual(toGamePaths(copies), ['data/ini/a.ini', 'data/ini/B.ini']);
    assert.deepStrictEqual(copies[1].source, { kind: 'loose', uri: looseUri });
  });

  test('a source or a folder on disk of the archive view adds nothing', () => {
    assert.deepStrictEqual(
      listRowCopies([
        { kind: 'source', source: sources[0] },
        { kind: 'folder', sourceId: 'edain', path: 'mods', name: 'mods' },
      ]),
      [],
    );
  });

  test('the targets offer the last one first, each once, and never an archive the game ships', () => {
    const retail = new Set(['/games/bfme2/ini.big', '/games/bfme2/textures.big']);
    const targets = listModTargets({
      last: { kind: 'archive', fsPath: '/work/Edain/edain.big' },
      folders: ['/work/Edain', '/work/Other'],
      archives: ['/work/Edain/edain.big', '/games/BFME2/INI.big', '/games/BFME2/!mymod.big'],
      isReadOnlyArchive: (archivePath) => retail.has(archivePath.toLowerCase()),
    });

    assert.deepStrictEqual(targets, [
      { kind: 'archive', fsPath: '/work/Edain/edain.big' },
      { kind: 'folder', fsPath: '/work/Edain' },
      { kind: 'folder', fsPath: '/work/Other' },
      { kind: 'archive', fsPath: '/games/BFME2/!mymod.big' },
    ]);
  });

  test('a remembered target that is one of the game archives is not offered again', () => {
    const targets = listModTargets({
      last: { kind: 'archive', fsPath: '/games/BFME2/INI.big' },
      folders: [],
      archives: [],
      isReadOnlyArchive: () => true,
    });

    assert.deepStrictEqual(targets, []);
  });
});
