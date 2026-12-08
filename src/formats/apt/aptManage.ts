import type { RuRun } from './aptGeometry';
import type { AptMovie, Frame } from './aptMovie';
import { l10n } from '../../core/l10n';

export const findReferencesTo = (
  movie: AptMovie,
  spriteFrames: Record<number, Frame[]>,
  shapes: Record<number, RuRun[]>,
  id: number,
): string[] => {
  const found: string[] = [];
  const timelines: [number, Frame[]][] = [
    [0, movie.frames],
    ...Object.entries(spriteFrames).map(
      ([owner, frames]): [number, Frame[]] => [Number(owner), frames],
    ),
  ];

  for (const [owner, frames] of timelines) {
    frames.forEach((frame, index) => {
      for (const item of frame.items) {
        if (item.type === 'placeObject' && item.character === id) {
          found.push(l10n.t('frame {0} of #{1} places it at @{2}', index, owner, item.depth));
        }
        if (item.type === 'initAction' && item.sprite === id) {
          found.push(l10n.t('frame {0} of #{1} initialises it', index, owner));
        }
      }
    });
  }
  for (const character of movie.characters) {
    if (character.type === 'button') {
      character.records.forEach((record, index) => {
        if (record.character === id) {
          found.push(`#${character.id} shows it in record ${index}`);
        }
      });
    }
    if (character.type === 'editText' && character.font === id) {
      found.push(`#${character.id} uses it as its font`);
    }
  }
  for (const [shape, runs] of Object.entries(shapes)) {
    if (
      runs.some(
        (run) => run.style.kind === 'texture' && run.style.character === id,
      )
    ) {
      found.push(`#${shape} samples it as a texture`);
    }
  }
  for (const entry of movie.exports) {
    if (entry.character === id) {
      found.push(l10n.t('it is exported as "{0}"', entry.name));
    }
  }
  for (const entry of movie.imports) {
    if (entry.character === id) {
      found.push(l10n.t('the import {0}:{1} fills it', entry.movie, entry.name));
    }
  }
  return found;
};
