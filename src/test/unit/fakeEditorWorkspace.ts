import { collectEntries } from '../../formats/ini/sageIniEntries';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { buildGameTree } from '../../game/install/gameView';
import { loadSageIniSchema } from './loadSageIniSchema';

class FakeUri {
  constructor(
    public scheme: string,
    public path: string,
  ) {}

  get fsPath() {
    return this.path;
  }

  toString() {
    return `${this.scheme}://${this.path}`;
  }
}

class Position {
  constructor(
    public line: number,
    public character: number,
  ) {}
}

class Range {
  public start: Position;
  public end: Position;

  constructor(...args: (number | Position)[]) {
    const [a, b, c, d] = args;

    [this.start, this.end] =
      a instanceof Position
        ? [a, b as Position]
        : [new Position(a, b as number), new Position(c as number, d as number)];
  }
}

class WorkspaceEdit {
  public changes: { uri: FakeUri; range: Range; text: string }[] = [];
  public created: { uri: FakeUri; contents: Uint8Array }[] = [];

  replace(uri: FakeUri, range: Range, text: string) {
    this.changes.push({ uri, range, text });
  }

  public deleted: FakeUri[] = [];

  createFile(uri: FakeUri, options: { contents: Uint8Array }) {
    this.created.push({ uri, contents: options.contents });
  }

  deleteFile(uri: FakeUri) {
    this.deleted.push(uri);
  }
}

export interface FakeModLayers {
  mod: string;
  game: string;
}

export interface FakeDocument {
  uri: FakeUri;
  version: number;
  isClosed: boolean;
  eol: number;
  languageId: string;
  getText(): string;
}

const disposable = { dispose: () => undefined };

const toOffset = (text: string, { line, character }: Position) => {
  let offset = 0;

  for (let at = 0; at < line; at++) {
    const next = text.indexOf('\n', offset);

    if (next < 0) {
      return text.length;
    }
    offset = next + 1;
  }
  return offset + character;
};

