import { EventEmitter, FileType, ProgressLocation, Uri, window, workspace, l10n } from "vscode";
import type { LoadOrder } from "../archives/loadOrder";
import type { ArchiveSource } from "../archives/archiveSource";
import { settings } from "../../platform/settings";
import type { Disposable, LogOutputChannel, TextDocument } from "vscode";
import type { ArchiveModel } from "../archives/archiveModel";
import type { VirtualNode } from "../archives/virtualNode";
import { findChild, getFileNodes } from "../archives/virtualTree";
import { getNodeUri } from "../archives/nodeAddress";
import type { SageIniSchema } from "../../formats/ini/sageIniSchema";
import { getArchiveLanguage } from "../../game/text/gameLanguage";
import {
  collectEntries,
  reachedThroughMacros,
} from "../../formats/ini/sageIniEntries";
import { toCanonicalNamespace } from "../../formats/ini/sageReferenceFields";
import { SAGE_INI_LANGUAGE } from "../../constants";
import { findString, parseStringTable } from "../../formats/str/sageStringTable";
import { createSageIniTables } from "./sageIniTables";
import type {
  SageDefinition,
  SageMacro,
  SageReference,
  SageStringPlace,
} from "./sageIniTables";
import { decodeIniText } from "../../core/windows1252";
import { getFileName, resolveRelativePath } from "../../core/paths";
import { compareLoadPositions } from "../../game/install/gameView";
import type { LoadPosition } from "../../game/install/gameView";
import { findUnloadedFiles } from "../../game/install/findUnloadedFiles";
import {
  LEGEND_PATHS,
  normalizeGamePath,
  readSubsystemLegend,
} from "../../game/install/subsystemLegend";
import type { LegendEntry } from "../../game/install/subsystemLegend";

const isMapStringTable = (uri: Uri): boolean =>
  uri.path.toLowerCase().endsWith("/map.str");

interface IndexedFile {
  uri: Uri;
  includes: readonly string[];
  legend?: LegendEntry[];
  language?: string;
}

interface LoadState {
  shadowed: ReadonlyMap<string, Uri>;
  unloaded: ReadonlySet<string>;
}

const isLoadingKnown = ([own]: readonly ArchiveSource[]): boolean =>
  !!own && (own.kind !== "mod" || !!own.game || settings.iniGame.get() !== "bfme1");

const LEGEND_NAMES = LEGEND_PATHS.map(getFileName);

export const OPEN_DOCUMENT_DELAY_MS = 300;

const READ_BATCH_BYTES = 4 * 1024 * 1024;

const ENTRY_PATTERN = /\.(ini|inc|bhav|str)$/i;

const LOOSE_PATTERN = "**/*.{ini,inc,bhav,str,INI,INC,BHAV,STR}";

const internFields = (records: readonly object[], pool: Map<string, string>): void => {
  for (const record of records as Record<string, unknown>[]) {
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === "string") {
        record[key] = intern(value, pool);
      }
    }
  }
};

const intern = (text: string, pool: Map<string, string>): string => {
  let held = pool.get(text);

  if (held === undefined) {
    held = ` ${text}`.slice(1);
    pool.set(held, held);
  }
  return held;
};

const isSageEntry = (node: VirtualNode): boolean =>
  node.type === FileType.File && ENTRY_PATTERN.test(node.entryPath);

export class SageIniIndex implements Disposable {
  private readonly tables = createSageIniTables();

  private readonly files = new Map<string, IndexedFile>();
  private filesVersion = 0;
  private isChangeQueued = false;
  private readonly changed = new EventEmitter<void>();
  public readonly onDidChange = this.changed.event;
  private readonly loadStates = new Map<
    string,
    LoadState & { stack: unknown; version: number; game: string }
  >();

  private openVersions = new Map<string, number>();

  private readonly pendingOpen = new Map<string, NodeJS.Timeout>();

  private readonly activeStrings = new Map<string, Map<string, SageStringPlace>>();
  private language?: string;

  private indexed = new Set<string>();

  private indexing?: { rootKey: string; generation: number };

  private readonly deletedPaths = new Set<string>();

  private building?: Promise<void>;

  private buildStrings?: Map<string, string>;

  private refreshing: Promise<void> = Promise.resolve();

  private needsBuild = true;
  private readonly subscriptions: Disposable[];

