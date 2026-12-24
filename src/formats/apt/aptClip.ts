import { createDecodeBudget, decodeBlock } from './aptBytecode';
import type { AptFunction, AptInstruction } from './aptBytecode';
import { getTexturePath, parseDat, parseRu } from './aptGeometry';
import { AptReader, parseAptMovie, parseConst, parseFrames } from './aptMovie';
import type { AptMovie, Character, ConstItem, FrameItem } from './aptMovie';
import { decodeTimeline } from './aptTimeline';
import type { Slot } from './aptTimeline';
import { decodeWindows1252 } from '../../core/windows1252';
import { l10n } from '../../core/l10n';

export interface ClipSource {
  name: string;
  apt: Uint8Array;
  constBytes: Uint8Array;
}

export interface ClipInstance extends Slot {
  depth: number;
}

export interface AptClip extends ClipSource {
  instances: ClipInstance[];
  characters: number[];
  files: Map<string, Uint8Array>;
}

export const readClipSource = ({ apt, constBytes }: ClipSource): { movie: AptMovie; consts: ConstItem[] } => {
  const { movieOffset, items } = parseConst(constBytes);

  return { movie: parseAptMovie(apt, movieOffset), consts: items };
};

const framesOf = (apt: Uint8Array, movie: AptMovie, id: number) => {
  const character = movie.characters[id];

  return character?.type === 'sprite' ? parseFrames(new AptReader(apt), character.frameCount, character.framesOffset) : [];
};

const listBlockStrings = (code: AptInstruction[], consts: ConstItem[], into: Set<string>): void => {
  for (const { name, operand } of code) {
    if (typeof operand === 'string') {
      into.add(operand);
    } else if (Array.isArray(operand) && (name === 'ConstantPool' || name === 'PushData')) {
      for (const index of operand as number[]) {
        const value = consts[index]?.value;

        if (typeof value === 'string') {
          into.add(value);
        }
      }
    } else if (operand && typeof operand === 'object' && 'body' in operand) {
      listBlockStrings((operand as AptFunction).body, consts, into);
    }
  }
};

const blocksOfItems = (items: FrameItem[]): number[] =>
  items.flatMap((item) =>
    item.type === 'action' || item.type === 'initAction'
      ? [item.block]
      : item.type === 'placeObject'
        ? (item.clipActions ?? []).map((clip) => clip.block)
        : [],
  );

export const listNeededCharacters = async (
  source: ClipSource,
  roots: number[],
  read: (path: string) => Promise<Uint8Array | undefined>,
  { followNames = true }: { followNames?: boolean } = {},
): Promise<number[]> => {
  const { movie, consts } = readClipSource(source);
  const budget = createDecodeBudget(source.apt);
  const found = new Set<number>();
  const queue = [...roots];

  while (queue.length) {
    const id = queue.pop()!;
    const character: Character | undefined = movie.characters[id];

    if (!character || found.has(id) || character.type === 'movie') {
      continue;
    }
    found.add(id);

    const blocks: number[] = [];

    switch (character.type) {
      case 'sprite':
        for (const { items } of framesOf(source.apt, movie, id)) {
          for (const item of items) {
            if (item.type === 'placeObject' && item.character !== undefined) {
              queue.push(item.character);
            } else if (item.type === 'initAction') {
              queue.push(item.sprite);
            }
          }
          blocks.push(...blocksOfItems(items));
        }
        break;
      case 'button':
        queue.push(...character.records.map((record) => record.character));
        blocks.push(...character.actions.map((action) => action.block));
        break;
      case 'editText':
        queue.push(character.font);
        break;
      case 'text':
        queue.push(...character.records.map((record) => record.font));
        break;
      case 'morph':
        queue.push(character.startShape, character.endShape);
        break;
      case 'shape': {
        const ru = await read(`${source.name}_geometry/${character.geometry}.ru`);

        for (const run of ru ? parseRu(decodeWindows1252(ru)) : []) {
          if (run.style.kind === 'texture') {
            queue.push(run.style.character);
          }
        }
        break;
      }
      default:
        break;
    }

    for (const { items } of movie.frames) {
      blocks.push(...items.flatMap((item) => (item.type === 'initAction' && item.sprite === id ? [item.block] : [])));
    }

    if (followNames && movie.exports.length && blocks.length) {
      const names = new Set<string>();

      for (const block of blocks) {
        try {
          listBlockStrings(decodeBlock(source.apt, block, budget), consts, names);
        } catch {
        }
      }
      queue.push(...movie.exports.filter((each) => names.has(each.name)).map((each) => each.character));
    }
  }
  return [...found].sort((a, b) => a - b);
};

export const listInstances = (source: ClipSource, timeline: number, frame: number, depths: number[]): ClipInstance[] => {
  const { movie } = readClipSource(source);
  const frames = timeline ? framesOf(source.apt, movie, timeline) : movie.frames;
  const display = decodeTimeline(source.apt, frames.slice(0, frame + 1))[frame]?.display;

  return [...new Set(depths)]
    .sort((a, b) => a - b)
    .map((depth) => {
      const slot = display?.get(depth);

      if (!slot) {
        throw new Error(l10n.t('Nothing is at depth {0} on frame {1}', depth, frame));
      }
      return { ...slot, depth };
    });
};

export const collectCharacters = async (
  source: ClipSource,
  roots: number[],
  read: (path: string) => Promise<Uint8Array | undefined>,
  options?: { followNames?: boolean },
): Promise<AptClip> => {
  const characters = await listNeededCharacters(source, roots, read, options);
  const { movie } = readClipSource(source);
  const files = new Map<string, Uint8Array>();
  const keep = async (path: string) => {
    const bytes = await read(path);

    if (bytes) {
      files.set(path, bytes);
    }
    return bytes;
  };
  const datBytes = await keep(`${source.name}.dat`);
  const dat = parseDat(datBytes ? decodeWindows1252(datBytes) : '');

  for (const id of characters) {
    const character = movie.characters[id];

    if (character.type === 'shape') {
      await keep(`${source.name}_geometry/${character.geometry}.ru`);
    } else if (character.type === 'image') {
      const location = dat.get(character.texture);

      if (location) {
        await keep(getTexturePath(source.name, character.texture, location));
      }
    }
  }
  return { ...source, instances: [], characters, files };
};

export const collectClip = async (
  source: ClipSource,
  timeline: number,
  frame: number,
  depths: number[],
  read: (path: string) => Promise<Uint8Array | undefined>,
): Promise<AptClip> => {
  const instances = listInstances(source, timeline, frame, depths);
  const clip = await collectCharacters(source, instances.map((each) => each.character), read);

  return { ...clip, instances };
};
