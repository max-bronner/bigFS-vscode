import { mkdir, readFile } from 'fs/promises';
import path from 'path';
import { FileType, Uri, workspace, l10n } from 'vscode';
import { writeFileAtomically } from '../../node/writeFileAtomically';
import { toWriteRefusedError } from '../../node/writeRefusedError';
import type { ArchiveModel } from './archiveModel';
import { ProtectedArchiveError } from './archivePolicy';
import type { ModCopy } from './modCopies';
import type { ModTarget } from './modTargets';
import { getChildUri } from './nodeAddress';

export type CopyArchives = Pick<ArchiveModel, 'readFiles' | 'isReadOnlyUri' | 'getArchiveByPath' | 'loadArchiveOf' | 'getNode' | 'writeFiles'>;

export type ShouldReplace = (existing: readonly string[]) => Promise<boolean>;

const getFolderPath = (folder: string, copy: ModCopy): string => path.join(folder, ...copy.gamePath.split('/'));

const readCopies = async (
  archives: Pick<ArchiveModel, 'readFiles'>,
  copies: readonly ModCopy[],
  onCopy: (copy: ModCopy, content: Uint8Array) => Promise<void>,
): Promise<void> => {
  const entries = copies.flatMap((copy) => (copy.source.kind === 'entry' ? [{ copy, node: copy.source.node }] : []));

  await archives.readFiles(entries, ({ copy }, content) => onCopy(copy, content));

  for (const copy of copies) {
    if (copy.source.kind === 'loose') {
      await onCopy(copy, await readFile(copy.source.uri.fsPath));
    }
  }
};

const listFolderPending = (copies: readonly ModCopy[], folder: string): ModCopy[] =>
  copies.filter(
    (copy) =>
      copy.source.kind !== 'loose' ||
      path.resolve(copy.source.uri.fsPath).toLowerCase() !== path.resolve(getFolderPath(folder, copy)).toLowerCase(),
  );

const findTargetArchive = (archives: CopyArchives, archivePath: string) => {
  const name = path.basename(archivePath);

  if (archives.isReadOnlyUri(Uri.file(archivePath))) {
    throw new ProtectedArchiveError(name);
  }

  const archive = archives.getArchiveByPath(archivePath);

  if (!archive) {
    throw new Error(
      l10n.t('{0} is not among the archives bigFS shows, so nothing was copied into it. Open the folder holding it as a workspace folder, or copy into a folder.', name),
    );
  }
  return archive;
};

export interface CopyPlan {
  files: { copy: ModCopy; uri: Uri }[];
  existing: string[];
}

export const planModCopies = async (archives: CopyArchives, copies: readonly ModCopy[], target: ModTarget): Promise<CopyPlan> => {
  if (target.kind === 'folder') {
    const files = listFolderPending(copies, target.fsPath).map((copy) => ({ copy, uri: Uri.file(getFolderPath(target.fsPath, copy)) }));
    const existing: string[] = [];

    for (const { copy, uri } of files) {
      await workspace.fs.stat(uri).then(
        () => existing.push(copy.gamePath),
        () => undefined,
      );
    }
    return { files, existing };
  }

  const archive = findTargetArchive(archives, target.fsPath);

  await archives.loadArchiveOf(archive.root);

  const files = copies.map((copy) => ({ copy, uri: getChildUri(archive.root, copy.gamePath) }));

  return {
    files,
    existing: files.filter(({ uri }) => archives.getNode(uri)?.type === FileType.File).map(({ copy }) => copy.gamePath),
  };
};

export const writeModCopies = async (
  archives: CopyArchives,
  copies: readonly ModCopy[],
  target: ModTarget,
  shouldReplace: ShouldReplace,
): Promise<Uri[] | undefined> => {
  const plan = await planModCopies(archives, copies, target);

  if (plan.existing.length && !(await shouldReplace(plan.existing))) {
    return undefined;
  }

  const pending = plan.files.map(({ copy }) => copy);

  if (target.kind === 'folder') {
    await readCopies(archives, pending, async (copy, content) => {
      const filePath = getFolderPath(target.fsPath, copy);
      const directory = path.dirname(filePath);

      await mkdir(directory, { recursive: true }).catch(async (error: unknown) => {
        throw await toWriteRefusedError(error, directory);
      });
      await writeFileAtomically(filePath, content);
    });
    return plan.files.map(({ uri }) => uri);
  }

  const uris = new Map(plan.files.map(({ copy, uri }) => [copy, uri]));
  const files: { uri: Uri; content: Uint8Array }[] = [];

  await readCopies(archives, pending, async (copy, content) => {
    files.push({ uri: uris.get(copy)!, content });
  });
  await archives.writeFiles(files);

  return files.map((file) => file.uri);
};
