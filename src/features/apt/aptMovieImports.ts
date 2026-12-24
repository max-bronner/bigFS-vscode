import type * as vscode from 'vscode';
import type {
  PageMovie,
  TexturePixels,
  ToPage,
} from '../../webview/apt/protocol';
import { collectTextKeys, resolveAptText } from '../../formats/apt/aptText';
import type { AptInstruction } from '../../formats/apt/aptBytecode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import type { GameLanguage } from '../../services/ini/gameLanguage';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import type { AptDocument, BuiltMovie } from './aptDocument';
import type { AptLibrary, MovieLocation } from './aptLibrary';
import { toMovieKey } from './aptLibrary';
import { describeError } from '../../core/errors';
import { readEngineAnswers } from './aptEngineAnswers';
import type { PreviewSettingsStore } from '../../platform/webview/createPreviewSettingsStore';
import { l10n } from '../../core/l10n';

const listCodeStrings = (code: readonly AptInstruction[]): string[] =>
  code.flatMap(({ operand }) => {
    if (typeof operand === 'string') {
      return [operand];
    }
    if (Array.isArray(operand)) {
      return operand.filter((item): item is string => typeof item === 'string');
    }
    return operand && typeof operand === 'object'
      ? listCodeStrings(operand.body)
      : [];
  });

export interface AptGameServices {
  gameLanguage: GameLanguage;
  index: SageIniIndex;
  archives: ArchiveModel;
  gameView: GameViewModel;
  documents: SageIniDocuments;
  state: vscode.Memento;
  settings: PreviewSettingsStore;
}

type MovieMessage = Extract<ToPage, { kind: 'movie' }>;
type MovieLoadedMessage = Extract<ToPage, { kind: 'movieLoaded' }>;

interface ImportWalk {
  movies: Map<string, PageMovie>;
  library: Record<string, PageMovie>;
  textures: Record<string, TexturePixels>;
  unresolved: string[];
  origins: Record<string, string>;
  sentTextures: Set<string>;
  sentMovies: Map<string, string>;
  from: vscode.Uri;
  pending?: ReadonlyMap<string, readonly { name: string; character: number }[]>;
  status?: (text: string) => void;
}

interface FetchedMovie {
  location: MovieLocation;
  stamp: string;
  page: PageMovie;
  textures: Record<string, TexturePixels>;
}

export interface MovieProgress {
  status(text: string): void;
  early(message: MovieMessage): Promise<void>;
}

const MAX_IMPORT_DEPTH = 8;
const MAX_IMPORTED_MOVIES = 64;

export interface AptMovieImportsHost {
  library: AptLibrary;
  game: AptGameServices;
  findDocument(key: string): AptDocument | undefined;
  load(uri: vscode.Uri): Promise<AptDocument>;
}

export interface AptMovieImports {
  buildMovieMessage(
    document: AptDocument,
    sentTextures: Set<string>,
    sentMovies: Map<string, string>,
    progress?: MovieProgress,
  ): Promise<MovieMessage>;
  buildLoadedMovieMessage(
    name: string,
    sentTextures: Set<string>,
    sentMovies: Map<string, string>,
    from: vscode.Uri,
  ): Promise<MovieLoadedMessage>;
  forget(): void;
}

