import * as assert from 'assert';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import type { LogOutputChannel, Uri } from 'vscode';
import type { Archive } from '../../services/archives/archive';
import type { ArchiveRegistry } from '../../services/archives/archiveRegistry';
import { requireWithVscode } from './requireWithVscode';

const makeUri = (fsPath: string): Uri =>
  ({
    scheme: 'file',
    path: fsPath.replace(/\\/g, '/'),
    fsPath,
    toString: () => `file://${fsPath}`,
  }) as unknown as Uri;

const noEvent = () => ({ dispose: () => undefined });

suite('Archive scanner', () => {
  let workspaceFolder: string;
  const folderCreated: ((uri: Uri) => unknown)[] = [];
  const searches: unknown[] = [];

  const vscodeStub = {
    FileType: { File: 1, Directory: 2 },
    Uri: {
      file: makeUri,
      joinPath: (base: Uri, ...parts: string[]) => makeUri(path.join(base.fsPath, ...parts)),
    },
    EventEmitter: class {
      event = noEvent;
      fire(): void {}
      dispose(): void {}
    },
    Disposable: { from: () => ({ dispose: () => undefined }) },
    RelativePattern: class {
      constructor(
        public base: Uri,
        public pattern: string,
      ) {}
    },
    window: { showWarningMessage: () => undefined },
    workspace: {
      get workspaceFolders() {
        return [{ name: 'mod', uri: makeUri(workspaceFolder) }];
      },
      createFileSystemWatcher: (glob: string) => ({
        onDidChange: noEvent,
        onDidCreate: (listener: (uri: Uri) => unknown) => {
          if (glob === '**/*') {
            folderCreated.push(listener);
          }
        },
        onDidDelete: noEvent,
        dispose: () => undefined,
      }),
      findFiles: (include: unknown) => {
        searches.push(include);
        return Promise.resolve([]);
      },
      fs: {
        stat: async (uri: Uri) => ({
          type: (await stat(uri.fsPath)).isFile() ? 1 : 2,
        }),
      },
      getConfiguration: () => ({ get: (_: string, defaultValue: unknown) => defaultValue }),
      onDidChangeConfiguration: noEvent,
      onDidChangeWorkspaceFolders: noEvent,
    },
  };

  /* eslint-disable @typescript-eslint/no-require-imports */
  const { createArchiveScanner } = requireWithVscode(vscodeStub, () => ({
    createArchiveScanner: (
      require('../../services/archives/archiveScanner') as typeof import('../../services/archives/archiveScanner')
    ).createArchiveScanner,
  }));
  /* eslint-enable @typescript-eslint/no-require-imports */

  setup(async () => {
    workspaceFolder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-scanner-'));
  });

  teardown(() => rm(workspaceFolder, { recursive: true, force: true }));

  test('takes on the archives below a new folder without searching the workspace from inside it', async () => {
    const registry = {
      archives: new Map<string, Archive>(),
      sources: [],
      arrivingSources: [],
      installFolders: new Map(),
      installPaths: [],
      isDisposed: false,
      fireChanged: () => undefined,
      startBackgroundLoading: () => undefined,
      getArchiveByPath: (archivePath: string) =>
        [...registry.archives.values()].find((archive) => archive.archivePath === archivePath),
    } as unknown as ArchiveRegistry;
    const log = { error: () => undefined, info: () => undefined } as unknown as LogOutputChannel;
    const scanner = createArchiveScanner(registry, log, false);

    await scanner.whenReady();
    searches.length = 0;

    const copied = path.join(workspaceFolder, 'copied');
    const archivePath = path.join(copied, 'nested', 'mod.big');

    await mkdir(path.dirname(archivePath), { recursive: true });
    await writeFile(archivePath, 'BIGF');
    await Promise.all(folderCreated.map((listener) => listener(makeUri(copied))));

    assert.deepStrictEqual(searches, []);
    assert.deepStrictEqual(
      [...registry.archives.values()].map((archive) => archive.archivePath),
      [archivePath],
    );
    scanner.dispose();
  });
});
