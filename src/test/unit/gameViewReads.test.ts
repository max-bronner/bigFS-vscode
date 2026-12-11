import * as assert from 'assert';
import type { Archive } from '../../services/archives/archive';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import type { VirtualNode } from '../../services/archives/virtualNode';
import { requireWithVscode } from './requireWithVscode';

const noEvent = () => ({ dispose: () => undefined });

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  EventEmitter: class {
    event = noEvent;
    fire(): void {}
    dispose(): void {}
  },
  Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath, path: fsPath }) },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { GameViewModel } = requireWithVscode(
  vscodeStub,
  () => require('../../services/archives/gameViewModel') as typeof import('../../services/archives/gameViewModel'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const makeArchive = (sourceId: string, pathInSource: string, delay: number, fails = false) => {
  const archive = { pathInSource } as Archive & { root: VirtualNode };
  const file: VirtualNode = { name: 'weapon.ini', type: 1, entryPath: 'data/ini/weapon.ini', archive };
  const folder = (name: string, entryPath: string, child: VirtualNode): VirtualNode => ({
    name,
    type: 2,
    entryPath,
    archive,
    children: new Map([[child.name, child]]),
  });

  archive.root = folder(pathInSource, '', folder('data', 'data', folder('ini', 'data/ini', file)));

  return { sourceId, archive, delay, fails };
};

const makeSource = (id: string, base: boolean): ArchiveSource =>
  ({ id, label: id, base, baseUri: { scheme: 'bigfs' } }) as unknown as ArchiveSource;

const makeModel = (sources: ArchiveSource[], archives: ReturnType<typeof makeArchive>[]) => {
  const finished: string[] = [];
  const model = {
    whenReady: async () => undefined,
    loadOrder: { getStackKey: () => 'stack', getStack: () => sources },
    getArchivesOf: (sourceId: string) =>
      archives.filter((each) => each.sourceId === sourceId).map((each) => each.archive),
    loadArchiveOf: (root: VirtualNode) => {
      const { archive, delay, fails } = archives.find((each) => each.archive.root === root)!;

      return new Promise<void>((resolve, reject) =>
        setTimeout(() => {
          finished.push(archive.pathInSource);
          if (fails) {
            reject(new Error('Not a BIG archive'));
          } else {
            resolve();
          }
        }, delay),
      );
    },
    onDidChangeArchive: noEvent,
    onDidScan: noEvent,
  };

  return { model: model as unknown as ArchiveModel, finished };
};

suite('Game view reads', () => {
  test('keeps the load order winner when a lower archive finishes reading first', async () => {
    const mod = makeSource('mod', false);
    const game = makeSource('game', true);
    const { model, finished } = makeModel(
      [mod, game],
      [
        makeArchive('mod', 'mod.big', 30),
        makeArchive('game', 'ini.big', 0),
        makeArchive('game', '_patch.big', 20),
        makeArchive('game', 'broken.big', 10, true),
      ],
    );
    const view = new GameViewModel(model);

    const root = await view.getRoot();
    const weapon = root.children?.get('data')?.children?.get('ini')?.children?.get('weapon.ini');

    assert.deepStrictEqual(finished, ['ini.big', 'broken.big', '_patch.big', 'mod.big']);
    assert.strictEqual(weapon?.winner?.origin, 'mod.big');
    assert.deepStrictEqual(
      weapon?.shadowed?.map((each) => each.origin),
      ['_patch.big', 'ini.big'],
    );
    view.dispose();
  });

  test("a retail view leaves out a mod archive inside the game folder (key test)", async () => {
    const game = makeSource('game', true);
    const { model } = makeModel(
      [game],
      [makeArchive('game', 'ini.big', 0), makeArchive('game', '__mymod.big', 0)],
    );
    const view = new GameViewModel(
      Object.assign(model, { isGameArchive: ({ pathInSource }: Archive) => pathInSource === 'ini.big' }),
    );
    const readOrigin = async (isRetailOnly: boolean) =>
      (await view.getStackNames([game], isRetailOnly)).get('weapon.ini')?.winner?.origin;

    assert.deepStrictEqual([await readOrigin(false), await readOrigin(true)], ['__mymod.big', 'ini.big']);
    view.dispose();
  });
});
