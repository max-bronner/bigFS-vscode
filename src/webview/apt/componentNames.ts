import type { AptMovie } from '../../formats/apt/aptMovie';
import { TYPE_NAMES } from './typeNames';
import type { Instance } from './instance';
import type { PageMovie } from './protocol';
import { l10n } from '../../core/l10n';

const placedNames = new WeakMap<AptMovie, Map<number, string[]>>();

export const getPlacedNames = (movie: PageMovie): Map<number, string[]> => {
  let names = placedNames.get(movie);

  if (!names) {
    const found = new Map<number, Set<string>>();

    for (const frames of [movie.frames, ...Object.values(movie.spriteFrames)]) {
      const atDepth = new Map<number, number>();

      for (const frame of frames) {
        for (const item of frame.items) {
          if (item.type !== 'placeObject') {
            continue;
          }

          const character = item.character ?? atDepth.get(item.depth);

          if (character !== undefined) {
            atDepth.set(item.depth, character);
            if (item.name) {
              found.set(character, (found.get(character) ?? new Set()).add(item.name));
            }
          }
        }
      }
    }
    names = new Map([...found].map(([id, set]) => [id, [...set]]));
    placedNames.set(movie, names);
  }
  return names;
};

export const getLinkName = (movie: PageMovie, id: number): string | undefined =>
  movie.exports.find((each) => each.character === id)?.name ??
  movie.imports.find((each) => each.character === id)?.name;

export const getComponentName = (movie: PageMovie, id: number): string => {
  const character = movie.characters[id];

  if (!character) {
    return `#${id}`;
  }
  if (character.type === 'movie') {
    return movie.name;
  }

  const link = getLinkName(movie, id);
  const own =
    character.type === 'editText'
      ? character.variable || character.text
      : character.type === 'font'
        ? character.name
        : undefined;

  return link ?? (own || getPlacedNames(movie).get(id)?.[0] || `${TYPE_NAMES[character.type]} ${id}`);
};

export const getInstanceName = (instance: Instance): string =>
  instance.name ??
  (instance.character
    ? instance.id < 0
      ? l10n.t('Empty clip')
      : getComponentName(instance.movie, instance.id)
    : (instance.missing ?? l10n.t({ message: 'Import', comment: 'an APT import' })));

export const describeOrigin = (instance: Instance, shown: PageMovie): string => {
  const { character } = instance;

  if (!character) {
    return l10n.t('{0} · not found', instance.missing ?? '');
  }

  const kind = TYPE_NAMES[character.type];
  const exported = instance.id >= 0 ? getLinkName(instance.movie, instance.id) : undefined;
  const component = exported && exported !== instance.name ? `${kind} ${exported}` : kind;

  return instance.movie === shown ? component : l10n.t('{0} · from {1}', component, instance.movie.name);
};
