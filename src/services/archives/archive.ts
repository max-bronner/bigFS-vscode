import { Uri, workspace, l10n } from 'vscode';
import path from 'path';
import {
  IN_PLACE_THRESHOLD,
  openArchiveReader,
  readArchiveIndexTable,
  readEntryData,
  writeArchiveFile,
  writeEntryInPlace,
} from '../../node/archiveFile';
import type { BigFileEntry } from '../../formats/big/bigFormat';
import { movePath } from '../../core/paths';
import { buildVirtualTree, copyNode, getFileNodes, insertDirectory, insertFile, moveNode, removeNode, syncFiles } from './virtualTree';
import type { TreeNode } from './virtualTree';

type ArchiveNode = TreeNode<Archive>;

interface FileStamp {
  mtime: number;
  size: number;
}

const isSameStamp = (a?: FileStamp, b?: FileStamp): boolean =>
  !!a && !!b && a.mtime === b.mtime && a.size === b.size;

export class ArchiveChangedError extends Error {}

export type EntrySource =
  | { kind: 'data'; content: Uint8Array }
  | { kind: 'file'; path: string; size: number };

export type EntryChange =
  | { kind: 'put'; path: string; source: EntrySource }
  | { kind: 'remove'; path: string }
  | { kind: 'move'; from: string; to: string }
  | { kind: 'copy'; from: string; to: string }
  | { kind: 'addDirectory'; path: string };

const getKeysUnder = (
  entries: Map<string, BigFileEntry>,
  entryPath: string,
): string[] => {
  const key = entryPath.toLowerCase();

  if (entries.has(key)) {
    return [key];
  }

  const prefix = `${key}/`;

  return Array.from(entries.keys()).filter(
    (entryKey) => entryKey === key || entryKey.startsWith(prefix),
  );
};

const changeEntries = (
  entries: Map<string, BigFileEntry>,
  change: EntryChange,
): boolean => {
  switch (change.kind) {
    case 'addDirectory':
      return false;

    case 'put': {
      const { source } = change;

      entries.set(change.path.toLowerCase(), {
        name: change.path,
        offset: 0,
        size: source.kind === 'data' ? source.content.length : source.size,
        pendingData: source.kind === 'data' ? source.content : undefined,
        pendingFile: source.kind === 'file' ? source.path : undefined,
      });

      return true;
    }

    case 'remove': {
      const keys = getKeysUnder(entries, change.path);

      keys.forEach((key) => entries.delete(key));

      return keys.length > 0;
    }

    case 'move':
    case 'copy': {
      const keys = getKeysUnder(entries, change.from);

      if (
        change.kind === 'move' &&
        keys.length &&
        change.from.toLowerCase() !== change.to.toLowerCase()
      ) {
        const target = change.to.toLowerCase();

        Array.from(entries.keys())
          .filter((key) => key === target || key.startsWith(`${target}/`))
          .forEach((key) => entries.delete(key));
      }

      for (const key of keys) {
        const entry = entries.get(key);

        if (!entry) {
          continue;
        }

        const movedPath = movePath(entry.name, change.from, change.to);

        if (change.kind === 'move') {
          entries.delete(key);
        }

        entries.set(movedPath.toLowerCase(), {
          ...entry,
          name: movedPath,
          storedName: undefined,
        });
      }

      return keys.length > 0;
    }
  }
};

const changeTree = (rootNode: ArchiveNode, change: EntryChange): void => {
  switch (change.kind) {
    case 'put':
      insertFile(rootNode, change.path);
      break;
    case 'addDirectory':
      insertDirectory(rootNode, change.path);
      break;
    case 'remove':
      removeNode(rootNode, change.path);
      break;
    case 'move':
      moveNode(rootNode, change.from, change.to);
      break;
    case 'copy':
      copyNode(rootNode, change.from, change.to);
      break;
  }
};

export class Archive {
  public readonly archivePath: string;
  public readonly name: string;

  public readonly rootPath: string;

  public readonly sourceId: string;
  public readonly pathInSource: string;

  public readonly root: ArchiveNode;

  private magic = '';

  private trailer: Uint8Array = new Uint8Array(0);

  private entries = new Map<string, BigFileEntry>();

  private shadowedEntries = new Map<BigFileEntry, BigFileEntry[]>();

  private loading?: Promise<void>;
  private loaded = false;

  private queue: Promise<unknown> = Promise.resolve();

  private lastWrittenAt = 0;

  private readAt = 0;

  private stamp?: FileStamp;

