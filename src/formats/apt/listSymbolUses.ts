import { parseAptMovie, parseSpriteFrames } from './aptMovie';
import type { AptExport, AptImport, Character, Frame, FrameItem } from './aptMovie';

export interface SymbolSource {
  characters: Character[];
  exports: AptExport[];
  frames: Frame[];
  spriteFrames: Record<number, Frame[]>;
}

export const readSymbolSource = (apt: Uint8Array, movieOffset: number): SymbolSource & { imports: AptImport[] } => {
  const movie = parseAptMovie(apt, movieOffset);

  return {
    characters: movie.characters,
    imports: movie.imports,
    exports: movie.exports,
    frames: movie.frames,
    spriteFrames: Object.fromEntries(
      movie.characters.flatMap((character, id) => (character?.type === 'sprite' ? [[id, parseSpriteFrames(apt, character)]] : [])),
    ),
  };
};

export interface SymbolUse {
  owner: number;
  ownerName: string;
  kind: 'placement' | 'button';
  frame: number;
  depth: number;
  name?: string;
}

type Place = Extract<FrameItem, { type: 'placeObject' }>;

const listTimelines = (movie: SymbolSource): [number, Frame[]][] => [
  [0, movie.frames],
  ...Object.entries(movie.spriteFrames).map(([id, frames]): [number, Frame[]] => [Number(id), frames]),
];

const forEachPlacement = (frames: Frame[], visit: (item: Place, character: number, frame: number) => void): void => {
  const atDepth = new Map<number, number>();

  frames.forEach(({ items }, frame) => {
    for (const item of items) {
      if (item.type === 'removeObject') {
        atDepth.delete(item.depth);
      } else if (item.type === 'placeObject' && item.character !== undefined) {
        if (!(item.flags & 1) || atDepth.get(item.depth) !== item.character) {
          visit(item, item.character, frame);
        }
        atDepth.set(item.depth, item.character);
      }
    }
  });
};

export const nameSymbol = (movie: SymbolSource, id: number): string => {
  let placed: string | undefined;

  for (const [, frames] of listTimelines(movie)) {
    forEachPlacement(frames, (item, character) => {
      placed ??= character === id ? item.name : undefined;
    });
  }
  return movie.exports.find((each) => each.character === id)?.name ?? placed ?? `#${id}`;
};

export const listSymbolUses = (movie: SymbolSource, id: number): SymbolUse[] => {
  const uses: SymbolUse[] = [];
  const nameOf = (owner: number) => (owner ? nameSymbol(movie, owner) : '');

  for (const [owner, frames] of listTimelines(movie)) {
    forEachPlacement(frames, (item, character, frame) => {
      if (character === id) {
        uses.push({ owner, ownerName: nameOf(owner), kind: 'placement', frame, depth: item.depth, name: item.name });
      }
    });
  }
  movie.characters.forEach((character, owner) => {
    if (character.type === 'button') {
      const record = character.records.find((each) => each.character === id);

      if (record) {
        uses.push({ owner, ownerName: nameOf(owner), kind: 'button', frame: 0, depth: record.depth });
      }
    }
  });
  return uses;
};

export const findSymbolSteps = (movie: SymbolSource, target: number): { key: string; frame: number }[] | undefined => {
  const queue: { id: number; steps: { key: string; frame: number }[] }[] = [{ id: 0, steps: [] }];
  const seen = new Set<number>();

  for (let at = 0; at < queue.length; at++) {
    const { id, steps } = queue[at];

    if (id === target) {
      return steps;
    }
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);

    const character = movie.characters[id];

    if (character?.type === 'button') {
      queue.push(...character.records.filter((record) => record.flags & 1).map((record) => ({ id: record.character, steps: [...steps, { key: `b${record.depth}`, frame: 0 }] })));
    } else {
      forEachPlacement(id ? (movie.spriteFrames[id] ?? []) : movie.frames, (item, child, frame) => queue.push({ id: child, steps: [...steps, { key: String(item.depth), frame }] }));
    }
  }
  return undefined;
};

export const findScriptSymbol = (movie: SymbolSource, block: number): number | undefined => {
  for (const [owner, frames] of listTimelines(movie)) {
    for (const item of frames.flatMap(({ items }) => items)) {
      if (item.type === 'initAction' && item.block === block) {
        return item.sprite;
      }
      if (item.type === 'action' && item.block === block) {
        return owner || undefined;
      }
    }
  }

  const button = movie.characters.findIndex((each) => each.type === 'button' && each.actions.some((action) => action.block === block));

  return button < 0 ? undefined : button;
};
