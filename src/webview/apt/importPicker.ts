import { openPicker } from './picker';
import type { Picker } from './picker';
import { send } from './send';
import { getVsCodeApi } from '../shared/vscodeApi';
import type { FromPage } from './protocol';
import { movie } from './state';
import { toMovieKey } from './resolve';
import type { Character } from '../../formats/apt/aptMovie';
import { TYPE_NAMES } from './typeNames';
import { l10n } from '../../core/l10n';

const vscode = getVsCodeApi<FromPage>();

export interface ExportEntry {
  name: string;
  kind: Character['type'];
}

let movies: string[] | undefined;
let exports: { movie: string; entries: ExportEntry[] } | undefined;
let chosen: string | undefined;
let picker: Picker | undefined;

const matches = (text: string, query: string) => text.toLowerCase().includes(query.toLowerCase());

const pickExport = (from: string) => {
  chosen = from;
  exports = undefined;
  vscode.postMessage({ kind: 'movieExports', name: from });
  picker = openPicker({
    placeholder: l10n.t('Import which name from {0}?', from),
    empty: () => (exports ? l10n.t('{0} exports nothing that matches', from) : l10n.t('Reading {0}…', from)),
    rows: (query) =>
      (exports?.movie === from ? exports.entries : [])
        .filter((each) => matches(each.name, query))
        .map((each) => ({
          title: each.name,
          detail: movie().imports.some(
            (entry) => toMovieKey(entry.movie) === toMovieKey(from) && entry.name === each.name,
          )
            ? l10n.t('{0} · already imported', TYPE_NAMES[each.kind])
            : TYPE_NAMES[each.kind],
          pick: () => send({ kind: 'addImport', movie: from, name: each.name }),
        })),
  });
};

export const pickMovie = (placeholder: string, pick: (name: string) => void): void => {
  movies = undefined;
  vscode.postMessage({ kind: 'movieList' });
  picker = openPicker({
    placeholder,
    empty: () => (movies ? l10n.t('No movie matches') : l10n.t('Looking for movies…')),
    rows: (query) =>
      (movies ?? [])
        .filter((each) => toMovieKey(each) !== toMovieKey(movie().name) && matches(each, query))
        .map((each) => ({ title: each, pick: () => pick(each) })),
  });
};

export const openImportPicker = (): void => pickMovie(l10n.t('Import from which movie?'), pickExport);

export const movieListArrived = (names: string[]): void => {
  movies = names;
  picker?.update();
};

export const movieExportsArrived = (name: string, entries: ExportEntry[]): void => {
  if (name === chosen) {
    exports = { movie: name, entries };
    picker?.update();
  }
};