  public constructor(
    private readonly archiveModel: ArchiveModel,
    private readonly getSchema: () => Promise<SageIniSchema>,
    private readonly log: LogOutputChannel,
  ) {
    const watcher = workspace.createFileSystemWatcher(LOOSE_PATTERN);
    const folders = workspace.createFileSystemWatcher("**/*", false, true, false);
    const reindexLooseFile = (uri: Uri) => {
      void this.indexLooseFile(uri, undefined, true).catch((error: unknown) => {
        this.forget(uri.path.toLowerCase());
        this.log.error(`Failed to index ${uri.fsPath}`, error);
      });
    };

    this.subscriptions = [
      archiveModel.onDidChangeArchive(
        ({ rootPath, archivePath, loaded, entries }) => {
          if (loaded) {
            return;
          }

          const rootKey = rootPath.toLowerCase();

          if (entries && !this.building && this.indexed.has(rootKey)) {
            this.refreshEntries(archivePath, rootKey, entries);
            return;
          }

          this.forget(rootKey);
          this.needsBuild = true;
        },
      ),
      archiveModel.onDidScan(() => {
        this.needsBuild = true;
        this.activeStrings.clear();
      }),
      watcher,
      folders,
      folders.onDidCreate((uri) => {
        this.markPresent(uri);
        this.needsBuild = true;
      }),
      folders.onDidDelete((uri) => {
        const removed = uri.path.toLowerCase();

        this.markDeleted(removed);

        for (const key of [...this.indexed]) {
          if (key === removed || key.startsWith(`${removed}/`)) {
            this.forget(key);
          }
        }
      }),
      watcher.onDidChange(reindexLooseFile),
      watcher.onDidCreate(reindexLooseFile),
      watcher.onDidDelete((uri) => this.forget(uri.path.toLowerCase())),
      workspace.onDidChangeTextDocument(({ document }) =>
        this.readSoon(document),
      ),
      workspace.onDidCloseTextDocument((document) =>
        this.restoreFromDisk(document),
      ),
    ];
  }

  public get revision(): number {
    return this.filesVersion;
  }

  public dispose(): void {
    this.pendingOpen.forEach((timeout) => clearTimeout(timeout));
    this.subscriptions.forEach((subscription) => subscription.dispose());
    this.changed.dispose();
  }

  private countFileChange(): void {
    this.filesVersion += 1;
    if (!this.isChangeQueued) {
      this.isChangeQueued = true;
      queueMicrotask(() => {
        this.isChangeQueued = false;
        this.changed.fire();
      });
    }
  }

  public reset(): void {
    this.tables.clear();
    this.files.clear();
    this.countFileChange();
    this.openVersions.clear();
    this.activeStrings.clear();
    this.indexed.clear();
    this.markChanged();
    this.needsBuild = true;
  }

  private get loadOrder(): LoadOrder | undefined {
    return (this.archiveModel as Partial<ArchiveModel> | undefined)?.loadOrder;
  }

  private order<T extends { uri: Uri }>(places: readonly T[], from?: Uri): readonly T[] {
    const ordered = this.loadOrder?.orderPlaces(places, from) ?? places;

    if (!ordered.length || !this.loadOrder) {
      return ordered;
    }

    const { shadowed, unloaded } = this.getLoadState(from);
    const keyOf = (place: T) => place.uri.path.toLowerCase();
    const kept = from ? ordered.filter((place) => !shadowed.has(keyOf(place))) : ordered;

    return unloaded.size
      ? [
          ...kept.filter((place) => !unloaded.has(keyOf(place))),
          ...kept.filter((place) => unloaded.has(keyOf(place))),
        ]
      : kept;
  }

  public isNeverLoaded(uri: Uri, from: Uri = uri): boolean {
    return !!this.loadOrder && this.getLoadState(from).unloaded.has(uri.path.toLowerCase());
  }

  public findReplacement(uri: Uri, from: Uri = uri): Uri | undefined {
    return this.loadOrder && this.getLoadState(from).shadowed.get(uri.path.toLowerCase());
  }

  public describeOrigin(uri: Uri): string {
    return this.loadOrder?.describeOrigin(uri) ?? uri.path;
  }