export const createAptMovieImports = ({
  library,
  game,
  findDocument,
  load,
}: AptMovieImportsHost): AptMovieImports => {
  const loaded = new Map<string, Promise<AptDocument | undefined>>();

  const built = new Map<string, { stamp: string; movie: Promise<BuiltMovie> }>();

  const sentPages = new WeakMap<Map<string, string>, Map<string, PageMovie>>();

  let generation = 0;

  const getImportedMovie = (
    location: MovieLocation,
  ): Promise<AptDocument | undefined> => {
    const key = location.uri.toString();
    const open = findDocument(key);

    if (open) {
      return Promise.resolve(open);
    }

    let movie = loaded.get(key);

    if (!movie) {
      movie = load(location.uri).catch(() => undefined);
      loaded.set(key, movie);
    }
    return movie;
  };

  const createWalk = (
    sentTextures: Set<string>,
    sentMovies: Map<string, string>,
    from: vscode.Uri,
  ): ImportWalk => ({
    movies: new Map(),
    library: {},
    textures: {},
    unresolved: [],
    origins: {},
    sentTextures,
    sentMovies,
    from,
  });

  const takeUnsentTextures = (
    walk: ImportWalk,
    all: Record<string, TexturePixels>,
  ): void => {
    for (const [key, texture] of Object.entries(all)) {
      if (!walk.sentTextures.has(key)) {
        walk.textures[key] = texture;
        walk.sentTextures.add(key);
      }
    }
  };

  const buildImported = async (
    location: MovieLocation,
    source: AptDocument,
  ): Promise<FetchedMovie> => {
    const stamp = `${location.uri.toString()}#${source.version}#${generation}`;
    let entry = built.get(location.uri.toString());

    if (entry?.stamp !== stamp) {
      entry = { stamp, movie: source.build() };
      built.set(location.uri.toString(), entry);
    }

    const { movie, textures } = await entry.movie;

    return {
      location,
      stamp,
      page: { ...movie, origin: location.origin },
      textures,
    };
  };

  const readImported = async (
    name: string,
    from: vscode.Uri,
  ): Promise<FetchedMovie | undefined> => {
    const location = await library.locate(name, from);
    const source = location && (await getImportedMovie(location));

    return location && source ? buildImported(location, source) : undefined;
  };

  const takeMovie = (
    walk: ImportWalk,
    key: string,
    fetched: FetchedMovie,
  ): PageMovie => {
    const { location, textures } = fetched;
    const added = walk.pending?.get(key);
    let { page, stamp } = fetched;

    if (added) {
      page = { ...page, exports: [...page.exports, ...added] };
      stamp += JSON.stringify(added);
    }
    walk.movies.set(key, page);
    walk.origins[key] = location.origin;
    takeUnsentTextures(walk, textures);
    if (walk.sentMovies.get(key) !== stamp) {
      walk.library[key] = page;
      walk.sentMovies.set(key, stamp);
    }
    if (!sentPages.has(walk.sentMovies)) {
      sentPages.set(walk.sentMovies, new Map());
    }
    sentPages.get(walk.sentMovies)!.set(key, page);
    return page;
  };

  const followImports = async (
    walk: ImportWalk,
    queue: { movie: PageMovie; depth: number }[],
  ): Promise<number> => {
    let attempted = 0;

    while (queue.length) {
      const level = queue.splice(0);
      const wanted = new Map<string, string>();

      for (const { movie, depth } of level) {
        for (const entry of depth < MAX_IMPORT_DEPTH ? movie.imports : []) {
          const key = toMovieKey(entry.movie);

          if (!walk.movies.has(key) && !wanted.has(key)) {
            wanted.set(key, entry.movie);
          }
        }
      }

      const room = Math.max(0, MAX_IMPORTED_MOVIES + 1 - walk.movies.size);
      const reads = [...wanted].slice(0, room);

      if (reads.length) {
        walk.status?.(
          l10n.t('Reading imported movies: {0}{1}…', reads
            .slice(0, 4)
            .map(([key]) => key)
            .join(', '), reads.length > 4 ? l10n.t(' and {0} more', reads.length - 4) : ''),
        );
      }

      const fetched = new Map(
        await Promise.all(
          reads.map(
            async ([key, name]) => [key, await readImported(name, walk.from)] as const,
          ),
        ),
      );

      for (const { movie, depth } of level) {
        for (const entry of movie.imports) {
          const key = toMovieKey(entry.movie);
          const read = fetched.get(key);

          attempted++;

          if (read && !walk.movies.has(key)) {
            queue.push({ movie: takeMovie(walk, key, read), depth: depth + 1 });
          }

          const target = walk.movies.get(key);

          if (
            !target?.exports.some(
              (each) => each.name.toLowerCase() === entry.name.toLowerCase(),
            )
          ) {
            walk.unresolved.push(`${entry.movie}:${entry.name}`);
          }
        }
      }
    }
    return attempted;
  };

  const resolveTexts = async (
    movies: readonly PageMovie[],
    from: vscode.Uri,
  ): Promise<Record<string, string> | undefined> => {
    await Promise.all([game.index.whenReady(), game.gameLanguage.ensure()]);

    if (!game.index.stringCount) {
      return undefined;
    }

    const keys = collectTextKeys(
      movies.flatMap((movie) => [
        ...(movie.consts ?? []),
        ...movie.characters.flatMap((character) =>
          character.type === 'editText' ? [character.text] : [],
        ),
        ...Object.values(movie.code ?? {}).flatMap(listCodeStrings),
      ]),
    );

    return Object.fromEntries(
      keys.map((key) => [
        key.toLowerCase(),
        resolveAptText(key, (label) => game.index.findString(label, from)?.text),
      ]),
    );
  };

  const loadedMovie = async (
    name: string,
    sentTextures: Set<string>,
    sentMovies: Map<string, string>,
    from: vscode.Uri,
  ): Promise<MovieLoadedMessage> => {
    const key = toMovieKey(name);
    const failed = (error: string) =>
      ({ kind: 'movieLoaded', name: key, error }) as const;

    try {
      const location = await library.locate(key, from);

      if (!location) {
        return failed(l10n.t('no install holds {0}.apt', key));
      }

      const source = await getImportedMovie(location);

      if (!source) {
        return failed(l10n.t('{0}.apt at {1} does not read', key, location.origin));
      }

      const walk = createWalk(sentTextures, sentMovies, from);
      const movie = takeMovie(
        walk,
        key,
        await buildImported(location, source),
      );

      walk.library[key] = movie;
      await followImports(walk, [{ movie, depth: 0 }]);
      return {
        kind: 'movieLoaded',
        name: key,
        library: walk.library,
        textures: walk.textures,
        unresolved: walk.unresolved,
        origins: walk.origins,
        texts: await resolveTexts([...walk.movies.values()], from),
      };
    } catch (error) {
      return failed(describeError(error));
    }
  };

  const movieMessage = async (
    document: AptDocument,
    sentTextures: Set<string>,
    sentMovies: Map<string, string>,
    progress?: MovieProgress,
  ): Promise<MovieMessage> => {
    progress?.status(l10n.t('Reading {0}…', document.name));

    const root = await document.build();
    const walk = createWalk(sentTextures, sentMovies, document.uri);
    const answers = readEngineAnswers(game.state)[toMovieKey(document.name)];
    let early: Promise<void> | undefined;

    walk.status = progress?.status;
    walk.pending = new Map(
      [...new Set(document.pendingExports.map((each) => toMovieKey(each.movie)))].map((key) => [
        key,
        document.pendingExports
          .filter((each) => toMovieKey(each.movie) === key)
          .map(({ name, character }) => ({ name, character })),
      ]),
    );
    walk.movies.set(toMovieKey(document.name), root.movie);
    takeUnsentTextures(walk, root.textures);

    if (progress && root.movie.imports.length) {
      early = progress.early({
        kind: 'movie',
        summary: root.summary,
        movie: root.movie,
        textures: walk.textures,
        library: {},
        unresolved: [],
        origins: {},
        texts: await resolveTexts([root.movie], document.uri),
        answers,
      });
      early.catch(() => undefined);
      walk.textures = {};
    }

    const attempted = await followImports(walk, [{ movie: root.movie, depth: 0 }]);

    await early;
    const { movies, library: sent, textures, unresolved, origins } = walk;

    const imports = attempted
      ? l10n.t('imports {0} of {1} resolved across {2} movies', attempted - unresolved.length, attempted, movies.size - 1) +
        (unresolved.length
          ? l10n.t(' (unresolved: {0}{1})', unresolved.slice(0, 6).join(', '), unresolved.length > 6 ? '…' : '')
          : '')
      : '';

    return {
      kind: 'movie',
      summary: [root.summary, imports].filter(Boolean).join(' · '),
      movie: root.movie,
      textures,
      library: sent,
      unresolved,
      origins,
      texts: await resolveTexts(
        [...movies.values(), ...(sentPages.get(sentMovies)?.values() ?? [])],
        document.uri,
      ),
      answers,
    };
  };

  return {
    buildMovieMessage: movieMessage,
    buildLoadedMovieMessage: loadedMovie,
    forget() {
      loaded.clear();
      built.clear();
      generation++;
    },
  };
};
