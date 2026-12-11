import { readFile, readdir } from 'fs/promises';
import * as path from 'path';
import type { Uri } from 'vscode';
import { RETAIL_FILE_LIST_NAME, createRetailLooseFileTest } from '../../game/install/retailLooseFiles';
import type { Archive } from './archive';
import type { ArchiveModel } from './archiveModel';
import type { ArchiveSource } from './archiveSource';

export interface RetailCandidate {
  entryPath: string;
  ref: { kind: 'entry'; node: { archive: Archive } } | { kind: 'loose'; uri: Uri };
}

export interface RetailTest {
  isRetailCopy(copy: RetailCandidate): boolean;
  isRetailUri(uri: Uri): boolean;
}

const readRetailFileList = async (install: ArchiveSource): Promise<string | undefined> => {
  if (install.baseUri.scheme !== 'file') {
    return undefined;
  }

  try {
    const name = (await readdir(install.baseUri.fsPath)).find(
      (each) => each.toLowerCase() === RETAIL_FILE_LIST_NAME,
    );

    return name ? (await readFile(path.join(install.baseUri.fsPath, name))).toString('latin1') : undefined;
  } catch {
    return undefined;
  }
};

export const createRetailTest = async (
  archives: ArchiveModel,
  stack: readonly ArchiveSource[],
): Promise<RetailTest> => {
  const looseTests = new Map(
    await Promise.all(
      stack
        .filter(({ kind }) => kind !== 'mod')
        .map(async (install) => [install.id, createRetailLooseFileTest(await readRetailFileList(install))] as const),
    ),
  );

  const isRetailLoose = (uri: Uri, entryPath?: string): boolean => {
    const source = archives.loadOrder.findSource(uri);
    const isListed = source && looseTests.get(source.id);

    return !!isListed &&
      isListed(entryPath ?? path.relative(source.baseUri.fsPath, uri.fsPath).replace(/\\/g, '/'));
  };

  return {
    isRetailCopy: ({ ref, entryPath }) =>
      ref.kind === 'entry' ? archives.isGameArchive(ref.node.archive) : isRetailLoose(ref.uri, entryPath),
    isRetailUri: (uri) => {
      const resolved = archives.resolveUri(uri);

      return resolved ? archives.isGameArchive(resolved.archive) : isRetailLoose(uri);
    },
  };
};
