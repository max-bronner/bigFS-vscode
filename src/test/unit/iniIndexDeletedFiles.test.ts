import * as assert from 'assert';
import type { LogOutputChannel, Uri } from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const makeUri = (path: string): Uri =>
  ({ scheme: 'file', path, fsPath: path, toString: () => `file://${path}` }) as unknown as Uri;

type Listener = (uri: Uri) => void;

const folderEvents = { create: [] as Listener[], delete: [] as Listener[] };
const disk = new Map<string, string>();
const textDocuments: { uri: Uri; languageId: string; version: number; isClosed: boolean; getText(): string }[] = [];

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
    event = noEvent;
    fire(): void {}
    dispose(): void {}
  },
  window: { withProgress: (_: unknown, task: () => unknown) => task() },
  workspace: {
    createFileSystemWatcher: (pattern: string) => ({
      onDidChange: noEvent,
      onDidCreate: pattern === '**/*' ? subscribe(folderEvents.create) : noEvent,
      onDidDelete: pattern === '**/*' ? subscribe(folderEvents.delete) : noEvent,
      dispose: () => undefined,
    }),
    getConfiguration: () => ({ get: (_: string, defaultValue: unknown) => defaultValue }),
    onDidChangeConfiguration: noEvent,
    onDidChangeTextDocument: noEvent,
    onDidCloseTextDocument: noEvent,
    textDocuments,
    findFiles: async () => [...disk.keys()].map(makeUri),
    fs: {
      readFile: async (uri: Uri) => {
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

const button = (name: string) => `CommandButton ${name}\n  Command = STOP\nEnd\n`;

suite('INI index after a delete', () => {
  const folder = '/mod/sets';
  const sets = makeUri(`${folder}/sets.ini`);
  const other = makeUri(`${folder}/other.ini`);
  const openDocument = (uri: Uri, text: string) => {
    const document = { uri, languageId: 'sage-ini', version: 1, isClosed: false, getText: () => text };

    textDocuments.push(document);
    return document;
  };
  const deleteFolder = () => {
    disk.clear();
    folderEvents.delete.forEach((listener) => listener(makeUri(folder)));
  };

  teardown(() => {
    disk.clear();
    textDocuments.length = 0;
    folderEvents.create.length = 0;
    folderEvents.delete.length = 0;
  });

  test("an open document of a deleted file does not bring its definitions back", async () => {
    const index = new indexes.SageIniIndex(model, async () => schema, log);

    disk.set(sets.path, button('EditTestA'));
    const document = openDocument(sets, button('EditTestA'));

    try {
      await index.whenReady();
      assert.strictEqual(index.findDefinitions('CommandButton', 'EditTestA').length, 1);

      document.version = 2;
      deleteFolder();
      await index.syncOpenDocuments();

      assert.deepStrictEqual(index.findDefinitions('CommandButton', 'EditTestA'), []);
    } finally {
      index.dispose();
    }
  });

  test('a file created again is read, and its deleted neighbour stays gone', async () => {
    const index = new indexes.SageIniIndex(model, async () => schema, log);

    disk.set(sets.path, button('EditTestA'));
    disk.set(other.path, button('EditTestB'));
    const document = openDocument(sets, button('EditTestA'));
    const neighbour = openDocument(other, button('EditTestB'));

    try {
      await index.whenReady();
      deleteFolder();

      document.version = 2;
      neighbour.version = 2;
      folderEvents.create.forEach((listener) => listener(sets));
      await index.syncOpenDocuments();

      assert.strictEqual(index.findDefinitions('CommandButton', 'EditTestA').length, 1);
      assert.deepStrictEqual(index.findDefinitions('CommandButton', 'EditTestB'), []);
    } finally {
      index.dispose();
    }
  });
});
