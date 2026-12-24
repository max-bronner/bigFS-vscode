import { EventEmitter, Uri, l10n, window, workspace } from 'vscode';
import type { Disposable, TextDocument } from 'vscode';
import { extendSageSchemaFile, readCustomFields } from '../../formats/ini/extendSageSchema';
import type { FieldSource } from '../../formats/ini/extendSageSchema';
import { createSageIniSchema } from '../../formats/ini/sageIniSchema';
import type { SageGame, SageIniSchema } from '../../formats/ini/sageIniSchema';
import { isFragmentPath, parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageDocument } from '../../formats/ini/sageIniParser';
import { onDidChangeSetting, settings } from '../../platform/settings';

const SCHEMA_PATH = ['assets', 'sageIniSchema.json'];

const EXTENSIONS_PATH = ['assets', 'sageIniExtensions.json'];

const PARSE_CACHE_LIMIT = 8;

export class SageIniDocuments implements Disposable {
  private schema?: Promise<SageIniSchema>;
  private parses = new Map<string, { version: number; parsed: SageDocument }>();
  private readonly subscriptions: Disposable[];

  private readonly onDidChangeSchemaEmitter = new EventEmitter<void>();

  public readonly onDidChangeSchema = this.onDidChangeSchemaEmitter.event;

  public constructor(private readonly extensionUri: Uri) {
    this.subscriptions = [
      workspace.onDidCloseTextDocument((document) =>
        this.parses.delete(document.uri.toString()),
      ),
      onDidChangeSetting([settings.iniGame, settings.iniCustomFields, settings.iniExtensions], () => {
        this.schema = undefined;
        this.parses.clear();
        this.onDidChangeSchemaEmitter.fire();
      }),
      this.onDidChangeSchemaEmitter,
    ];
  }

  public dispose(): void {
    this.subscriptions.forEach((subscription) => subscription.dispose());
  }

  public getSchema(): Promise<SageIniSchema> {
    this.schema ??= this.loadSchema();

    return this.schema;
  }

  public async parse(document: TextDocument): Promise<SageDocument> {
    const key = document.uri.toString();
    const cached = this.parses.get(key);

    if (cached?.version === document.version) {
      return cached.parsed;
    }

    const parsed = parseSageIni(
      document.getText().split(/\r?\n/),
      await this.getSchema(),
      { isFragment: isFragmentPath(document.uri.path) },
    );

    if (this.parses.size >= PARSE_CACHE_LIMIT) {
      this.parses.delete(this.parses.keys().next().value as string);
    }

    this.parses.set(key, { version: document.version, parsed });

    return parsed;
  }

  private async loadSchema(): Promise<SageIniSchema> {
    const uri = Uri.joinPath(this.extensionUri, ...SCHEMA_PATH);
    const content = await workspace.fs.readFile(uri);
    const game: SageGame = settings.iniGame.get();
    const parsed: unknown = JSON.parse(new TextDecoder().decode(content));
    const sources = await this.readFieldSources();
    const { file, missingBlocks } = extendSageSchemaFile(parsed as object, sources);

    if (missingBlocks.size) {
      const blocks = [...missingBlocks.keys()].join(', ');

      void window.showWarningMessage(l10n.t('Custom INI fields name blocks the grammar does not know: {0}', blocks));
    }

    return createSageIniSchema(file, game);
  }

  private async readFieldSources(): Promise<FieldSource[]> {
    const sources: FieldSource[] = [];
    const ids = settings.iniExtensions.get();

    if (ids.length) {
      const uri = Uri.joinPath(this.extensionUri, ...EXTENSIONS_PATH);
      const bundled = JSON.parse(new TextDecoder().decode(await workspace.fs.readFile(uri))) as {
        extensions: Record<string, { name: string; fields: unknown }>;
      };

      for (const id of ids) {
        const extension = bundled.extensions[id];

        if (extension) {
          sources.push({ label: extension.name, fields: readCustomFields(extension.fields), isQuiet: true });
        }
      }
    }
    sources.push({ label: 'custom', fields: readCustomFields(settings.iniCustomFields.get()) });

    return sources;
  }
}
