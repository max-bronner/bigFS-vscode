import * as assert from 'assert';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveChange } from '../../services/archives/archiveRegistry';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import { requireWithVscode } from './requireWithVscode';

class FakeEmitter<T> {
  private listeners: ((value: T) => void)[] = [];

  event = (listener: (value: T) => void) => {
    this.listeners.push(listener);
    return {
      dispose: () => {
        this.listeners = this.listeners.filter((each) => each !== listener);
      },
    };
  };

  fire(value: T): void {
    this.listeners.forEach((listener) => listener(value));
  }

  dispose(): void {}
}

const noEvent = () => ({ dispose: () => undefined });

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  EventEmitter: FakeEmitter,
  TreeItem: class {},
  ThemeIcon: class {},
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  workspace: {
    getConfiguration: () => ({ get: (_: string, defaultValue: unknown) => defaultValue }),
    onDidChangeConfiguration: noEvent,
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { BigTreeDataProvider } = requireWithVscode(
  vscodeStub,
  () => require('../../features/explorer/treeDataProvider') as typeof import('../../features/explorer/treeDataProvider'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const makeModel = (archivePaths: string[]) => {
  const changes = new FakeEmitter<ArchiveChange>();
  const archives = new Map(archivePaths.map((archivePath) => [archivePath, { root: { name: archivePath } }]));
  const model = {
    onDidChangeArchive: changes.event,
    getArchiveByPath: (archivePath: string) => archives.get(archivePath),
  } as unknown as ArchiveModel;
  const fire = (type: ArchiveChange['type'], archivePath: string, loaded?: boolean) =>
    changes.fire({ type, archivePath, rootPath: `/s/${archivePath}`, loaded });

  return { model, archives, fire };
};

const gameView = { onDidChange: noEvent } as unknown as GameViewModel;

suite('Archive explorer redraws', () => {
  test('a burst of archive changes redraws the archives it changed in one event', async () => {
    const paths = Array.from({ length: 200 }, (_, at) => `a${at}.big`);
    const { model, archives, fire } = makeModel(paths);
    const provider = new BigTreeDataProvider(model, gameView);
    const redraws: unknown[] = [];

    provider.onDidChangeTreeData((rows) => redraws.push(rows));
    paths.forEach((archivePath) => fire('changed', archivePath, true));
    fire('changed', 'a0.big');

    assert.strictEqual(redraws.length, 0);
    await wait(100);

    assert.strictEqual(redraws.length, 1);
    assert.deepStrictEqual(
      redraws[0],
      paths.map((archivePath) => archives.get(archivePath)!.root),
    );
  });

  test('an archive added or removed in a burst redraws the whole view once', async () => {
    const { model, fire } = makeModel(['a.big', 'b.big']);
    const provider = new BigTreeDataProvider(model, gameView);
    const redraws: unknown[] = [];

    provider.onDidChangeTreeData((rows) => redraws.push(rows));
    fire('changed', 'a.big');
    fire('added', 'c.big');
    fire('removed', 'b.big');
    await wait(100);
    fire('changed', 'b.big');
    await wait(100);

    assert.deepStrictEqual(redraws, [undefined, [{ name: 'b.big' }]]);
  });

  test('a disposed view neither redraws a pending burst nor hears a later one', async () => {
    const { model, fire } = makeModel(['a.big']);
    const provider = new BigTreeDataProvider(model, gameView);
    const redraws: unknown[] = [];

    provider.onDidChangeTreeData((rows) => redraws.push(rows));
    fire('changed', 'a.big');
    provider.dispose();
    await wait(100);
    fire('changed', 'a.big');
    await wait(100);

    assert.deepStrictEqual(redraws, []);
  });
});