export const createFakeEditorWorkspace = (
  files: Record<string, string>,
  schema: SageIniSchema = loadSageIniSchema(),
  layers?: FakeModLayers,
) => {
  const texts = new Map(Object.entries(files));
  const opened = new Map<string, FakeDocument>();
  const changeListeners: ((event: { document: FakeDocument }) => void)[] = [];
  const commands = new Map<string, (...args: unknown[]) => unknown>();
  const posted: { kind: string; [key: string]: unknown }[] = [];
  const errors: string[] = [];
  const readOnly = new Set<string>();
  const questions: string[] = [];
  const createdFiles: string[] = [];
  const state = new Map<string, unknown>();
  let receiveMessage: (message: unknown) => unknown = () => undefined;
  let indexed = new Map(texts);
  let syncCount = 0;
  let indexRevision = 0;
  const indexListeners: (() => void)[] = [];
  const diskListeners: ((uri: FakeUri) => void)[] = [];
  const createListeners: ((uri: FakeUri) => void)[] = [];
  const deleteListeners: ((uri: FakeUri) => void)[] = [];
  const diskReads: string[] = [];
  let disposeListeners: (() => void)[] = [];
  const archiveListeners: (() => void)[] = [];

  const toUri = (path: string) => new FakeUri('file', path);

  const openDocument = (uri: FakeUri): FakeDocument => {
    let document = opened.get(uri.path);

    if (!document) {
      if (!texts.has(uri.path)) {
        throw new Error(`No file ${uri.path}`);
      }
      document = {
        uri,
        version: 1,
        isClosed: false,
        eol: 1,
        languageId: 'sage-ini',
        getText: () => texts.get(uri.path)!,
      };
      opened.set(uri.path, document);
    }
    return document;
  };

  const setText = (path: string, text: string) => {
    texts.set(path, text);

    const document = opened.get(path);

    if (document) {
      document.version += 1;
      changeListeners.forEach((listener) => listener({ document }));
    }
  };

  const closePanel = () => {
    const listeners = disposeListeners;

    disposeListeners = [];
    listeners.forEach((listener) => listener());
  };

  const vscode = {
    Uri: {
      parse: (value: string) => {
        const [, scheme, path] = /^([a-z]+):\/\/(.*)$/.exec(value)!;

        return new FakeUri(scheme, path);
      },
      file: toUri,
      joinPath: (base: FakeUri, ...parts: string[]) => new FakeUri(base.scheme, [base.path, ...parts].join('/')),
    },
    Position,
    Range,
    WorkspaceEdit,
    CodeLens: class {},
    EndOfLine: { LF: 1, CRLF: 2 },
    ViewColumn: { One: 1, Beside: -2, Active: -1 },
    TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
    window: {
      visibleTextEditors: [],
      activeTextEditor: undefined,
      showErrorMessage: (message: string) => {
        errors.push(message);
        return Promise.resolve(undefined);
      },
      showInformationMessage: () => Promise.resolve(undefined),
      showWarningMessage: (message: string, _options: unknown, ...items: string[]) => {
        questions.push(message);
        return Promise.resolve(items[0]);
      },
      showInputBox: () => Promise.resolve(undefined),
      showQuickPick: (items: unknown[]) => Promise.resolve(items[0]),
      showTextDocument: async () => ({ revealRange: () => undefined }),
      createWebviewPanel: () => ({
        title: '',
        webview: {
          html: '',
          cspSource: 'vscode-webview:',
          asWebviewUri: (uri: FakeUri) => uri,
          postMessage: async (message: { kind: string }) => {
            posted.push(message);
            return true;
          },
          onDidReceiveMessage: (listener: (message: unknown) => unknown) => {
            receiveMessage = listener;
            return disposable;
          },
        },
        reveal: () => undefined,
        onDidDispose: (listener: () => void) => {
          disposeListeners.push(listener);
          return disposable;
        },
        dispose: () => closePanel(),
      }),
    },
    workspace: {
      get textDocuments() {
        return [...opened.values()];
      },
      openTextDocument: async (uri: FakeUri) => openDocument(uri),
      asRelativePath: (uri: FakeUri) => uri.path,
      onDidChangeTextDocument: (listener: (event: { document: FakeDocument }) => void) => {
        changeListeners.push(listener);
        return { dispose: () => changeListeners.splice(changeListeners.indexOf(listener), 1) };
      },
      onDidSaveTextDocument: () => disposable,
      onDidCloseTextDocument: () => disposable,
      createFileSystemWatcher: () => ({
        onDidChange: (listener: (uri: FakeUri) => void) => {
          diskListeners.push(listener);
          return { dispose: () => diskListeners.splice(diskListeners.indexOf(listener), 1) };
        },
        onDidCreate: (listener: (uri: FakeUri) => void) => {
          createListeners.push(listener);
          return { dispose: () => createListeners.splice(createListeners.indexOf(listener), 1) };
        },
        onDidDelete: (listener: (uri: FakeUri) => void) => {
          deleteListeners.push(listener);
          return { dispose: () => deleteListeners.splice(deleteListeners.indexOf(listener), 1) };
        },
        dispose: () => undefined,
      }),
      fs: {
        readFile: async (uri: FakeUri) => {
          diskReads.push(uri.path);
          return Buffer.from(texts.get(uri.path) ?? '', 'latin1');
        },
        stat: async (uri: FakeUri) => {
          if (!texts.has(uri.path)) {
            throw new Error(`No file ${uri.path}`);
          }
          return {};
        },
      },
      applyEdit: async (edit: WorkspaceEdit) => {
        for (const { uri, contents } of edit.created) {
          texts.set(uri.path, Buffer.from(contents).toString('latin1'));
          createdFiles.push(uri.path);
        }
        for (const { uri, range, text } of edit.changes) {
          const old = texts.get(uri.path)!;

          setText(uri.path, old.slice(0, toOffset(old, range.start)) + text + old.slice(toOffset(old, range.end)));
        }
        for (const uri of edit.deleted) {
          texts.delete(uri.path);
          opened.delete(uri.path);
        }
        return true;
      },
    },
    languages: { registerCodeLensProvider: () => disposable },
    commands: {
      registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
        commands.set(id, handler);
        return disposable;
      },
      executeCommand: async (..._args: unknown[]): Promise<unknown> => undefined,
    },
  };

  let duringNextParse: (() => void) | undefined;

  const documents = {
    parse: async (document: FakeDocument) => {
      const parsed = parseSageIni(document.getText().split(/\r?\n/), schema, { isFragment: false });
      const during = duringNextParse;

      duringNextParse = undefined;
      during?.();
      return parsed;
    },
    getSchema: async () => schema,
    onDidChangeSchema: () => disposable,
  };

  const listDefinitions = () =>
    [...indexed].flatMap(([path, text]) =>
      collectEntries(text, path, schema).definitions.map((definition) => ({ ...definition, uri: toUri(path) })),
    );

  const isBelow = (path: string, folder: string) => path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);
  const getStack = (path: string | undefined): string[] | undefined =>
    !layers || path === undefined
      ? undefined
      : isBelow(path, layers.mod)
        ? [layers.mod, layers.game]
        : isBelow(path, layers.game)
          ? [layers.game]
          : undefined;
  const orderByStack = <T extends { uri: FakeUri }>(places: T[], from?: FakeUri): T[] => {
    const stack = getStack(from?.path);

    if (!stack) {
      return places;
    }

    const isShadowed = (path: string) =>
      stack.length > 1 && isBelow(path, stack[1]) && texts.has(`${stack[0]}${path.slice(stack[1].length)}`);

    return stack.flatMap((folder) => places.filter(({ uri }) => isBelow(uri.path, folder) && !isShadowed(uri.path)));
  };
  const sources = layers
    ? [
        { id: 'mod', label: 'mod', kind: 'mod', base: false, baseUri: toUri(layers.mod) },
        { id: 'game', label: 'game', kind: 'bfme2', base: true, baseUri: toUri(layers.game) },
      ]
    : [];
  const findSource = (uri: FakeUri) => sources.find((source) => isBelow(uri.path, source.baseUri.path));
  const buildRoot = (base: FakeUri) =>
    buildGameTree(
      (getStack(`${base.path}/`) ?? []).flatMap((folder) =>
        [...texts.keys()]
          .filter((path) => isBelow(path, folder))
          .map((path) => ({ entryPath: path.slice(folder.length + 1), ref: { kind: 'loose' as const, uri: toUri(path) }, origin: folder })),
      ),
    );

  const readAll = () => {
    indexRevision += 1;
    indexed = new Map(texts);
    queueMicrotask(() => [...indexListeners].forEach((listener) => listener()));
  };

  const index = {
    findDefinitions: (namespace: string, name: string, from?: FakeUri) =>
      orderByStack(
        listDefinitions().filter(
          (definition) =>
            definition.namespace.toLowerCase() === namespace.toLowerCase() &&
            definition.name.toLowerCase() === name.toLowerCase(),
        ),
        from,
      ),
    findMacro: (name: string) => {
      const [found] = [...indexed].flatMap(([path, text]) =>
        collectEntries(text, path, schema)
          .macros.filter((macro) => macro.name.toLowerCase() === name.toLowerCase())
          .map((macro) => ({ ...macro, uri: toUri(path) })),
      );

      return found;
    },
    findMacroUses: () => [],
    findString: () => undefined,
    findReferences: () => [],
    getNames: (namespace: string) => [
      ...new Set(
        listDefinitions()
          .filter((definition) => definition.namespace.toLowerCase() === namespace.toLowerCase())
          .map((definition) => definition.name),
      ),
    ].sort(),
    whenReady: () => new Promise<void>(() => undefined),
    readFile: async () => readAll(),
    syncOpenDocuments: async () => {
      syncCount += 1;
      readAll();
    },
    get revision() {
      return indexRevision;
    },
    onDidChange: (listener: () => void) => {
      indexListeners.push(listener);
      return { dispose: () => indexListeners.splice(indexListeners.indexOf(listener), 1) };
    },
  };

  const onArchiveEvent = (listener: () => void) => {
    archiveListeners.push(listener);
    return { dispose: () => archiveListeners.splice(archiveListeners.indexOf(listener), 1) };
  };
  const archives = {
    isReadOnlyUri: (uri: FakeUri) => readOnly.has(uri.path) || (layers !== undefined && isBelow(uri.path, layers.game)),
    resolveUri: () => undefined,
    getSources: () => sources,
    loadOrder: {
      findSource,
      getStack: (uri: FakeUri) => (getStack(uri.path) ?? []).flatMap((folder) => sources.filter((source) => source.baseUri.path === folder)),
    },
    onDidChangeArchive: onArchiveEvent,
    onDidScan: onArchiveEvent,
  };

  const context = {
    extensionUri: new FakeUri('file', '/extension'),
    workspaceState: {
      get: (key: string) => state.get(key),
      update: async (key: string, value: unknown) => {
        state.set(key, value);
      },
      keys: () => [...state.keys()],
    },
  };

  const roots = new Map<string, ReturnType<typeof buildRoot>>();
  const gameView = {
    getRoot: async (base: FakeUri) => {
      const root = roots.get(base.path) ?? buildRoot(base);

      roots.set(base.path, root);
      return root;
    },
    invalidate: () => roots.clear(),
  };

  return {
    vscode,
    documents,
    index,
    archives,
    gameView,
    questions,
    createdFiles,
    context,
    posted,
    errors,
    readOnly,
    toUri,
    setText,
    getText: (path: string) => texts.get(path)!,
    reindex: readAll,
    getSyncCount: () => syncCount,
    diskReads,
    changeOnDisk: (path: string, text: string) => {
      texts.set(path, text);
      diskListeners.forEach((listener) => listener(toUri(path)));
    },
    createOnDisk: (path: string, text: string) => {
      texts.set(path, text);
      createListeners.forEach((listener) => listener(toUri(path)));
    },
    deleteOnDisk: (path: string) => {
      texts.delete(path);
      opened.delete(path);
      deleteListeners.forEach((listener) => listener(toUri(path)));
    },
    closePanel,
    changeInArchive: (path: string, text: string) => {
      texts.set(path, text);
      [...archiveListeners].forEach((listener) => listener());
    },
    setDuringNextParse: (action: () => void) => {
      duringNextParse = action;
    },
    send: (message: unknown) => receiveMessage(message),
    runCommand: (id: string, ...args: unknown[]) => commands.get(id)!(...args),
  };
};

export type FakeEditorWorkspace = ReturnType<typeof createFakeEditorWorkspace>;
