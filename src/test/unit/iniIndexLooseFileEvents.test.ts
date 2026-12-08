import * as assert from 'assert';
import type { LogOutputChannel, Uri } from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const makeUri = (path: string): Uri =>
  ({ scheme: 'file', path, fsPath: path, toString: () => `file://${path}` }) as unknown as Uri;

type Listener = (uri: Uri) => void;

const looseEvents = { change: [] as Listener[], create: [] as Listener[] };
const disk = new Map<string, string>();
let pendingReads: Promise<void> | undefined;

const subscribe = (list: Listener[]) => (listener: Listener) => {
  list.push(listener);
  return { dispose: () => undefined };
};
const noEvent = () => ({ dispose: () => undefined });

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  ProgressLocation: { Window: 10 },
  Uri: { file: makeUri },
  EventEmitter: class {
    private readonly listeners: (() => void)[] = [];
    event = (listener: () => void) => {
      this.listeners.push(listener);
      return { dispose: () => undefined };
    };
    fire(): void {
      this.listeners.forEach((listener) => listener());
    }
    dispose(): void {}
  },
  window: { withProgress: (_: unknown, task: () => unknown) => task() },
  workspace: {
    createFileSystemWatcher: (pattern: string) => ({
      onDidChange: pattern === '**/*' ? noEvent : subscribe(looseEvents.change),
      onDidCreate: pattern === '**/*' ? noEvent : subscribe(looseEvents.create),
      onDidDelete: noEvent,
      dispose: () => undefined,
    }),
    getConfiguration: () => ({ get: (_: string, defaultValue: unknown) => defaultValue }),
    onDidChangeConfiguration: noEvent,
    onDidChangeTextDocument: noEvent,
    onDidCloseTextDocument: noEvent,
    textDocuments: [],
    findFiles: async () => [...disk.keys()].map(makeUri),
    fs: {
      readFile: async (uri: Uri) => {
        await pendingReads;
        const text = disk.get(uri.path);

        if (text === undefined) {
          throw new Error(`${uri.path} not found`);
        }
        return Buffer.from(text, 'latin1');
      },
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { indexes } = requireWithVscode(vscodeStub, () => ({
  indexes: require('../../services/ini/sageIniIndex') as typeof import('../../services/ini/sageIniIndex'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const schema = loadSageIniSchema();
const log = { error: () => undefined } as unknown as LogOutputChannel;
const model = {
  getArchiveRoots: () => [],
  onDidChangeArchive: noEvent,
  onDidScan: noEvent,
} as unknown as ArchiveModel;

const record = (label: string, text: string) => `${label}\n"${text}"\nEND\n`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

suite('INI index on a loose file event', () => {
  const units = makeUri('/mod/data/ini/object/units.ini');
  const strings = makeUri('/mod/strings.str');

  setup(() => {
    disk.set(units.path, 'Object EventArcher\n  DisplayName = OBJECT:EventArcher\nEnd\n');
    disk.set(strings.path, record('OBJECT:EventArcher', 'Archer'));
  });

  teardown(() => {
    disk.clear();
    pendingReads = undefined;
    looseEvents.change.length = 0;
    looseEvents.create.length = 0;
  });

  test('a file reported after its neighbours is read again, and answers while it is', async () => {
    const index = new indexes.SageIniIndex(model, async () => schema, log);
    let release = () => {};

    try {
      await index.whenReady();

      pendingReads = new Promise((resolve) => (release = resolve));
      looseEvents.create.forEach((listener) => listener(units));
      looseEvents.create.forEach((listener) => listener(strings));

      assert.strictEqual(index.findString('OBJECT:EventArcher')?.text, 'Archer');

      release();
      await settle();

      assert.strictEqual(index.findString('OBJECT:EventArcher')?.text, 'Archer');
      assert.strictEqual(index.findDefinitions('Object', 'EventArcher').length, 1);
    } finally {
      index.dispose();
    }
  });

  test('a changed file answers with its new content once read', async () => {
    const index = new indexes.SageIniIndex(model, async () => schema, log);

    try {
      await index.whenReady();

      disk.set(strings.path, record('OBJECT:EventArcher', 'Bowman'));
      looseEvents.change.forEach((listener) => listener(strings));
      await settle();

      assert.strictEqual(index.findString('OBJECT:EventArcher')?.text, 'Bowman');
    } finally {
      index.dispose();
    }
  });

  test('tells its listeners once a changed file is read, once for the changes made together', async () => {
    const index = new indexes.SageIniIndex(model, async () => schema, log);
    let told = 0;

    try {
      await index.whenReady();
      await settle();
      index.onDidChange(() => (told += 1));

      const before = index.revision;

      disk.set(units.path, 'Object EventBowman\nEnd\n');
      looseEvents.change.forEach((listener) => listener(units));
      await settle();

      assert.deepStrictEqual([index.revision > before, told, index.findDefinitions('Object', 'EventBowman').length], [true, 1, 1]);
    } finally {
      index.dispose();
    }
  });

  test('a file gone before it is read stops answering', async () => {
    const index = new indexes.SageIniIndex(model, async () => schema, log);

    try {
      await index.whenReady();

      disk.delete(strings.path);
      looseEvents.change.forEach((listener) => listener(strings));
      await settle();

      assert.strictEqual(index.findString('OBJECT:EventArcher'), undefined);
    } finally {
      index.dispose();
    }
  });
});
