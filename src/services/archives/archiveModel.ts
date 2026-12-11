import path from 'path';
import type { Event, LogOutputChannel, Uri } from 'vscode';
import type { ResolvedUri } from './nodeAddress';
import type { ConflictChoice } from '../../core/transferPlan';
import type { Archive } from './archive';
import { createArchiveOperations } from './archiveOperations';
import type {
  ArchiveOperations,
  ImportedFile,
  TransferResult,
} from './archiveOperations';
import { createArchivePolicy } from './archivePolicy';
import type { ArchivePolicy, PolicedArchive } from './archivePolicy';
import { createArchiveRegistry } from './archiveRegistry';
import type { ArchiveChange, ArchiveRegistry } from './archiveRegistry';
import { createArchiveScanner } from './archiveScanner';
import type { ArchiveScanner } from './archiveScanner';
import { getInstallFolderKey, readModdingGame } from './archiveSource';
import type { ArchiveSource } from './archiveSource';
import { settings } from '../../platform/settings';
import { LoadOrder } from './loadOrder';
import type { VirtualNode } from './virtualNode';

export interface ArchiveModelOptions {
  readAhead?: boolean;
}

export class ArchiveModel {
  private readonly registry: ArchiveRegistry;
  private readonly scanner: ArchiveScanner;
  private readonly policy: ArchivePolicy;
  private readonly operations: ArchiveOperations;

  public readonly onDidChangeArchive: Event<ArchiveChange>;

  public readonly onDidScan: Event<void>;

  public readonly loadOrder: LoadOrder = new LoadOrder(this);

  constructor(log: LogOutputChannel, options: ArchiveModelOptions = {}) {
    this.registry = createArchiveRegistry(log, {
      whenReady: () => this.scanner.whenReady(),
      discover: (uri) => this.scanner.discover(uri),
      retryLater: (archivePath) => this.scanner.retryLater(archivePath),
    });
    this.policy = createArchivePolicy(
      () => this.registry.sources,
      () => settings.protectGameArchives.get(),
      (sourceId, folder) =>
        this.registry.installFolders.get(getInstallFolderKey(sourceId, folder)),
      () => [
        settings.baseGameFolder.get(),
        settings.underlyingGameFolder.get(),
        ...this.registry.installPaths,
      ],
    );
    this.operations = createArchiveOperations(this.registry, this.policy, log);
    this.scanner = createArchiveScanner(
      this.registry,
      log,
      options.readAhead !== false,
    );
    this.onDidChangeArchive = this.registry.onDidChangeArchive;
    this.onDidScan = this.scanner.onDidScan;
  }

  public dispose(): void {
    this.registry.dispose();
    this.scanner.dispose();
  }

  public whenReady(): Promise<void> {
    return this.scanner.whenReady();
  }

  public scanWorkspace(): Promise<void> {
    return this.scanner.scanWorkspace();
  }

  public getArchiveRoots(): VirtualNode[] {
    return this.registry.getArchiveRoots();
  }

  public resolveUri(uri: Uri): ResolvedUri | undefined {
    return this.registry.resolveUri(uri);
  }

  public getSources(): readonly ArchiveSource[] {
    return this.registry.sources;
  }

  public getInstallFolders(): string[] {
    const { sources, installFolders, installPaths } = this.registry;
    const below = [...installFolders.keys()].flatMap((key) => {
      const source = sources.find(({ id }) => key.startsWith(`${id}/`));

      return source
        ? [path.join(source.baseUri.fsPath, key.slice(source.id.length + 1))]
        : [];
    });
    const folders = [
      settings.baseGameFolder.get().trim(),
      settings.underlyingGameFolder.get().trim(),
      ...sources
        .filter(({ kind }) => kind !== 'mod')
        .map(({ baseUri }) => baseUri.fsPath),
      ...installPaths,
      ...below,
    ].filter(Boolean);
    const seen = new Set<string>();

    return folders.filter((folder) => {
      const key = path.resolve(folder).toLowerCase();

      return !seen.has(key) && Boolean(seen.add(key));
    });
  }

