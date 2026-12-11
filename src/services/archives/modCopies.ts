import type { Uri } from 'vscode';
import { isGameRow, isVirtualNode } from './explorerRow';
import type { ExplorerRow } from './explorerRow';
import type { GameViewNode } from './gameViewModel';
import type { LoadOrder } from './loadOrder';
import { getFileNodes } from './virtualTree';
import type { VirtualNode } from './virtualNode';

export type ModCopySource =
  | { kind: 'entry'; node: VirtualNode }
  | { kind: 'loose'; uri: Uri };

export interface ModCopy {
  gamePath: string;
  source: ModCopySource;
}

export const getLooseGamePath = (
  loadOrder: Pick<LoadOrder, 'findSource'>,
  uri: Uri,
): string | undefined => {
  const source = loadOrder.findSource(uri);

  return (
    (source &&
      uri.fsPath
        .slice(source.baseUri.fsPath.length)
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')) ||
    undefined
  );
};

export const findModCopy = async (
  archives: { loadOrder: Pick<LoadOrder, 'findSource'>; resolveNode(uri: Uri): Promise<VirtualNode | undefined> },
  uri: Uri,
): Promise<ModCopy | undefined> => {
  if (uri.scheme === 'file') {
    const gamePath = getLooseGamePath(archives.loadOrder, uri);

    return gamePath ? { gamePath, source: { kind: 'loose', uri } } : undefined;
  }
  const node = await archives.resolveNode(uri);

  return node?.entryPath ? { gamePath: node.entryPath, source: { kind: 'entry', node } } : undefined;
};

const listGameViewCopies = (node: GameViewNode): ModCopy[] => {
  if (node.children) {
    return [...node.children.values()].flatMap(listGameViewCopies);
  }

  const winner = node.winner;

  return winner ? [{ gamePath: winner.entryPath, source: winner.ref }] : [];
};

export const listRowCopies = (rows: readonly ExplorerRow[]): ModCopy[] =>
  rows.flatMap((row): ModCopy[] => {
    if (isVirtualNode(row)) {
      return getFileNodes(row).map((node) => ({
        gamePath: node.entryPath,
        source: { kind: 'entry', node },
      }));
    }

    return isGameRow(row) ? listGameViewCopies(row.node) : [];
  });

export interface LooseCopies {
  copies: ModCopy[];
  outside: Uri[];
}

export const listLooseCopies = (
  loadOrder: Pick<LoadOrder, 'findSource'>,
  files: readonly Uri[],
): LooseCopies => {
  const copies: ModCopy[] = [];
  const outside: Uri[] = [];

  for (const uri of files) {
    const gamePath = getLooseGamePath(loadOrder, uri);

    if (gamePath) {
      copies.push({ gamePath, source: { kind: 'loose', uri } });
    } else {
      outside.push(uri);
    }
  }

  return { copies, outside };
};

export const dropRepeatedCopies = (copies: readonly ModCopy[]): ModCopy[] => {
  const taken = new Set<string>();

  return copies.filter(({ gamePath }) => {
    const key = gamePath.toLowerCase();

    if (taken.has(key)) {
      return false;
    }

    taken.add(key);

    return true;
  });
};
