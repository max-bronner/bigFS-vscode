import * as vscode from 'vscode';
import path from 'path';
import { chooseModSource } from '../../game/install/chooseModSource';
import { checkArchiveWins } from '../../game/install/checkArchiveWins';
import { compareArchivePaths } from '../../game/install/gameView';
import type { ArchiveWin } from '../../game/install/checkArchiveWins';
import type { Archive } from './archive';
import type { ArchiveModel } from './archiveModel';
import type { ArchiveSource } from './archiveSource';
import { listModTargets } from './modTargets';
import type { ModTarget } from './modTargets';
import { getChildUri } from './nodeAddress';

export interface WriteTarget {
  kind: 'folder' | 'archive';
  fsPath: string;
  label: string;
  source: ArchiveSource;
  archive?: Archive;
}

export interface WriteTargetStore {
  get(): ModTarget | undefined;
  set(target: ModTarget): Thenable<void>;
  clear(): Thenable<void>;
  noteCreated(archivePath: string): void;
  takeCreated(): string | undefined;
}

export type TargetArchives = Pick<
  ArchiveModel,
  'getSources' | 'getArchivesOf' | 'getArchiveByPath' | 'isReadOnlyUri' | 'resolveUri' | 'loadOrder' | 'scanWorkspace'
>;

const WRITE_TARGET_KEY = 'bigfs.objectGraph.writeTarget';

const readModTarget = (value: unknown): ModTarget | undefined => {
  const held = value as Partial<ModTarget> | undefined;

  return (held?.kind === 'folder' || held?.kind === 'archive') && typeof held.fsPath === 'string' ? { kind: held.kind, fsPath: held.fsPath } : undefined;
};

export const createWriteTargetStore = (state: vscode.Memento): WriteTargetStore => {
  let created: string | undefined;

  return {
    get: () => readModTarget(state.get(WRITE_TARGET_KEY)),
    set: (target) => state.update(WRITE_TARGET_KEY, { kind: target.kind, fsPath: target.fsPath }),
    clear: () => state.update(WRITE_TARGET_KEY, undefined),
    noteCreated: (archivePath) => {
      created = archivePath;
    },
    takeCreated: () => {
      const taken = created;

      created = undefined;
      return taken;
    },
  };
};

const isSamePath = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

const isModFolder = (source: ArchiveSource) => source.kind === 'mod' && !source.base && source.baseUri.scheme === 'file';

const toFolderTarget = (source: ArchiveSource): WriteTarget => ({ kind: 'folder', fsPath: source.baseUri.fsPath, label: source.label, source });

export const resolveWriteTarget = (archives: TargetArchives, chosen: ModTarget | undefined): WriteTarget | undefined => {
  if (!chosen) {
    return undefined;
  }
  if (chosen.kind === 'folder') {
    const source = archives.getSources().find((each) => isModFolder(each) && isSamePath(each.baseUri.fsPath, chosen.fsPath));

    return source && toFolderTarget(source);
  }

  const archive = archives.getArchiveByPath(chosen.fsPath);
  const source = archive && archives.getSources().find((each) => each.id === archive.sourceId);

  return archive && source && !archives.isReadOnlyUri(vscode.Uri.file(archive.archivePath))
    ? { kind: 'archive', fsPath: archive.archivePath, label: path.basename(archive.archivePath), source, archive }
    : undefined;
};

export const findWriteTarget = (archives: TargetArchives, store: WriteTargetStore, from: vscode.Uri): WriteTarget | undefined => {
  const own = archives.loadOrder.findSource(from);
  const kept = resolveWriteTarget(archives, store.get());

  if (kept && own && kept.source.id === own.id) {
    return kept;
  }
  if (own && isModFolder(own)) {
    return toFolderTarget(own);
  }
  if (kept && own && archives.loadOrder.getStack(getTargetUri(kept, 'data')).some((each) => each.id === own.id)) {
    return kept;
  }

  const describe = (source: ArchiveSource) => ({ ...source, isReadOnly: source.base });
  const choice = chooseModSource(archives.getSources().map(describe), own && describe(own));

  return choice.kind === 'chosen' && choice.source.baseUri.scheme === 'file' ? toFolderTarget(choice.source) : undefined;
};

export const listWriteTargets = (archives: TargetArchives, store: Pick<WriteTargetStore, 'get'>): ModTarget[] => {
  const current = resolveWriteTarget(archives, store.get());
  const sources = archives.getSources();

  return listModTargets({
    last: current && { kind: current.kind, fsPath: current.fsPath },
    folders: sources.filter((source) => isModFolder(source) && !source.external).map((source) => source.baseUri.fsPath),
    archives: sources.flatMap((source) =>
      [...archives.getArchivesOf(source.id)].sort((a, b) => compareArchivePaths(a.pathInSource, b.pathInSource)).map((archive) => archive.archivePath),
    ),
    isReadOnlyArchive: (archivePath) => archives.isReadOnlyUri(vscode.Uri.file(archivePath)),
  });
};

export const getTargetUri = (target: WriteTarget, gamePath: string): vscode.Uri =>
  target.archive ? getChildUri(target.archive.root, gamePath) : vscode.Uri.joinPath(target.source.baseUri, ...gamePath.split('/'));

export const isInTarget = (archives: Pick<TargetArchives, 'resolveUri' | 'loadOrder'>, target: WriteTarget, uri: vscode.Uri): boolean =>
  target.archive
    ? isSamePath(archives.resolveUri(uri)?.archive.archivePath ?? '', target.archive.archivePath)
    : uri.scheme === 'file' && archives.loadOrder.findSource(uri)?.id === target.source.id;

export const checkTargetWins = (
  archives: Pick<TargetArchives, 'loadOrder'>,
  target: WriteTarget,
  gamePath: string,
  winnerUri: vscode.Uri | undefined,
): ArchiveWin => {
  if (!target.archive || !winnerUri) {
    return { wins: true };
  }

  const stack = archives.loadOrder.getStack(getTargetUri(target, gamePath));
  const layer = stack.findIndex((each) => each.id === target.source.id);
  const winner = archives.loadOrder.findPosition(winnerUri, stack);

  return layer < 0 ? { wins: true } : checkArchiveWins({ layer, archive: target.archive.pathInSource }, winner);
};

