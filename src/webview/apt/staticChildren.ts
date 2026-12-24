import { HIT, DOWN, OVER, UP } from './buttonState';
import type { PageMovie } from './protocol';
import { getFrames } from './timeline';

export interface StaticChild {
  key: string;
  id: number;
  name?: string;
  frame?: number;
  state?: number;
  states?: number;
}

const found = new WeakMap<PageMovie, Map<number, StaticChild[]>>();

const readChildren = (movie: PageMovie, id: number): StaticChild[] => {
  const character = movie.characters[id];

  if (character?.type === 'button') {
    const byKey = new Map<string, StaticChild>();

    for (const record of [...character.records].sort((a, b) => a.depth - b.depth)) {
      const key = `b${record.depth}`;
      const at = `${key}~${record.character}`;
      const states = (byKey.get(at)?.states ?? 0) | record.flags;

      byKey.set(at, {
        key,
        id: record.character,
        states,
        state: [UP, OVER, DOWN].find((each) => states & each && !(states === HIT)),
      });
    }
    return [...byKey.values()];
  }
  if (character?.type !== 'sprite' && character?.type !== 'movie') {
    return [];
  }

  const children = new Map<string, StaticChild>();
  const atDepth = new Map<number, number>();

  getFrames(movie, character).forEach((frame, index) => {
    for (const item of frame.items) {
      if (item.type === 'removeObject') {
        atDepth.delete(item.depth);
      } else if (item.type === 'placeObject') {
        const placed = item.character ?? atDepth.get(item.depth);

        if (placed === undefined) {
          continue;
        }
        atDepth.set(item.depth, placed);

        const at = `${item.depth}~${placed}`;
        const before = children.get(at);

        if (!before) {
          children.set(at, { key: String(item.depth), id: placed, name: item.name, frame: index });
        } else {
          before.name ??= item.name;
        }
      }
    }
  });
  return [...children.values()].sort((a, b) => Number(a.key) - Number(b.key));
};

export const listStaticChildren = (movie: PageMovie, id: number): StaticChild[] => {
  let byId = found.get(movie);

  if (!byId) {
    byId = new Map();
    found.set(movie, byId);
  }

  let children = byId.get(id);

  if (!children) {
    children = readChildren(movie, id);
    byId.set(id, children);
  }
  return children;
};