  private getLoadState(from?: Uri): LoadState {
    const loadOrder = this.loadOrder!;
    const stack = loadOrder.getStack(from);
    const stackKey = loadOrder.getStackKey(from);
    const held = this.loadStates.get(stackKey);

    if (held?.stack === stack && held.version === this.filesVersion && held.game === settings.iniGame.get()) {
      return held;
    }

    const winners = new Map<string, { key: string; file: IndexedFile; position: LoadPosition }>();
    const replaced = new Map<string, string>();

    for (const [key, file] of this.files) {
      if (file.language && file.language !== this.language) {
        continue;
      }

      const position = loadOrder.findPosition(file.uri, stack);
      const gamePath = position && loadOrder.getGamePath(file.uri);

      if (!position || !gamePath) {
        continue;
      }

      const winner = winners.get(gamePath);

      if (!winner) {
        winners.set(gamePath, { key, file, position });
      } else if (compareLoadPositions(position, winner.position) < 0) {
        replaced.set(winner.key, gamePath);
        winners.set(gamePath, { key, file, position });
      } else {
        replaced.set(key, gamePath);
      }
    }

    const shadowed = new Map(
      [...replaced].map(([key, gamePath]) => [key, winners.get(gamePath)!.file.uri]),
    );

    const legend = LEGEND_PATHS.map((gamePath) => winners.get(gamePath)?.file.legend).find((entries) => entries?.length);
    const unloaded = new Set<string>();

    if (legend && isLoadingKnown(stack)) {
      const includes = new Map(
        [...winners].map(([gamePath, { file }]) => [
          gamePath,
          file.includes.map((include) => normalizeGamePath(resolveRelativePath(gamePath, include))),
        ]),
      );

      for (const gamePath of findUnloadedFiles(includes, legend)) {
        unloaded.add(winners.get(gamePath)!.key);
      }
    }

    const state = { shadowed, unloaded, stack, version: this.filesVersion, game: settings.iniGame.get() };

    this.loadStates.set(stackKey, state);
    return state;
  }

  public findMacro(name: string, from?: Uri): SageMacro | undefined {
    const key = name.toLowerCase();

    if (!this.loadOrder) {
      return this.tables.macros.get(key);
    }
    return this.order(this.tables.macroDefinitions.get(key) ?? [], from)[0];
  }

  public findString(value: string, from?: Uri): SageStringPlace | undefined {
    return findString(this.getActiveStringTable(from), value) as SageStringPlace | undefined;
  }

  public listStrings(from?: Uri): SageStringPlace[] {
    return [...this.getActiveStringTable(from).values()];
  }

  public listStringPlaces(from?: Uri): SageStringPlace[] {
    return [...this.tables.strings.values()].flatMap((places) =>
      (this.loadOrder?.orderPlaces(places, from) ?? places).filter(
        (place) => !place.language || place.language === this.language,
      ),
    );
  }

  public get stringCount(): number {
    return this.getActiveStringTable().size;
  }

  public setLanguage(language: string | undefined): void {
    if (language !== this.language) {
      this.language = language;
      this.activeStrings.clear();
      this.loadStates.clear();
    }
  }

  private getActiveStringTable(from?: Uri): Map<string, SageStringPlace> {
    const key = from ? `/${this.loadOrder?.getStackKey(from) ?? ""}` : "";
    let table = this.activeStrings.get(key);

    if (!table) {
      table = new Map<string, SageStringPlace>();

      for (const [label, places] of this.tables.strings) {
        const usable = this.order(places, from).filter(
          (place) => !place.language || place.language === this.language,
        );
        const chosen =
          usable.find((place) => !isMapStringTable(place.uri)) ?? usable[0];

        if (chosen) {
          table.set(label, chosen);
        }
      }
      this.activeStrings.set(key, table);
    }
    return table;
  }

  public findMacroUses(name: string, from?: Uri): readonly SageReference[] {
    const found = this.tables.constantUses.get(name.toLowerCase()) ?? [];

    return from ? this.order(found, from) : found;
  }

  public getMacros(from?: Uri): SageMacro[] {
    const macros = this.loadOrder
      ? [...this.tables.macros.keys()].flatMap((key) => {
          const found = this.findMacro(key, from);

          return found ? [found] : [];
        })
      : [...this.tables.macros.values()];

    return macros.sort((a, b) => a.name.localeCompare(b.name));
  }

  public findDefinitions(
    namespace: string,
    name: string,
    from?: Uri,
  ): readonly SageDefinition[] {
    return this.order(
      this.tables.definitions
        .get(toCanonicalNamespace(namespace).toLowerCase())
        ?.get(name.toLowerCase()) ?? [],
      from,
    );
  }

