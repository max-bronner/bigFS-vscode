import * as vscode from 'vscode';
import { parseConst } from '../../formats/apt/aptMovie';
import { movieToText } from '../../formats/apt/text/fromMovie';
import { parseMovieText } from '../../formats/apt/text/parser';
import { printMovieText } from '../../formats/apt/text/printer';
import type { MovieText, TextProblem } from '../../formats/apt/text/textModel';
import { createScriptReader } from '../../formats/apt/text/movieText';
import { saveMovieText } from '../../formats/apt/text/save/saveMovieText';
import { planTextSaveFiles } from '../../formats/apt/text/save/saveFiles';
import { TextSaveError } from '../../formats/apt/text/save/textSaveError';
import type { TextSave } from '../../formats/apt/text/save/saveMovieText';
import { toUri } from '../../services/archives/commandTarget';
import type { AptDocument } from './aptDocument';
import { registerCommand } from '../../platform/commands';
import { describeError } from '../../core/errors';
import { createKeyedDebouncer } from '../../core/debounce';

const CHECK_DELAY_MS = 250;

export const TEXT_SCHEME = 'bigfs-apt-text';

export interface TextViewHost {
  document(movie: string): AptDocument | undefined;
  load(movie: vscode.Uri): Promise<AptDocument>;
  commit(
    document: AptDocument,
    save: TextSave,
    files: Map<string, Uint8Array>,
  ): Promise<void>;
  isReadOnly(movie: vscode.Uri): boolean;
}

const encoder = new TextEncoder();

export const getTextUri = (movie: vscode.Uri): vscode.Uri => {
  const name = movie.path
    .slice(movie.path.lastIndexOf('/') + 1)
    .replace(/\.apt$/i, '');

  return vscode.Uri.from({
    scheme: TEXT_SCHEME,
    path: `/${name}.apttext`,
    query: new URLSearchParams({ movie: movie.toString() }).toString(),
  });
};

export const getMovieUri = (uri: vscode.Uri): vscode.Uri =>
  vscode.Uri.parse(new URLSearchParams(uri.query).get('movie') ?? '');

const toDiagnostic = (
  document: vscode.TextDocument | undefined,
  problem: TextProblem,
): vscode.Diagnostic => {
  const line = Math.min(
    problem.line,
    Math.max(0, (document?.lineCount ?? 1) - 1),
  );
  const end =
    problem.endColumn > problem.column
      ? problem.endColumn
      : (document?.lineAt(line).text.length ?? problem.column + 1);

  return new vscode.Diagnostic(
    new vscode.Range(
      line,
      problem.column,
      line,
      Math.max(end, problem.column + 1),
    ),
    problem.message,
    vscode.DiagnosticSeverity.Error,
  );
};

interface Rendered {
  stamp: string;
  mtime: number;
  text: string;
  model: MovieText;
}

