import type { CancellationToken, LogOutputChannel, Uri } from 'vscode';
import { buildGameTree, orderInstallFiles } from '../../game/install/gameView';
import type { InstallFiles } from '../../game/install/gameView';
import { listModChanges } from '../../game/install/listModChanges';
import type { InstallKind, GameId } from '../../game/install/installLayers';
import type { Archive } from '../../services/archives/archive';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import type { GameFileRef } from '../../services/archives/gameViewModel';
import type { VirtualNode } from '../../services/archives/virtualNode';
import type { AgentToolContext, NewObjectAnswer, NewObjectCall } from '../../services/agentTools/agentTool';
import { createChangeJournal } from '../../services/agentTools/changeJournal';
import type { FileStateWrite } from '../../platform/writeFileStates';
import type { ObjectToolServices } from '../../services/agentTools/objectToolServices';
import type { MapToolServices } from '../../services/agentTools/createMapToolServices';
import type { AssetToolServices } from '../../services/agentTools/createAssetToolServices';
import { createFakeMapServices } from './agentMapToolFixtures';
import { readFileSync } from 'fs';
import { join } from 'path';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

export const makeUri = (scheme: string, path: string): Uri =>
  ({
    scheme,
    path,
    fsPath: scheme === 'file' ? path : '',
    toString: () => `${scheme}:${path}`,
  }) as unknown as Uri;

const noEvent = () => ({ dispose: () => undefined });

const contents = new Map<string, Uint8Array>();