  public findDefinitionsInAnyNamespace(
    name: string,
    from?: Uri,
  ): SageDefinition[] {
    const key = name.toLowerCase();

    return [...this.tables.definitions.values()].flatMap((byName) => {
      const places = byName.get(key);

      return places ? this.order(places, from) : [];
    });
  }

  public countDefinitions(namespace: string): number {
    return (
      this.tables.definitions.get(toCanonicalNamespace(namespace).toLowerCase())?.size ??
      0
    );
  }

  public getNames(namespace: string): string[] {
    const byName = this.tables.definitions.get(
      toCanonicalNamespace(namespace).toLowerCase(),
    );

    if (!byName) {
      return [];
    }

    const names = new Set<string>();

    for (const definitions of byName.values()) {
      definitions.forEach((definition) => names.add(definition.name));
    }

    return [...names].sort();
  }

  public findUnreferenced(
    include: (definition: SageDefinition) => boolean,
    skip: ReadonlySet<string>,
  ): SageDefinition[] {
    const unused: SageDefinition[] = [];

    for (const [namespace, byName] of this.tables.definitions) {
      if (skip.has(namespace) || !this.tables.references.has(namespace)) {
        continue;
      }

      const named = this.tables.references.get(namespace)!;

      for (const [name, definitions] of byName) {
        if (!named.get(name)?.length) {
          unused.push(...definitions.filter(include));
        }
      }
    }
    return unused;
  }

  public findReferences(
    namespace: string,
    name: string,
    from?: Uri,
  ): readonly SageReference[] {
    const found = this.findEveryReference(namespace, name);

    return from ? this.order(found, from) : found;
  }

  private findEveryReference(
    namespace: string,
    name: string,
  ): readonly SageReference[] {
    const key = toCanonicalNamespace(namespace).toLowerCase();
    const folded = name.toLowerCase();
    const written = this.tables.references.get(key);
    const direct = written?.get(folded) ?? [];
    const holders = this.tables.bodyTokens.get(folded);

    if (!holders?.length || !written) {
      return direct;
    }

    const viaMacros = reachedThroughMacros(
      holders,
      this.tables.bodyTokens,
      (macro) => (written.get(macro)?.length ?? 0) > 0,
    ).map(
      (holder): SageReference => ({
        uri: holder.uri,
        line: holder.line,
        start: holder.start,
        end: holder.end,
        field: `#define ${this.tables.macros.get(holder.macro)?.name ?? holder.macro}`,
      }),
    );

    return [...direct, ...viaMacros];
  }

  public get isReady(): boolean {
    return !this.building && !this.needsBuild;
  }

  public async readFile(uri: Uri): Promise<void> {
    await this.indexLooseFile(uri, undefined, true);
  }

  public async whenReady(): Promise<void> {
    if (this.building) {
      await this.building;
    }
    if (!this.building && this.needsBuild) {
      this.building = this.buildWithProgress();
    }
    await this.building;
    await this.refreshing;
  }

  private async buildWithProgress(): Promise<void> {
    this.needsBuild = false;

    try {
      await window.withProgress(
        {
          location: ProgressLocation.Window,
          title: l10n.t('bigFS: indexing INI definitions'),
        },
        () => this.build(),
      );
    } catch (error) {
      this.log.error("Failed to index INI definitions", error);
      this.needsBuild = true;
    } finally {
      this.building = undefined;
    }
  }

  private refreshEntries(
    archivePath: string,
    rootKey: string,
    entries: readonly string[],
  ): void {
    entries.forEach((entry) =>
      this.purge(`${rootKey}/${entry.toLowerCase()}`),
    );
    this.openVersions.clear();
    this.refreshing = this.refreshing
      .then(() => this.readEntries(archivePath, entries))
      .catch((error: unknown) =>
        this.log.error(`Failed to index ${archivePath}`, error),
      );
  }