  private entryWrittenAt = new Map<string, number>();

  private constructor(
    archivePath: string,
    sourceId: string,
    pathInSource: string,
  ) {
    this.archivePath = archivePath;
    this.name = path.basename(archivePath);
    this.sourceId = sourceId;
    this.pathInSource = pathInSource;
    this.rootPath = `/${sourceId}/${pathInSource}`;
    this.root = buildVirtualTree(this, []);
  }

  public static create(
    archivePath: string,
    sourceId: string,
    pathInSource: string,
  ): Archive {
    return new Archive(archivePath, sourceId, pathInSource);
  }

  public ensureLoaded(): Promise<void> {
    this.loading ??= this.enqueue(async () => {
      this.stamp = await this.statStamp();

      const { magic, trailer, entries } = await readArchiveIndexTable(
        this.archivePath,
      );

      this.magic = magic;
      this.trailer = trailer;
      this.keyEntries(entries);
      this.readAt = await this.statMtime();
      this.entryWrittenAt.clear();

      syncFiles(
        this.root,
        Array.from(this.entries.values(), (entry) => entry.name),
      );

      this.loaded = true;
    });

    return this.loading;
  }

  public get isLoaded(): boolean {
    return this.loaded;
  }

  public get isLoading(): boolean {
    return Boolean(this.loading) && !this.loaded;
  }

  public get rootKey(): string {
    return this.rootPath.toLowerCase();
  }

  private keyEntries(entries: readonly BigFileEntry[]): void {
    this.entries = new Map();
    this.shadowedEntries = new Map();

    for (const entry of entries) {
      const key = entry.name.toLowerCase();
      const hidden = this.entries.get(key);

      if (hidden) {
        const shadows = this.shadowedEntries.get(hidden) ?? [];

        this.shadowedEntries.delete(hidden);
        this.shadowedEntries.set(entry, [...shadows, hidden]);
      }

      this.entries.set(key, entry);
    }
  }