  public getModdingGame(): ReturnType<typeof readModdingGame> {
    return readModdingGame();
  }

  public getArchivesOf(sourceId: string): readonly Archive[] {
    return this.registry.getArchivesOf(sourceId);
  }

  public isReadOnly(archive: PolicedArchive): boolean {
    return this.policy.isArchiveReadOnly(archive);
  }

  public isGameArchive(archive: PolicedArchive): boolean {
    return this.policy.isGameArchive(archive);
  }

  public ensureWritable(uri: Uri): void {
    const resolved = this.registry.resolveUri(uri);

    if (resolved) {
      this.policy.ensureArchiveWritable(resolved.archive);
    }
  }

  public isReadOnlyUri(uri: Uri): boolean {
    if (uri.scheme === 'file') {
      return this.policy.isFileReadOnly(uri, [
        ...this.registry.sources,
        ...this.registry.arrivingSources,
      ]);
    }

    const resolved = this.registry.resolveUri(uri);

    return resolved ? this.isReadOnly(resolved.archive) : false;
  }

  public isLoaded(node: VirtualNode): boolean {
    return node.archive.isLoaded;
  }

  public getArchiveByPath(archivePath: string): Archive | undefined {
    return this.registry.getArchiveByPath(archivePath);
  }

  public getNode(uri: Uri): VirtualNode | undefined {
    return this.registry.getNode(uri);
  }

  public resolveNode(uri: Uri): Promise<VirtualNode | undefined> {
    return this.registry.resolveNode(uri);
  }

  public loadArchiveOf(node: VirtualNode): Promise<void> {
    return this.registry.loadArchiveOf(node);
  }

  public getFileContent(node: VirtualNode): Promise<Uint8Array | undefined> {
    return this.registry.getFileContent(node);
  }

  public getFileSize(node: VirtualNode): number {
    return this.registry.getFileSize(node);
  }

  public getDirectoryContent(directory: VirtualNode): {
    files: string[];
    directories: string[];
  } {
    return this.registry.getDirectoryContent(directory);
  }

  public readFiles<T extends { node: VirtualNode }>(
    items: readonly T[],
    onFile: (item: T, content: Uint8Array) => Promise<void>,
  ): Promise<void> {
    return this.registry.readFiles(items, onFile);
  }

  public writeFile(uri: Uri, content: Uint8Array): Promise<void> {
    return this.operations.writeFile(uri, content);
  }

  public writeFiles(
    files: readonly { uri: Uri; content: Uint8Array }[],
  ): Promise<void> {
    return this.operations.writeFiles(files);
  }

  public createDirectory(uri: Uri): Promise<void> {
    return this.operations.createDirectory(uri);
  }

  public delete(uri: Uri): Promise<void> {
    return this.operations.delete(uri);
  }

  public deleteNodes(nodes: readonly VirtualNode[]): Promise<void> {
    return this.operations.deleteNodes(nodes);
  }

  public rename(oldUri: Uri, newUri: Uri): Promise<void> {
    return this.operations.rename(oldUri, newUri);
  }

  public moveNodes(
    sources: readonly VirtualNode[],
    targetDirectory: VirtualNode,
  ): Promise<void> {
    return this.operations.moveNodes(sources, targetDirectory);
  }

  public copyNodes(
    copies: readonly { source: VirtualNode; targetName: string }[],
    targetDirectory: VirtualNode,
  ): Promise<void> {
    return this.operations.copyNodes(copies, targetDirectory);
  }

  public addFiles(
    targetDirectory: VirtualNode,
    files: readonly ImportedFile[],
  ): Promise<void> {
    return this.operations.addFiles(targetDirectory, files);
  }

  public transferNodes(
    sources: readonly VirtualNode[],
    targetDirectory: VirtualNode,
    move: boolean,
    choose: (names: string[]) => Promise<ConflictChoice | undefined>,
  ): Promise<TransferResult> {
    return this.operations.transferNodes(
      sources,
      targetDirectory,
      move,
      choose,
    );
  }
}