  private async readEntries(
    archivePath: string,
    entries: readonly string[],
  ): Promise<void> {
    const archive = this.archiveModel.getArchiveByPath(archivePath);

    if (archive) {
      const schema = await this.getSchema();
      const nodes = new Set(
        entries.flatMap((entry) => {
          const found = findChild(archive.root, entry);

          return found ? getFileNodes(found).filter(isSageEntry) : [];
        }),
      );

      await this.archiveModel.readFiles(
        [...nodes].map((node) => ({ node })),
        async ({ node }, content) => {
          this.indexContent(
            getNodeUri(node),
            node.entryPath,
            content,
            schema,
            getArchiveLanguage(archive.archivePath),
          );
        },
      );
    }

    await this.syncOpenDocuments();
  }

  private isDeleted(uri: Uri): boolean {
    if (uri.scheme !== "file") {
      return false;
    }

    for (let key = uri.path.toLowerCase(); key; key = key.slice(0, key.lastIndexOf("/"))) {
      if (this.deletedPaths.has(key)) {
        return true;
      }
    }
    return false;
  }

  private markDeleted(removed: string): void {
    this.deletedPaths.add(removed);

    for (const document of workspace.textDocuments) {
      const key = document.uri.path.toLowerCase();

      if (document.uri.scheme === "file" && key.startsWith(`${removed}/`)) {
        this.deletedPaths.add(key);
      }
    }
  }

  private markPresent(uri: Uri): void {
    for (let key = uri.path.toLowerCase(); key; key = key.slice(0, key.lastIndexOf("/"))) {
      this.deletedPaths.delete(key);
    }
  }

  private forget(rootKey: string): void {
    const partlyIndexed = this.markChanged(rootKey);

    if (this.indexed.delete(rootKey) || partlyIndexed) {
      this.purge(rootKey);
    }
  }

  private markChanged(rootKey?: string): boolean {
    if (this.indexing && (rootKey === undefined || this.indexing.rootKey === rootKey)) {
      this.indexing.generation += 1;
      return true;
    }
    return false;
  }

  private purge(rootKey: string): void {
    this.tables.purge(rootKey);

    for (const key of this.files.keys()) {
      if (key === rootKey || key.startsWith(`${rootKey}/`)) {
        this.files.delete(key);
        this.countFileChange();

        if (key.endsWith(".str")) {
          this.activeStrings.clear();
        }
      }
    }
  }

  private isOpenIni(document: TextDocument): boolean {
    return (
      document.languageId === SAGE_INI_LANGUAGE &&
      /\.(ini|inc|bhav)$/i.test(document.uri.path)
    );
  }

  private readSoon(document: TextDocument): void {
    if (!this.indexed.size || !this.isOpenIni(document)) {
      return;
    }

    const key = document.uri.toString();

    clearTimeout(this.pendingOpen.get(key));
    this.pendingOpen.set(
      key,
      setTimeout(() => {
        this.pendingOpen.delete(key);
        void this.readOpenDocument(document);
      }, OPEN_DOCUMENT_DELAY_MS),
    );
  }

  private async readOpenDocument(document: TextDocument): Promise<void> {
    const schema = await this.getSchema();

    if (
      document.isClosed ||
      this.isDeleted(document.uri) ||
      this.openVersions.get(document.uri.toString()) === document.version
    ) {
      return;
    }

    this.openVersions.set(document.uri.toString(), document.version);
    this.purge(document.uri.path.toLowerCase());
    this.indexText(document.uri, document.uri.path, document.getText(), schema);
  }

  public async syncOpenDocuments(): Promise<void> {
    for (const document of workspace.textDocuments) {
      if (this.isOpenIni(document)) {
        clearTimeout(this.pendingOpen.get(document.uri.toString()));
        this.pendingOpen.delete(document.uri.toString());
        await this.readOpenDocument(document);
      }
    }
  }

  private restoreFromDisk(document: TextDocument): void {
    const key = document.uri.toString();

    clearTimeout(this.pendingOpen.get(key));
    this.pendingOpen.delete(key);

    if (this.openVersions.delete(key)) {
      void this.indexLooseFile(document.uri, undefined, true).catch(
        (error: unknown) =>
          this.log.error(`Failed to index ${document.uri.fsPath}`, error),
      );
    }
  }

  private async build(): Promise<void> {
    const schema = await this.getSchema();

    this.buildStrings = new Map();
    try {
      await this.readUnindexed(schema);
    } finally {
      this.buildStrings = undefined;
    }
  }