  public enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);

    this.queue = run.catch(() => undefined);

    return run;
  }

  public reload(): Promise<boolean> {
    return this.reread(false);
  }

  public reloadIfChanged(): Promise<boolean> {
    return this.reread(true);
  }

  private reread(skipsUnchanged: boolean): Promise<boolean> {
    if (!this.loading) {
      return Promise.resolve(false);
    }

    return this.enqueue(async () => {
      if (await this.hasOwnWrite()) {
        return false;
      }

      const stamp = await this.statStamp();

      if (skipsUnchanged && isSameStamp(stamp, this.stamp)) {
        return false;
      }

      await this.readIndexTable(stamp);

      return true;
    });
  }

  private async readIndexTable(stamp: FileStamp | undefined): Promise<void> {
    const { magic, trailer, entries } = await readArchiveIndexTable(
      this.archivePath,
    );

    this.stamp = stamp;

    this.magic = magic;
    this.trailer = trailer;
    this.keyEntries(entries);
    this.readAt = await this.statMtime();
    this.entryWrittenAt.clear();

    syncFiles(
      this.root,
      Array.from(this.entries.values(), (entry) => entry.name),
    );
  }

  private async statStamp(): Promise<FileStamp | undefined> {
    try {
      const { mtime, size } = await workspace.fs.stat(Uri.file(this.archivePath));

      return { mtime, size };
    } catch {
      return undefined;
    }
  }

  private async statMtime(): Promise<number> {
    try {
      return (await workspace.fs.stat(Uri.file(this.archivePath))).mtime;
    } catch {
      return 0;
    }
  }

  public getModifiedAt(entryPath: string): number {
    return this.entryWrittenAt.get(entryPath.toLowerCase()) ?? this.readAt;
  }

  private async tryWriteInPlace(
    entries: Map<string, BigFileEntry>,
    changes: readonly EntryChange[],
  ): Promise<boolean> {
    const [change] = changes;

    if (
      changes.length !== 1 ||
      change.kind !== 'put' ||
      change.source.kind !== 'data'
    ) {
      return false;
    }

    const key = change.path.toLowerCase();
    const existing = this.entries.get(key);

    if (!existing || this.shadowedEntries.has(existing)) {
      return false;
    }

    const { size } = await workspace.fs.stat(Uri.file(this.archivePath));
    const content = change.source.content;

    if (
      size < IN_PLACE_THRESHOLD ||
      !(await writeEntryInPlace(this.archivePath, existing, content))
    ) {
      return false;
    }

    this.entries = new Map(entries);
    this.entries.set(key, { ...existing, size: content.length });

    return true;
  }

  public forgetFileStamp(): void {
    this.stamp = undefined;
  }

  private async recordOwnWrite(): Promise<void> {
    this.stamp = await this.statStamp();
    this.lastWrittenAt = this.stamp?.mtime ?? 0;
  }

  private async hasOwnWrite(): Promise<boolean> {
    if (!this.lastWrittenAt) {
      return false;
    }

    try {
      const { mtime } = await workspace.fs.stat(Uri.file(this.archivePath));

      return mtime === this.lastWrittenAt;
    } catch {
      return false;
    }
  }

  public async applyChanges(changes: readonly EntryChange[]): Promise<void> {
    await this.ensureLoaded();

    return this.enqueue(async () => {
      const entries = new Map(this.entries);
      let writeNeeded = false;

      for (const change of changes) {
        writeNeeded = changeEntries(entries, change) || writeNeeded;
      }

      const stamp = writeNeeded ? await this.statStamp() : undefined;

      if (writeNeeded && !isSameStamp(stamp, this.stamp)) {
        await this.readIndexTable(stamp);

        throw new ArchiveChangedError(
          l10n.t(
            '{0} changed on disk since bigFS read it, so the save was refused. It has been read again; save again to write into the new version.',
            this.name,
          ),
        );
      }

      if (writeNeeded) {
        this.stamp = undefined;
      }

      try {
        if (writeNeeded && (await this.tryWriteInPlace(entries, changes))) {
          await this.recordOwnWrite();
        } else if (writeNeeded) {
          const shadowedEntries = new Map(
            Array.from(this.shadowedEntries).filter(
              ([visible]) => entries.get(visible.name.toLowerCase()) === visible,
            ),
          );

          const layout = await writeArchiveFile(
            this.archivePath,
            { magic: this.magic, trailer: this.trailer },
            [...Array.from(shadowedEntries.values()).flat(), ...entries.values()],
          );

          const written = new Map(
            layout.placedEntries.map(({ entry, offset, size }) => [
              entry,
              { name: entry.name, storedName: entry.storedName, offset, size },
            ]),
          );
          const writtenEntry = (entry: BigFileEntry): BigFileEntry =>
            written.get(entry) ?? entry;

          this.entries = new Map(
            Array.from(entries, ([key, entry]) => [key, writtenEntry(entry)]),
          );
          this.shadowedEntries = new Map(
            Array.from(shadowedEntries, ([visible, shadows]) => [
              writtenEntry(visible),
              shadows.map(writtenEntry),
            ]),
          );

          await this.recordOwnWrite();
        }
      } catch (error) {
        if (stamp && isSameStamp(await this.statStamp(), stamp)) {
          this.stamp = stamp;
        }

        throw error;
      }

      if (writeNeeded) {
        const now = Date.now();

        for (const change of changes) {
          if (change.kind === 'remove') {
            continue;
          }

          if (change.kind === 'put') {
            this.entryWrittenAt.set(change.path.toLowerCase(), now);
            continue;
          }

          const changedPath =
            change.kind === 'addDirectory' ? change.path : change.to;

          for (const key of getKeysUnder(this.entries, changedPath)) {
            this.entryWrittenAt.set(key, now);
          }
        }
      }

      for (const change of changes) {
        changeTree(this.root, change);
      }
    });
  }

  public getEntry(entryPath: string): BigFileEntry | undefined {
    return this.entries.get(entryPath.toLowerCase());
  }

  public readEntry(entryPath: string): Promise<Uint8Array | undefined> {
    return this.enqueue(async () => {
      const entry = this.getEntry(entryPath);

      return entry && readEntryData(this.archivePath, entry);
    });
  }

  public async readFileNodes<T extends { node: ArchiveNode }>(
    items: readonly T[],
    onFile: (item: T, content: Uint8Array) => Promise<void>,
  ): Promise<void> {
    await this.ensureLoaded();

    return this.enqueue(async () => {
      const reader = await openArchiveReader(this.archivePath);

      try {
        for (const item of items) {
          const entry = this.getEntry(item.node.entryPath);

          if (!entry) {
            throw new Error(
              l10n.t('Entry missing from archive: {0}', item.node.entryPath),
            );
          }

          await onFile(item, await reader.readEntry(entry));
        }
      } finally {
        await reader.close();
      }
    });
  }

  public getFileEntryPaths(node: ArchiveNode): string[] {
    return getFileNodes(node).map((fileNode) => fileNode.entryPath);
  }
}
