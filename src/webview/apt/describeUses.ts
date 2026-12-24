import { countUsesHere } from './componentUses';
import type { PageMovie } from './protocol';
import { toMovieKey } from './resolve';
import { getImporters } from './usedBy';
import { l10n } from '../../core/l10n';

const NAMED = 4;

export interface Uses {
  here: number;
  movies: string[];
  text: string;
}

export const describeUses = (shown: PageMovie, source: PageMovie, id: number): Uses => {
  const here = countUsesHere(shown, source, id);
  const names = source.exports.filter((each) => each.character === id).map((each) => each.name);
  const movies = [
    ...new Set(names.flatMap((name) => getImporters(source.name, name) ?? []).map((each) => each.movie)),
  ].filter((movie) => toMovieKey(movie) !== toMovieKey(shown.name));
  const listed =
    movies.slice(0, NAMED).join(', ') +
    (movies.length > NAMED ? l10n.t(' and {0} more', movies.length - NAMED) : '');
  const local = l10n.t('Used {0}× in {1}', here, shown.name);

  return { here, movies, text: movies.length ? l10n.t('{0}, also imported by {1}', local, listed) : local };
};