  private async readUnindexed(schema: SageIniSchema): Promise<void> {
    for (const root of this.archiveModel.getArchiveRoots()) {
      const rootKey = root.archive.rootKey;

      if (this.indexed.has(rootKey)) {
        continue;
      }

      const indexing = { rootKey, generation: 0 };
      const isStale = () => indexing.generation !== 0;

      this.indexing = indexing;
      try {
        await this.indexArchive(root, schema, isStale);

        if (isStale()) {
          this.purge(rootKey);
          this.needsBuild = true;
        } else {
          this.indexed.add(rootKey);
        }
      } catch (error) {
        this.purge(rootKey);
        this.log.error(`Failed to index ${root.archive.archivePath}`, error);
      } finally {
        this.indexing = undefined;
      }
    }

    for (const uri of await workspace.findFiles(
      LOOSE_PATTERN,
      "**/node_modules/**",
    )) {
      if (this.indexed.has(uri.path.toLowerCase())) {
        continue;
      }

      try {
        await this.indexLooseFile(uri, schema);
      } catch (error) {
        this.log.error(`Failed to index ${uri.fsPath}`, error);
      }
    }

    await this.syncOpenDocuments();
  }

  private async indexLooseFile(
    uri: Uri,
    schema?: SageIniSchema,
    replace = false,
  ): Promise<void> {
    const content = await workspace.fs.readFile(uri);
    schema ??= await this.getSchema();

    this.markPresent(uri);

    if (replace) {
      this.purge(uri.path.toLowerCase());
    }

    this.indexContent(uri, uri.path, content, schema);
    this.indexed.add(uri.path.toLowerCase());
  }

  private async indexArchive(
    root: VirtualNode,
    schema: SageIniSchema,
    isStale: () => boolean,
  ): Promise<void> {
    await this.archiveModel.loadArchiveOf(root);

    const entries = getFileNodes(root).filter(isSageEntry);

    if (!entries.length) {
      return;
    }

    const language = getArchiveLanguage(root.archive.archivePath);

    for (const batch of this.batchBySize(entries)) {
      const contents: [VirtualNode, Uint8Array][] = [];

      await this.archiveModel.readFiles(
        batch.map((node) => ({ node })),
        async ({ node }, content) => {
          contents.push([node, content]);
        },
      );

      for (const [node, content] of contents) {
        if (isStale()) {
          return;
        }
        this.indexContent(getNodeUri(node), node.entryPath, content, schema, language);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
  }

  private batchBySize(entries: readonly VirtualNode[]): VirtualNode[][] {
    const batches: VirtualNode[][] = [];
    let batch: VirtualNode[] = [];
    let bytes = 0;

    for (const node of entries) {
      const size = this.archiveModel.getFileSize(node);

      if (batch.length && bytes + size > READ_BATCH_BYTES) {
        batches.push(batch);
        batch = [];
        bytes = 0;
      }
      batch.push(node);
      bytes += size;
    }

    if (batch.length) {
      batches.push(batch);
    }
    return batches;
  }

  private indexStrings(uri: Uri, text: string, language?: string): void {
    this.tables.replaceStrings(uri, parseStringTable(text), language);
    this.recordFile({ uri, includes: [], language });
    this.activeStrings.clear();
  }

  private recordFile(file: IndexedFile): void {
    this.files.set(file.uri.path.toLowerCase(), file);
    this.countFileChange();
  }

  private indexContent(
    uri: Uri,
    entryPath: string,
    content: Uint8Array,
    schema: SageIniSchema,
    language?: string,
  ): void {
    this.indexText(uri, entryPath, decodeIniText(content), schema, language);
  }

  private indexText(
    uri: Uri,
    entryPath: string,
    text: string,
    schema: SageIniSchema,
    language?: string,
  ): void {
    if (entryPath.toLowerCase().endsWith(".str")) {
      this.indexStrings(uri, text, language);
      return;
    }

    const entries = collectEntries(text, entryPath, schema);
    const name = getFileName(uri.path).toLowerCase();
    const pool = this.buildStrings ?? new Map<string, string>();

    internFields(entries.definitions, pool);
    internFields(entries.references, pool);
    internFields(entries.macros, pool);
    internFields(entries.constantUses, pool);
    internFields(entries.bodyTokens, pool);
    this.tables.replaceFile(uri, entries);
    this.recordFile({
      uri,
      includes: (entries.includes ?? []).map((include) => intern(include, pool)),
      legend: LEGEND_NAMES.includes(name) ? readSubsystemLegend(text) : undefined,
      language,
    });
  }
}
