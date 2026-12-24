import * as vscode from 'vscode';
import {
  checkScript,
  decompileBlock,
  findBlockPointers,
} from '../../formats/apt/aptScript';
import { findScriptSymbol, listSymbolUses, nameSymbol, readSymbolSource } from '../../formats/apt/listSymbolUses';
import type { SymbolImporter } from '../../webview/apt/protocol';
import type { AptDocument } from './aptDocument';
import { createKeyedDebouncer } from '../../core/debounce';
import { formatCount } from '../../core/messages';
import { registerCommand } from '../../platform/commands';

const CHECK_DELAY_MS = 250;

export const SCRIPT_SCHEME = 'bigfs-apt-script';

const SHOW_USES_COMMAND = 'bigfs.showAptSymbolUses';

const NAMED_USES = 3;

export interface ScriptHost {
  document(movie: string): AptDocument | undefined;
  save(document: AptDocument, block: number, text: string): Promise<number>;
  findImporters(document: AptDocument, name: string): Promise<SymbolImporter[]>;
  show(movie: string, symbol: number): Promise<void>;
}

const encoder = new TextEncoder();

export class AptScripts
  implements vscode.FileSystemProvider, vscode.Disposable
{
  private readonly changes = new vscode.EventEmitter<
    vscode.FileChangeEvent[]
  >();
  public readonly onDidChangeFile = this.changes.event;

  private readonly blocks = new Map<string, number[]>();
  private readonly diagnostics =
    vscode.languages.createDiagnosticCollection('apt-script');
  private readonly subscriptions: vscode.Disposable[];

  public constructor(private readonly host: ScriptHost) {
    const check = (document: vscode.TextDocument) => {
      if (document.uri.scheme === SCRIPT_SCHEME) {
        this.check(document);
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
      vscode.workspace.registerFileSystemProvider(SCRIPT_SCHEME, this, {
        isCaseSensitive: true,
      }),
      vscode.languages.registerCodeLensProvider({ scheme: SCRIPT_SCHEME }, { provideCodeLenses: (text) => this.describeUses(text.uri) }),
      registerCommand(SHOW_USES_COMMAND, (movie: string, symbol: number) => this.host.show(movie, symbol)),
      vscode.workspace.onDidOpenTextDocument(check),
      vscode.workspace.onDidChangeTextDocument(({ document }) =>
        checkSoon.schedule(document),
      ),
      vscode.workspace.onDidCloseTextDocument((document) => {
        checkSoon.cancel(document.uri.toString());
        this.diagnostics.delete(document.uri);
      }),
    ];
  }

  public dispose(): void {
    this.subscriptions.forEach((subscription) => subscription.dispose());
  }

  public static getScriptUri(
    document: AptDocument,
    block: number,
    label: string,
  ): vscode.Uri {
    const tab = label.replace(/[^\w #.@-]+/g, ' ').trim() || vscode.l10n.t('block {0}', block);

    return vscode.Uri.from({
      scheme: SCRIPT_SCHEME,
      path: `/${document.name}/${tab}.aptscript`,
      query: new URLSearchParams({
        movie: document.uri.toString(),
        block: String(block),
      }).toString(),
    });
  }

  public async open(
    document: AptDocument,
    block: number,
    label: string,
  ): Promise<vscode.Uri> {
    const uri = AptScripts.getScriptUri(document, block, label);

    this.blocks.set(uri.toString(), [block]);
    await vscode.window.showTextDocument(
      await vscode.languages.setTextDocumentLanguage(
        await vscode.workspace.openTextDocument(uri),
        'apt-script',
      ),
      { preview: false },
    );
    return uri;
  }

  public notifyChanged(document: AptDocument): void {
    const events = [...this.blocks.keys()]
      .map((key) => vscode.Uri.parse(key))
      .filter((uri) => this.parseTarget(uri).movie === document.uri.toString())
      .map((uri) => ({ type: vscode.FileChangeType.Changed, uri }));

    if (events.length) {
      this.changes.fire(events);
    }
  }

  private parseTarget(uri: vscode.Uri): { movie: string; blocks: number[] } {
    const query = new URLSearchParams(uri.query);

    return {
      movie: query.get('movie') ?? '',
      blocks: this.blocks.get(uri.toString()) ?? [Number(query.get('block'))],
    };
  }

  private resolve(uri: vscode.Uri): { document: AptDocument; block: number } {
    const { movie, blocks } = this.parseTarget(uri);
    const document = this.host.document(movie);
    const block =
      document &&
      [...blocks]
        .reverse()
        .find(
          (each) =>
            findBlockPointers(
              document.image.bytes,
              document.constFile.movieOffset,
              each,
            ).length,
        );

    if (!document || block === undefined || !Number.isInteger(block)) {
      throw vscode.FileSystemError.FileNotFound(
        vscode.l10n.t('{0}: open its movie in the APT editor first', uri.path.slice(1)),
      );
    }
    return { document, block };
  }

  private async describeUses(uri: vscode.Uri): Promise<vscode.CodeLens[]> {
    let resolved;

    try {
      resolved = this.resolve(uri);
    } catch {
      return [];
    }

    const { document, block } = resolved;
    const movie = readSymbolSource(document.image.bytes, document.constFile.movieOffset);
    const symbol = findScriptSymbol(movie, block);

    if (symbol === undefined) {
      return [];
    }

    const places = listSymbolUses(movie, symbol).map((use) => use.name ?? (use.ownerName || document.name));

    for (const { name } of movie.exports.filter((each) => each.character === symbol)) {
      for (const importer of await this.host.findImporters(document, name)) {
        places.push(...importer.uses.map((use) => `${importer.movie}: ${use.name ?? (use.ownerName || importer.movie)}`));
      }
    }
    if (!places.length) {
      return [];
    }

    const listed = places.slice(0, NAMED_USES).join(', ') + (places.length > NAMED_USES ? ', …' : '');

    return [
      new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), {
        title: vscode.l10n.t('{0} is used in {1}: {2}', nameSymbol(movie, symbol), formatCount(places.length, vscode.l10n.t('place'), vscode.l10n.t('places')), listed),
        command: SHOW_USES_COMMAND,
        arguments: [document.uri.toString(), symbol],
      }),
    ];
  }

  private decompileScript(uri: vscode.Uri) {
    return this.decompileResolved(this.resolve(uri));
  }

  private decompileResolved({
    document,
    block,
  }: {
    document: AptDocument;
    block: number;
  }) {
    return decompileBlock(
      document.image.bytes,
      block,
      document.constFile.items,
    );
  }

  private check(text: vscode.TextDocument): void {
    try {
      const { document } = this.resolve(text.uri);
      const problem = checkScript(text.getText(), document.constFile.items);

      if (!problem) {
        this.diagnostics.delete(text.uri);
        return;
      }

      const line = Math.max(0, (problem.line ?? 1) - 1);
      const column = Math.max(0, (problem.column ?? 1) - 1);
      const end = text.lineAt(Math.min(line, text.lineCount - 1)).range.end;

      this.diagnostics.set(text.uri, [
        new vscode.Diagnostic(
          new vscode.Range(
            line,
            column,
            end.line,
            Math.max(end.character, column + 1),
          ),
          problem.message,
          vscode.DiagnosticSeverity.Error,
        ),
      ]);
    } catch {
      this.diagnostics.delete(text.uri);
    }
  }

  public stat(uri: vscode.Uri): vscode.FileStat {
    const resolved = this.resolve(uri);
    const script = this.decompileResolved(resolved);

    return {
      type: vscode.FileType.File,
      ctime: 0,
      mtime: resolved.document.version,
      size: encoder.encode(script.text).length,
      permissions:
        script.mode === 'listing'
          ? vscode.FilePermission.Readonly
          : undefined,
    };
  }

  public readFile(uri: vscode.Uri): Uint8Array {
    return encoder.encode(this.decompileScript(uri).text);
  }

  public async writeFile(uri: vscode.Uri, content: Uint8Array): Promise<void> {
    const { document, block } = this.resolve(uri);

    if (this.decompileResolved({ document, block }).mode === 'listing') {
      throw vscode.FileSystemError.NoPermissions(
        vscode.l10n.t('This block only shows as a listing and cannot be compiled back'),
      );
    }

    const text = new TextDecoder().decode(content);
    const problem = checkScript(text, document.constFile.items);

    if (problem) {
      throw vscode.FileSystemError.Unavailable(
        `${problem.line ? vscode.l10n.t('line {0}: ', problem.line) : ''}${problem.message}`,
      );
    }
    const saved = await this.host.save(document, block, text);

    this.blocks.set(uri.toString(), [...this.parseTarget(uri).blocks, saved]);
    this.changes.fire([{ type: vscode.FileChangeType.Changed, uri }]);
  }

  public watch(): vscode.Disposable {
    return new vscode.Disposable(() => {});
  }

  public readDirectory(): [string, vscode.FileType][] {
    return [];
  }

  public createDirectory(): void {
    throw vscode.FileSystemError.NoPermissions(vscode.l10n.t('Scripts live in their movie'));
  }

  public delete(): void {
    throw vscode.FileSystemError.NoPermissions(
      vscode.l10n.t('Remove a script from the APT editor'),
    );
  }

  public rename(): void {
    throw vscode.FileSystemError.NoPermissions(vscode.l10n.t('Scripts live in their movie'));
  }
}
