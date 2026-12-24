import type * as vscode from 'vscode';
import type { AptImport, Character } from '../../formats/apt/aptMovie';
import { listSymbolUses, readSymbolSource } from '../../formats/apt/listSymbolUses';
import type { SymbolUse } from '../../formats/apt/listSymbolUses';
import type { AptDocument } from './aptDocument';
import type { AptLibrary } from './aptLibrary';
import { toMovieKey } from './aptLibrary';
import type { SymbolImporter } from '../../webview/apt/protocol';

export interface MovieExport {
  name: string;
  kind: Character['type'];
}

interface Links {
  imports: AptImport[];
  exports: MovieExport[];
  uses: Record<number, SymbolUse[]>;
}

export interface AptMovieCatalogueHost {
  library: AptLibrary;
  findDocument(key: string): AptDocument | undefined;
  load(uri: vscode.Uri): Promise<AptDocument>;
}

export interface AptMovieCatalogue {
  listMovies(from: vscode.Uri): Promise<string[]>;
  listExports(name: string, from: vscode.Uri): Promise<MovieExport[]>;
  findImporters(movie: string, name: string, from: vscode.Uri): Promise<SymbolImporter[]>;
  forget(): void;
}

const BATCH = 16;

export const createAptMovieCatalogue = ({
  library,
  findDocument,
  load,
}: AptMovieCatalogueHost): AptMovieCatalogue => {
  const read = new Map<string, Promise<Links | undefined>>();

  const readLinks = (document: AptDocument): Links => {
    const movie = readSymbolSource(document.image.bytes, document.constFile.movieOffset);

    return {
      uses: Object.fromEntries(movie.imports.map((each) => [each.character, listSymbolUses(movie, each.character)])),
      imports: movie.imports,
      exports: movie.exports.map((each) => ({ name: each.name, kind: movie.characters[each.character]?.type ?? 'unknown' })),
    };
  };

  const getLinks = async (name: string, from: vscode.Uri): Promise<Links | undefined> => {
    const location = await library.locate(name, from);

    if (!location) {
      return undefined;
    }

    const key = location.uri.toString();
    const open = findDocument(key);

    try {
      if (open) {
        return readLinks(open);
      }
    } catch {
      return undefined;
    }

    let links = read.get(key);

    if (!links) {
      links = load(location.uri).then(readLinks).catch(() => undefined);
      read.set(key, links);
    }
    return links;
  };

  return {
    listMovies: (from) => library.listNames(from),

    async listExports(name, from) {
      return (await getLinks(name, from))?.exports ?? [];
    },

    async findImporters(movie, name, from) {
      const names = await library.listNames(from);
      const found: SymbolImporter[] = [];
      const wanted = name.toLowerCase();

      for (let at = 0; at < names.length; at += BATCH) {
        const batch = names.slice(at, at + BATCH);
        const links = await Promise.all(batch.map((each) => getLinks(each, from)));

        batch.forEach((each, index) => {
          const entry = links[index]?.imports.find(
            (one) => toMovieKey(one.movie) === toMovieKey(movie) && one.name.toLowerCase() === wanted,
          );

          if (entry) {
            found.push({ movie: each, character: entry.character, uses: links[index]!.uses[entry.character] ?? [] });
          }
        });
      }
      return found;
    },

    forget() {
      read.clear();
    },
  };
};
