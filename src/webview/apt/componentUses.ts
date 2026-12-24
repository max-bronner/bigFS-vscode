import type { AptMovie } from '../../formats/apt/aptMovie';
import type { PageMovie } from './protocol';
import { toMovieKey } from './resolve';

const counted = new WeakMap<AptMovie, Map<number, number>>();

export const countUses = (movie: PageMovie): Map<number, number> => {
  let uses = counted.get(movie);

  if (uses) {
    return uses;
  }
  const found = new Map<number, number>();
  const use = (id: number) => found.set(id, (found.get(id) ?? 0) + 1);

  for (const frames of [movie.frames, ...Object.values(movie.spriteFrames)]) {
    const atDepth = new Map<number, number>();

    for (const frame of frames) {
      for (const item of frame.items) {
        if (item.type === 'removeObject') {
          atDepth.delete(item.depth);
        } else if (item.type === 'placeObject' && item.character !== undefined) {
          if (!(item.flags & 1) || atDepth.get(item.depth) !== item.character) {
            use(item.character);
          }
          atDepth.set(item.depth, item.character);
        }
      }
    }
  }
  for (const character of movie.characters) {
    switch (character.type) {
      case 'button':
        new Set(character.records.map((record) => record.character)).forEach(use);
        break;
      case 'morph':
        use(character.startShape);
        use(character.endShape);
        break;
      case 'editText':
        use(character.font);
        break;
      case 'text':
        new Set(character.records.map((record) => record.font)).forEach(use);
        break;
      default:
        break;
    }
  }
  for (const runs of Object.values(movie.shapes)) {
    new Set(runs.flatMap((run) => (run.style.kind === 'texture' ? [run.style.character] : []))).forEach(use);
  }
  uses = found;
  counted.set(movie, uses);
  return uses;
};

export type AssetGroup = 'here' | 'imported' | 'unused';

export const getAssetGroup = (movie: PageMovie, id: number): AssetGroup => {
  const character = movie.characters[id];
  const isKept =
    character?.type === 'movie' ||
    movie.exports.some((each) => each.character === id) ||
    countUses(movie).has(id);

  return !isKept ? 'unused' : character?.type === 'placeholder' ? 'imported' : 'here';
};

export const countUsesHere = (shown: PageMovie, source: PageMovie, id: number): number => {
  if (source === shown) {
    return countUses(shown).get(id) ?? 0;
  }

  const names = new Set(
    source.exports.filter((each) => each.character === id).map((each) => each.name.toLowerCase()),
  );

  return shown.imports
    .filter(
      (each) =>
        toMovieKey(each.movie) === toMovieKey(source.name) && names.has(each.name.toLowerCase()),
    )
    .reduce((sum, each) => sum + (countUses(shown).get(each.character) ?? 0), 0);
};
