import { findGameNode, indexByName } from '../../game/install/gameView';
import type { MovieAccess } from '../../formats/apt/aptIntegrity';
import type { GameViewNode } from '../archives/gameViewModel';
import type { AgentToolContext } from './agentTool';

export interface MovieFiles {
  stem: string;
  name: string;
  folder: string;
  apt: GameViewNode;
  constFile?: GameViewNode;
  dat?: GameViewNode;
  geometry: GameViewNode[];
}

const MAX_GEOMETRY_FILES = 5000;

const join = (folder: string, path: string) => (folder ? `${folder}/${path}` : path);

export const findMovieFiles = (root: GameViewNode, name: string): MovieFiles | undefined => {
  const clean = name.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.(apt|const)$/i, '');
  const node = clean.includes('/') ? findGameNode(root, `${clean}.apt`) : indexByName(root).get(`${clean.toLowerCase()}.apt`);

  if (!node?.winner) {
    return undefined;
  }

  const entryPath = node.winner.entryPath.replace(/\\/g, '/');
  const stem = entryPath.replace(/\.apt$/i, '');
  const slash = stem.lastIndexOf('/');
  const folder = slash < 0 ? '' : stem.slice(0, slash);
  const movieName = stem.slice(slash + 1);
  const beside = (extension: string) => {
    const found = findGameNode(root, `${stem}.${extension}`);

    return found?.winner ? found : undefined;
  };
  const geometryFolder = findGameNode(root, join(folder, `${movieName}_geometry`));
  const geometry = [...(geometryFolder?.children?.values() ?? [])].filter((child) => child.winner).slice(0, MAX_GEOMETRY_FILES);

  return { stem, name: movieName, folder, apt: node, constFile: beside('const'), dat: beside('dat'), geometry };
};

export const createGameMovieAccess = (
  context: Pick<AgentToolContext, 'readGameFile'>,
  root: GameViewNode,
  files: MovieFiles,
  apt: Uint8Array,
  own: ReadonlyMap<string, Uint8Array>,
  kept: Map<string, Promise<Uint8Array | undefined>> = new Map(),
): MovieAccess => ({
  name: files.name,
  apt,
  read: (relative) => {
    const key = relative.toLowerCase();
    const written = own.get(key);

    if (written) {
      return Promise.resolve(written);
    }

    let read = kept.get(key);

    if (!read) {
      const node = findGameNode(root, join(files.folder, relative));

      read = node?.winner ? context.readGameFile(node.winner.ref) : Promise.resolve(undefined);
      kept.set(key, read);
    }
    return read;
  },
  list: async (relative) => {
    const node = findGameNode(root, join(files.folder, relative));

    return node?.children ? [...node.children.values()].filter((child) => child.winner).map((child) => child.name) : undefined;
  },
});