export class AptTextView
  implements vscode.FileSystemProvider, vscode.Disposable
{
  private readonly changes = new vscode.EventEmitter<
    vscode.FileChangeEvent[]
  >();
  public readonly onDidChangeFile = this.changes.event;

  private readonly diagnostics =
    vscode.languages.createDiagnosticCollection('apt-text');
  private readonly rendered = new Map<string, Rendered>();
  private lastMtime = 0;
  private readonly views = new Set<string>();
  private readonly loaded = new Map<
    string,
    { mtime: number; document: AptDocument }
  >();
  private readonly subscriptions: vscode.Disposable[];

  public constructor(private readonly host: TextViewHost) {
    const check = (document: vscode.TextDocument) => {
      if (document.uri.scheme === TEXT_SCHEME) {
        this.diagnostics.set(
          document.uri,
          parseMovieText(document.getText()).problems.map((problem) =>
            toDiagnostic(document, problem),
          ),
        );
      }
    };

    const checkSoon = createKeyedDebouncer(
      check,
      CHECK_DELAY_MS,
      (document: vscode.TextDocument) => document.uri.toString(),
    );

    this.subscriptions = [
      this.changes,
      this.diagnostics,
      { dispose: checkSoon.dispose },
      vscode.workspace.registerFileSystemProvider(TEXT_SCHEME, this, {
        isCaseSensitive: true,
      }),
      vscode.workspace.onDidOpenTextDocument(check),
      vscode.workspace.onDidChangeTextDocument(({ document }) =>
        checkSoon.schedule(document),
      ),
      vscode.workspace.onDidCloseTextDocument((document) => {
        checkSoon.cancel(document.uri.toString());
        this.diagnostics.delete(document.uri);
      }),
      registerCommand('bigfs.openAptText', (target?: unknown) =>
        this.open(target),
      ),
      registerCommand(
        'bigfs.reopenAptVisual',
        (target?: unknown) => this.reopenVisual(target),
      ),
    ];
  }

  public dispose(): void {
    this.subscriptions.forEach((subscription) => subscription.dispose());
  }

  public async open(target?: unknown): Promise<vscode.Uri | undefined> {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const movie =
      toUri(target) ??
      (input instanceof vscode.TabInputCustom ? input.uri : undefined) ??
      vscode.window.activeTextEditor?.document.uri;

    if (!movie || !/\.apt$/i.test(movie.path)) {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('Open an .apt movie to see it as text'),
      );
      return undefined;
    }

    const uri = getTextUri(movie);
    const visual = vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter(
        (tab) =>
          tab.input instanceof vscode.TabInputCustom &&
          tab.input.viewType === 'bigfs.aptEditor' &&
          tab.input.uri.toString() === movie.toString() &&
          tab.isActive &&
          !tab.isDirty,
      );

    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(uri),
      { preview: false },
    );
    await vscode.window.tabGroups.close(visual);
    return uri;
  }

  private async reopenVisual(target?: unknown): Promise<void> {
    const uri = toUri(target) ?? vscode.window.activeTextEditor?.document.uri;

    if (!uri || uri.scheme !== TEXT_SCHEME) {
      return;
    }

    const tabs = vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter(
        (tab) =>
          tab.input instanceof vscode.TabInputText &&
          tab.input.uri.toString() === uri.toString() &&
          !tab.isDirty,
      );

    await vscode.commands.executeCommand(
      'vscode.openWith',
      getMovieUri(uri),
      'bigfs.aptEditor',
    );
    await vscode.window.tabGroups.close(tabs);
  }

  public changed(movie: vscode.Uri): void {
    const key = movie.toString();
    const events = [...this.views]
      .map((view) => vscode.Uri.parse(view))
      .filter((view) => getMovieUri(view).toString() === key)
      .map((uri) => ({ type: vscode.FileChangeType.Changed, uri }));

    this.loaded.delete(key);
    if (events.length) {
      this.changes.fire(events);
    }
  }

  private async resolveMovie(
    uri: vscode.Uri,
  ): Promise<{ document: AptDocument; stamp: string }> {
    const movie = getMovieUri(uri);
    const key = movie.toString();
    const open = this.host.document(key);

    if (open) {
      return { document: open, stamp: vscode.l10n.t('open {0}', open.version) };
    }

    let mtime: number;

    try {
      mtime = (await vscode.workspace.fs.stat(movie)).mtime;
    } catch {
      throw vscode.FileSystemError.FileNotFound(uri);
    }

    let entry = this.loaded.get(key);

    if (!entry || entry.mtime !== mtime) {
      try {
        entry = { mtime, document: await this.host.load(movie) };
      } catch (error) {
        throw vscode.FileSystemError.Unavailable(
          describeError(error),
        );
      }
      this.loaded.set(key, entry);
    }
    return { document: entry.document, stamp: vscode.l10n.t('disk {0}', mtime) };
  }

  private async render(
    uri: vscode.Uri,
  ): Promise<Rendered & { document: AptDocument }> {
    const { document, stamp } = await this.resolveMovie(uri);
    const key = uri.toString();
    const cached = this.rendered.get(key);

    this.views.add(key);
    if (cached?.stamp === stamp) {
      return { ...cached, document };
    }

    const { apt, constBytes } = document.snapshot();
    let model: MovieText;

    try {
      model = movieToText(
        apt,
        constBytes,
        createScriptReader(apt, parseConst(constBytes).items),
      );
    } catch (error) {
      throw vscode.FileSystemError.Unavailable(
        vscode.l10n.t('{0}.apt cannot be read as text: {1}', document.name, describeError(error)),
      );
    }
    this.lastMtime = Math.max(Date.now(), this.lastMtime + 1);

    const rendered = {
      stamp,
      mtime: this.lastMtime,
      model,
      text: printMovieText(model, document.name),
    };

    this.rendered.set(key, rendered);
    return { ...rendered, document };
  }

  public async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const { text, mtime } = await this.render(uri);

    return {
      type: vscode.FileType.File,
      ctime: 0,
      mtime,
      size: encoder.encode(text).length,
      permissions: this.host.isReadOnly(getMovieUri(uri))
        ? vscode.FilePermission.Readonly
        : undefined,
    };
  }

  public async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    return encoder.encode((await this.render(uri)).text);
  }

  public async writeFile(uri: vscode.Uri, content: Uint8Array): Promise<void> {
    const movie = getMovieUri(uri);

    if (this.host.isReadOnly(movie)) {
      throw vscode.FileSystemError.NoPermissions(
        vscode.l10n.t('This movie is in one of the game\'s own archives, which bigFS keeps read-only'),
      );
    }

    const text = new TextDecoder().decode(content);
    const parsed = parseMovieText(text);
    const textDocument = vscode.workspace.textDocuments.find(
      (each) => each.uri.toString() === uri.toString(),
    );
    const refuse = (problems: TextProblem[]) => {
      this.diagnostics.set(
        uri,
        problems.map((problem) => toDiagnostic(textDocument, problem)),
      );

      const [first] = problems;

      return vscode.FileSystemError.Unavailable(
        vscode.l10n.t('The movie was not changed. Line {0}: {1}', first.line + 1, first.message),
      );
    };

    if (parsed.problems.length) {
      throw refuse(parsed.problems);
    }

    const { document, model } = await this.render(uri);
    const { apt, constBytes } = document.snapshot();
    let saved: TextSave;
    let files: Map<string, Uint8Array>;

    try {
      saved = saveMovieText(apt, constBytes, model, parsed.movie);
      files = await planTextSaveFiles(
        document.name,
        apt,
        saved,
        parsed.movie,
        (path) => document.readBeside(path),
      );
    } catch (error) {
      if (error instanceof TextSaveError) {
        throw refuse([
          { line: error.line, column: 0, endColumn: 0, message: error.message },
        ]);
      }
      throw vscode.FileSystemError.Unavailable(
        vscode.l10n.t('The movie was not changed: {0}', describeError(error)),
      );
    }

    this.diagnostics.delete(uri);

    if (
      !saved.edits.length &&
      !saved.scripts.length &&
      !saved.constChanges.length &&
      !saved.constAdded.length
    ) {
      return;
    }

    const open = this.host.document(movie.toString());

    if (open) {
      await this.host.commit(open, saved, files);
    } else {
      document.restore({
        apt: saved.apt,
        constBytes: saved.constBytes,
        files: new Map([...document.files, ...files]),
      });
      await document.save();
    }
    this.changed(movie);
  }

  public watch(): vscode.Disposable {
    return new vscode.Disposable(() => {});
  }

  public readDirectory(): [string, vscode.FileType][] {
    return [];
  }

  public createDirectory(): void {
    throw vscode.FileSystemError.NoPermissions(
      vscode.l10n.t('A movie text lives beside its movie'),
    );
  }

  public delete(): void {
    throw vscode.FileSystemError.NoPermissions(
      vscode.l10n.t('Delete the movie from the explorer'),
    );
  }

  public rename(): void {
    throw vscode.FileSystemError.NoPermissions(
      vscode.l10n.t('Rename the movie from the explorer'),
    );
  }
}
