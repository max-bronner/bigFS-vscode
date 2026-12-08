import { printMovieText } from '../printer';
import type { MovieText } from '../textModel';
import { TextSaveError } from './textSaveError';
import { l10n } from '../../../../core/l10n';

const comparable = (movie: MovieText): string =>
  printMovieText(movie).replace(/ flags=0x[0-9a-f]+$/gm, '');

const lineOf = (movie: MovieText, printed: string | undefined): number => {
  const id = /^character (\d+)/.exec(printed ?? '')?.[1];

  return id !== undefined ? (movie.characters[Number(id)]?.line ?? 0) : 0;
};

export const checkSavedText = (after: MovieText, result: MovieText): void => {
  const wanted = comparable(after).split('\n');
  const made = comparable(result).split('\n');
  const differs = wanted.findIndex((line, index) => line !== made[index]);

  if (differs >= 0 || made.length !== wanted.length) {
    const index = differs >= 0 ? differs : wanted.length;

    throw new TextSaveError(
      l10n.t('The movie cannot be made to read "{0}"; saving it gives "{1}"', wanted[index] ?? '', made[index] ?? ''),
      lineOf(after, wanted[index]),
    );
  }
};
