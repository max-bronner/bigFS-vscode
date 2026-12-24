import type { Character, Frame } from '../../formats/apt/aptMovie';
import { getComponentName } from './componentNames';
import { getPlacedNames } from './componentNames';
import { TYPE_NAMES } from './typeNames';
import { getFrames } from './timeline';
import { resolve } from './resolve';
import type { PageMovie } from './protocol';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

export interface Step {
  key: string;
  frame: number;
}

export interface Target {
  chain: Step[];
  frame?: number;
}

export type FindKind = 'instance' | 'component' | 'label' | 'text' | 'script';

export interface FindItem {
  kind: FindKind;
  title: string;
  detail: string;
  search: string;
  target?: Target;
  character?: number;
  block?: number;
}

export interface BlockSite {
  label: string;
  target: Target;
}

export interface MovieIndex {
  items: FindItem[];
  blocks: Map<number, BlockSite>;
}

const MAX_TIMELINES = 5000;

interface Node {
  movie: PageMovie;
  id: number;
  chain: Step[];
  where: string;
}

const item = (kind: FindKind, title: string, detail: string, extra: string, rest: Partial<FindItem>): FindItem => ({
  kind,
  title,
  detail,
  search: `${title} ${detail} ${extra}`.toLowerCase(),
  ...rest,
});

export const buildMovieIndex = (
  root: PageMovie,
  localise: (text: string) => string = (text) => text,
): MovieIndex => {
  const items: FindItem[] = [];
  const blocks = new Map<number, BlockSite>();
  const seen = new Set<string>();
  const reached = new Map<string, Target>();
  const queue: Node[] = [{ movie: root, id: 0, chain: [], where: root.name }];
  const keyOf = (movie: PageMovie, id: number) => `${movie.name}#${id}`;

  const addBlock = (movie: PageMovie, block: number, label: string, target: Target) => {
    if (movie === root && !blocks.has(block)) {
      blocks.set(block, { label, target });
    }
  };

  const addCharacter = (movie: PageMovie, id: number, character: Character, chain: Step[], where: string) => {
    const key = keyOf(movie, id);

    if (reached.has(key)) {
      return;
    }
    reached.set(key, { chain });
    if (character.type === 'editText') {
      const shown = character.text ? localise(character.text) : '';
      const title = shown || character.variable || getComponentName(movie, id);

      items.push(
        item('text', title, where, `${character.text ?? ''} ${character.variable ?? ''} ${(getPlacedNames(movie).get(id) ?? []).join(' ')}`, {
          target: { chain },
        }),
      );
    }
    if (character.type === 'button') {
      character.actions.forEach((action) =>
        addBlock(movie, action.block, l10n.t('{0} (button)', getComponentName(movie, id)), { chain }),
      );
    }
  };

  while (queue.length && seen.size < MAX_TIMELINES) {
    const { movie, id, chain, where } = queue.shift()!;
    const key = keyOf(movie, id);
    const character = movie.characters[id];

    if (seen.has(key) || !character) {
      continue;
    }
    seen.add(key);

    const frames: Frame[] = getFrames(movie, character);
    const enqueue = (placedId: number, step: Step, name: string | undefined) => {
      const found = resolve(movie, placedId);

      if (!found) {
        return;
      }

      const next = [...chain, step];
      const childName = name ?? getComponentName(movie, placedId);
      const inside = `${where} › ${childName}`;

      addCharacter(found.movie, found.id, found.character, next, where);
      if (found.character.type === 'sprite') {
        queue.push({ movie: found.movie, id: found.id, chain: next, where: inside });
      } else if (found.character.type === 'button') {
        for (const record of found.character.records) {
          if (record.flags & 1) {
            const child = resolve(found.movie, record.character);

            if (child) {
              const childStep = [...next, { key: `b${record.depth}`, frame: 0 }];

              addCharacter(child.movie, child.id, child.character, childStep, inside);
              if (child.character.type === 'sprite') {
                queue.push({ movie: child.movie, id: child.id, chain: childStep, where: inside });
              }
            }
          }
        }
      }
    };
    const atDepth = new Map<number, number>();
    const named = new Set<string>();

    frames.forEach((frame, index) => {
      for (const each of frame.items) {
        if (each.type === 'removeObject') {
          atDepth.delete(each.depth);
        } else if (each.type === 'frameLabel') {
          items.push(item('label', each.label, l10n.t('{0} · frame {1}', where, index), '', { target: { chain, frame: index } }));
        } else if (each.type === 'action') {
          addBlock(movie, each.block, l10n.t('{0} · frame {1}', where, index), { chain, frame: index });
        } else if (each.type === 'initAction') {
          addBlock(movie, each.block, l10n.t('{0} · frame {1}', where, index), { chain, frame: index });
        } else if (each.type === 'placeObject') {
          const placed = each.character ?? atDepth.get(each.depth);

          if (placed === undefined) {
            continue;
          }

          const isNew = atDepth.get(each.depth) !== placed;
          const step = { key: String(each.depth), frame: index };

          atDepth.set(each.depth, placed);
          if (isNew) {
            enqueue(placed, step, each.name);
          }
          if (each.name && !named.has(`${each.depth}:${each.name}`)) {
            named.add(`${each.depth}:${each.name}`);

            const component = resolve(movie, placed);

            items.push(
              item(
                'instance',
                each.name,
                `${component ? TYPE_NAMES[component.character.type] + ' ' + getComponentName(component.movie, component.id) : ''} · ${where}`,
                '',
                { target: { chain: [...chain, step] } },
              ),
            );
          }
          each.clipActions?.forEach((clip) =>
            addBlock(movie, clip.block, l10n.t('{0} (clip)', each.name ?? getComponentName(movie, placed)), {
              chain: [...chain, step],
            }),
          );
        }
      }
    });
  }

  root.characters.forEach((character, id) => {
    if (!['sprite', 'button', 'editText', 'placeholder', 'image', 'shape'].includes(character.type)) {
      return;
    }

    const found = resolve(root, id);
    const link = root.exports.some((each) => each.character === id) || character.type === 'placeholder';
    const names = getPlacedNames(root).get(id) ?? [];

    if (!link && !['sprite', 'button'].includes(character.type) && !names.length) {
      return;
    }

    const at = found && reached.get(keyOf(found.movie, found.id));
    const count = names.length;

    items.push(
      item(
        'component',
        getComponentName(root, id),
        `${TYPE_NAMES[found?.character.type ?? character.type]} #${id}` +
          (found && found.movie !== root ? l10n.t(' · from {0}', found.movie.name) : '') +
          (count ? ` · ${formatCount(count, l10n.t('name'), l10n.t('names'))}` : ''),
        names.join(' '),
        at ? { target: at, character: id } : { character: id },
      ),
    );
  });
  return { items, blocks };
};