const vscodeStub = {
  FileType: { File: 1, Directory: 2 },
  ProgressLocation: { Window: 10 },
  Uri: { file: (path: string) => makeUri('file', path) },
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
    getConfiguration: () => ({ get: (_key: string, defaultValue: unknown) => defaultValue }),
    onDidChangeConfiguration: noEvent,
    onDidChangeTextDocument: noEvent,
    onDidCloseTextDocument: noEvent,
    textDocuments: [],
    fs: {
      readFile: async (uri: Uri) => {
        const bytes = contents.get(uri.toString());

        if (!bytes) {
          throw new Error(`${uri.toString()} not found`);
        }
        return bytes;
      },
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { loadOrders, indexes, effective } = requireWithVscode(vscodeStub, () => ({
  loadOrders: require('../../services/archives/loadOrder') as typeof import('../../services/archives/loadOrder'),
  indexes: require('../../services/ini/sageIniIndex') as typeof import('../../services/ini/sageIniIndex'),
  effective: require('../../services/ini/effectiveObject') as typeof import('../../services/ini/effectiveObject'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const makeSource = (id: string, label: string, kind: InstallKind, options: { base?: boolean; game?: GameId } = {}): ArchiveSource => ({
  id,
  label,
  baseUri: makeUri('file', `/games/${id}`),
  kind,
  base: options.base ?? false,
  external: options.base ?? false,
  game: options.game,
});

export const mod = makeSource('mymod', 'MyMod', 'mod', { game: 'rotwk' });
export const rotwk = makeSource('rotwk', 'ROTWK', 'rotwk', { base: true });
export const bfme2 = makeSource('bfme2', 'BFME II', 'bfme2', { base: true });
export const SOURCES = [mod, rotwk, bfme2];

interface FixtureFile {
  source: ArchiveSource;
  archive?: string;
  entryPath: string;
  text?: string;
  bytes?: Uint8Array;
}

const object = (name: string, health: number, lines: string[] = []) =>
  [`Object ${name}`, `  DisplayName = OBJECT:${name}`, ...lines, '  Body = ActiveBody ModuleTag_Body', `    MaxHealth = ${health}`, '  End', 'End', ''].join('\n');

const weaponSet = (weapon: string) => ['  WeaponSet', '    Conditions = None', `    Weapon = PRIMARY ${weapon}`, '  End'];

export const FILES: FixtureFile[] = [
  { source: bfme2, archive: 'INI.big', entryPath: 'data/ini/object/pikeman.ini', text: object('Pikeman', 100) },
  { source: bfme2, archive: 'INI.big', entryPath: 'data/lotr.str', text: 'OBJECT:Pikeman\n"Pikeman of the old game"\nEND\n' },
  {
    source: rotwk,
    archive: 'INI.big',
    entryPath: 'data/ini/object/pikeman.ini',
    text: [
      object('Pikeman', 120, weaponSet('PikeSpear')),
      'CommandButton Command_TrainPikeman',
      '  Command = UNIT_BUILD',
      '  Object = Pikeman',
      '  TextLabel = CONTROLBAR:TrainPikeman',
      'End',
      '',
      'CommandSet BarracksCommandSet',
      '  1 = Command_TrainPikeman',
      'End',
      '',
      object('Barracks', 1000, ['  CommandSet = BarracksCommandSet']),
    ].join('\n'),
  },
  { source: rotwk, archive: 'INI.big', entryPath: 'data/ini/object/warg.ini', text: object('Warg', 80) },
  { source: rotwk, archive: 'INI.big', entryPath: 'data/ini/weapon.ini', text: 'Weapon PikeSpear\n  AttackRange = 20\nEnd\n' },
  {
    source: rotwk,
    archive: 'INI.big',
    entryPath: 'data/lotr.str',
    text: 'OBJECT:Pikeman\n"Pikeman"\nEND\n\nCONTROLBAR:TrainPikeman\n"Train Pikemen"\nEND\n',
  },
  { source: rotwk, archive: 'Textures.big', entryPath: 'art/textures/pikeman.dds', bytes: Uint8Array.from([0x44, 0x44, 0x53, 0x20, 0, 0, 0, 0]) },
  { source: mod, entryPath: 'data/ini/object/pikeman.ini', text: object('Pikeman', 150, weaponSet('PikeSpear')) },
  {
    source: mod,
    entryPath: 'data/ini/object/elite.ini',
    text: [
      'ChildObject ElitePikeman Pikeman',
      '  DisplayName = OBJECT:ElitePikeman',
      '  Bogus = 1',
      ...weaponSet('MissingSpear'),
      'End',
      '',
    ].join('\n'),
  },
  { source: mod, entryPath: 'data/lotr.str', text: 'OBJECT:ElitePikeman\n"Elite Pikeman"\nEND\n' },
];

export const fileUri = ({ source, archive, entryPath }: Pick<FixtureFile, 'source' | 'archive' | 'entryPath'>): Uri =>
  archive
    ? makeUri('bigfs', `/${source.id}/${archive}/${entryPath}`)
    : makeUri('file', `${source.baseUri.path}/${entryPath}`);

const archives = new Map<string, Archive & { root: VirtualNode }>();

for (const file of FILES) {
  if (!file.archive) {
    continue;
  }

  const key = `${file.source.id}/${file.archive}`;
  let archive = archives.get(key);

  if (!archive) {
    const rootPath = `/${file.source.id}/${file.archive}`;
    const made = {
      sourceId: file.source.id,
      pathInSource: file.archive,
      rootPath,
      rootKey: rootPath.toLowerCase(),
    } as unknown as Archive;
    const root: VirtualNode = { name: file.archive, type: 2, entryPath: '', archive: made, children: new Map() };

    archive = Object.assign(made, { root });
    archives.set(key, archive);
  }
  archive.root.children!.set(file.entryPath.toLowerCase(), { name: file.entryPath, type: 1, entryPath: file.entryPath, archive });
}

const host = {
  getSources: () => SOURCES,
  getArchivesOf: (id: string) => [...archives.values()].filter((archive) => archive.sourceId === id),
};

export const loadOrder = new loadOrders.LoadOrder(host);

const kept = { fsPath: '' };

let journal = createChangeJournal();

export const fileStateWrites: { writes: readonly FileStateWrite[]; label: string }[] = [];

const TEXT_FILE = /\.(ini|inc|str|txt|wnd)$/i;

export const resetContents = (): void => {
  kept.fsPath = '';
  journal = createChangeJournal();
  fileStateWrites.length = 0;
  contents.clear();
  for (const file of FILES) {
    contents.set(fileUri(file).toString(), file.bytes ?? Buffer.from(file.text ?? '', 'latin1'));
  }
};
resetContents();

export const written = contents;

const schema = loadSageIniSchema();
const log = { error: () => undefined } as unknown as LogOutputChannel;

export const index = new indexes.SageIniIndex(
  {
    ...host,
    loadOrder,
    whenReady: async () => undefined,
    loadArchiveOf: async () => undefined,
    onDidChangeArchive: noEvent,
    onDidScan: noEvent,
  } as unknown as ArchiveModel,
  async () => schema,
  log,
);

for (const file of [...FILES].reverse()) {
  if (file.text !== undefined) {
    (index as unknown as { indexText(uri: Uri, entryPath: string, text: string, schema: unknown): void }).indexText(
      fileUri(file),
      file.entryPath,
      file.text,
      schema,
    );
  }
}

const buildRoot = (stack: readonly ArchiveSource[]) =>
  buildGameTree(
    orderInstallFiles(
      stack.map((source): InstallFiles<GameFileRef> => {
        const own = FILES.filter((file) => file.source === source);
        const byArchive = new Map<string, InstallFiles<GameFileRef>['archives'][number]>();

        for (const file of own.filter((each) => each.archive)) {
          const archive = archives.get(`${source.id}/${file.archive}`)!;
          const entry = byArchive.get(file.archive!) ?? { pathInInstall: file.archive!, files: [] };

          entry.files.push({
            entryPath: file.entryPath,
            ref: { kind: 'entry', node: archive.root.children!.get(file.entryPath.toLowerCase())! },
            origin: file.archive!,
          });
          byArchive.set(file.archive!, entry);
        }
        return {
          loose: own
            .filter((file) => !file.archive)
            .map((file) => ({ entryPath: file.entryPath, ref: { kind: 'loose', uri: fileUri(file) }, origin: `${source.label} (loose)` })),
          archives: [...byArchive.values()],
        };
      }),
    ),
  );

const refUri = (ref: GameFileRef): Uri =>
  ref.kind === 'entry'
    ? makeUri('bigfs', `/${ref.node.archive.sourceId}/${ref.node.archive.pathInSource}/${ref.node.entryPath}`)
    : ref.uri;

export interface ContextOptions {
  isIndexReady?: () => boolean;
  whenIndexReady?: () => Promise<void>;
  runNewObject?: (call: NewObjectCall) => Promise<NewObjectAnswer | undefined>;
  objects?: ObjectToolServices;
  maps?: MapToolServices;
  assets?: Partial<AssetToolServices>;
  reportProgress?: (message: string) => void;
}

export const createFixtureContext = (options: ContextOptions = {}): AgentToolContext => ({
  getSources: () => SOURCES,
  getStack: (from) => loadOrder.getStack(from),
  index,
  isIndexReady: options.isIndexReady ?? (() => true),
  whenIndexReady: options.whenIndexReady ?? (async () => undefined),
  getSchema: async () => schema,
  getLanguage: () => undefined,
  readText: async (uri) => Buffer.from(await vscodeStub.workspace.fs.readFile(uri)).toString('latin1'),
  composeEffectiveObject: (uri, line) =>
    effective.composeEffectiveObject({ getSchema: async () => schema } as never, index, uri, line),
  describeFile: (uri) => {
    if (uri.scheme === 'bigfs') {
      const [, sourceId, archive, ...rest] = uri.path.split('/');
      const source = SOURCES.find(({ id }) => id === sourceId);

      return { container: `${source?.label} › ${archive}`, gamePath: rest.join('/'), address: uri.toString(), sourceId };
    }

    const source = SOURCES.find(({ baseUri }) => uri.path.startsWith(`${baseUri.path}/`));

    return {
      container: source ? `${source.label} (loose)` : 'outside every folder',
      gamePath: source ? uri.path.slice(source.baseUri.path.length + 1) : undefined,
      address: uri.fsPath,
      sourceId: source?.id,
    };
  },
  parseAddress: (text) => {
    const address = text.replace(/\\/g, '/');

    if (address.startsWith('bigfs:')) {
      return makeUri('bigfs', address.slice('bigfs:'.length));
    }
    return address.startsWith('/') ? makeUri('file', address) : undefined;
  },
  getGameRoot: async (from) => buildRoot(loadOrder.getStack(from)),
  listModChanges: async (from) =>
    listModChanges(buildRoot(loadOrder.getStack(from)), ({ ref }) =>
      ref.kind === 'entry' && !!SOURCES.find(({ id }) => id === ref.node.archive.sourceId)?.base,
    ),
  getRefUri: refUri,
  readGameFile: async (ref) => contents.get(refUri(ref).toString()),
  listArchives: (stack) =>
    stack.flatMap((source) =>
      host.getArchivesOf(source.id).map((archive) => ({
        source,
        path: archive.pathInSource,
        listEntries: async () => [...archive.root.children!.values()].map((node) => node.entryPath),
      })),
    ),
  readGuide: async (topic, reference) => {
    try {
      return readFileSync(join(__dirname, '..', '..', '..', 'assets', 'agentKit', 'skills', topic, ...(reference ? ['references', `${reference}.md`] : ['SKILL.md'])), 'utf8');
    } catch {
      return undefined;
    }
  },
  listWriteTargets: () =>
    SOURCES.filter((source) => source.kind === 'mod').map((source) => ({
      kind: 'folder' as const,
      fsPath: source.baseUri.fsPath,
      label: source.label,
      source,
      isKept: kept.fsPath === source.baseUri.fsPath,
    })),
  keepWriteTarget: async (target) => {
    kept.fsPath = target.fsPath;
  },
  planCopies: async (copies, target) => {
    const files = copies
      .map((copy) => ({ copy, uri: makeUri('file', `${target.fsPath}/${copy.gamePath}`) }))
      .filter(({ copy, uri }) => copy.source.kind !== 'loose' || copy.source.uri.toString() !== uri.toString());

    return { files, existing: files.filter(({ uri }) => contents.has(uri.toString())).map(({ copy }) => copy.gamePath) };
  },
  writeCopies: async (copies, target) => {
    const uris = copies.map((copy) => makeUri('file', `${target.fsPath}/${copy.gamePath}`));

    if (uris.some((uri) => contents.has(uri.toString()))) {
      return undefined;
    }
    copies.forEach((copy, at) => contents.set(uris[at].toString(), contents.get(refUri(copy.source).toString())!));
    return uris;
  },
  runNewObject: options.runNewObject ?? (async () => ({ error: 'no wizard in this test' })),
  objects: options.objects ?? { readObject: async () => undefined, runEdit: async () => ({ error: 'no object graph in this test' }) },
  maps: options.maps ?? createFakeMapServices(contents),
  assets: {
    findTextureModels: async () => [],
    findCatalogue: async () => undefined,
    readFileTime: async () => 0,
    readFileSize: async (uri) => contents.get(uri.toString())?.length,
    packageMod: async () => ({ error: 'no packing in this test' }),
    isPreviewImagesOn: () => false,
    ...options.assets,
  },
  journal,
  snapshotFile: async (uri) => {
    const bytes = contents.get(uri.toString());

    return bytes && (TEXT_FILE.test(uri.path) ? { text: Buffer.from(bytes).toString('latin1') } : { bytes });
  },
  writeFileStates: async (writes, label) => {
    fileStateWrites.push({ writes, label });
    for (const { uri, state } of writes) {
      if (!state) {
        contents.delete(uri.toString());
      } else {
        contents.set(uri.toString(), 'bytes' in state ? state.bytes : Buffer.from(state.text, 'latin1'));
      }
    }
    return true;
  },
  listAssetNames: async () => new Set([...contents.keys()].map((key) => key.slice(key.lastIndexOf('/') + 1).toLowerCase())),
  reportProgress: options.reportProgress,
});

export const makeToken = (cancelled = false): CancellationToken & { cancel(): void } => {
  const listeners: (() => void)[] = [];
  const token = {
    isCancellationRequested: cancelled,
    onCancellationRequested: (listener: () => void) => {
      listeners.push(listener);
      return { dispose: () => undefined };
    },
    cancel: () => {
      token.isCancellationRequested = true;
      listeners.forEach((listener) => listener());
    },
  };

  return token as unknown as CancellationToken & { cancel(): void };
};
