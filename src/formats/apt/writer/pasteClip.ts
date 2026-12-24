import { readClipSource } from '../aptClip';
import type { AptClip } from '../aptClip';
import { getTexturePath, isSizedDat, parseDat, writeDat } from '../aptGeometry';
import type { DatLocation } from '../aptGeometry';
import { AptReader, PLACE_FLAGS, parseAptMovie, parseConst, parseFrames } from '../aptMovie';
import { decodeTimeline } from '../aptTimeline';
import type { AptMovie, Character, ConstItem, FrameItem } from '../aptMovie';
import { applyAptEdit } from './applyAptEdit';
import type { AptImage } from './aptImage';
import { findDepthAbove, moveClipDepth } from './applyInstanceEdit';
import { addFrameItem, getTimelineFields } from './frameItems';
import { encodePlaceSpec } from './placeObjectWords';
import { createBlockRelocator } from './relocateBlock';
import { decodeWindows1252 } from '../../../core/windows1252';
import { l10n } from '../../../core/l10n';

export interface PasteTarget {
  image: AptImage;
  movieOffset: number;
  name: string;
  consts: ConstItem[];
  read(path: string): Promise<Uint8Array | undefined>;
  isSource: boolean;
}

export interface Pasted {
  depths: number[];
  files: Map<string, Uint8Array>;
  addedConsts: ConstItem[];
  notes: string[];
  ids: Map<number, number>;
}

export interface PasteOptions {
  ids?: ReadonlyMap<number, number>;
  keepsExport?: (character: number) => boolean;
}

const RECORD_LENGTHS: Partial<Record<Character['type'], number>> = {
  shape: 28,
  editText: 60,
  font: 20,
  button: 60,
  sprite: 20,
  image: 12,
  morph: 16,
  text: 56,
};

const ITEM_LENGTHS: Partial<Record<FrameItem['type'], number>> = {
  action: 8,
  frameLabel: 16,
  placeObject: 64,
  removeObject: 8,
  backgroundColor: 8,
  initAction: 12,
};

const OFFSET_STEP = 10;

const findTgaSize = (bytes: Uint8Array): [number, number] | undefined =>
  bytes.length >= 18 ? [bytes[12] | (bytes[13] << 8), bytes[14] | (bytes[15] << 8)] : undefined;

const hasSameCharacters = (movie: AptMovie, source: AptMovie, clip: AptClip) =>
  clip.characters.every((id) => {
    const now = movie.characters[id];

    return now?.offset === source.characters[id].offset && now.type === source.characters[id].type;
  });

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const readMovie = ({ image, movieOffset }: PasteTarget): AptMovie => parseAptMovie(image.bytes, movieOffset);

const holds = (bytes: Uint8Array, movie: AptMovie, from: number, sought: number, seen = new Set<number>()): boolean => {
  if (from === sought) {
    return true;
  }

  const character = movie.characters[from];

  if (seen.has(from) || (character?.type !== 'sprite' && character?.type !== 'button')) {
    return false;
  }
  seen.add(from);

  const inside =
    character.type === 'button'
      ? character.records.map((record) => record.character)
      : parseFrames(new AptReader(bytes), character.frameCount, character.framesOffset).flatMap(({ items }) =>
          items.flatMap((item) => (item.type === 'placeObject' && item.character !== undefined ? [item.character] : [])),
        );

  return inside.some((id) => holds(bytes, movie, id, sought, seen));
};

const addEmptySlot = ({ image }: PasteTarget, movie: number): number => {
  const id = image.u32(movie + 20);
  const table = image.growArray(movie + 24, id, 1);

  image.setU32(table + id * 4, 0);
  image.setU32(movie + 20, id + 1);
  return id;
};

const assignIds = (
  target: PasteTarget,
  clip: AptClip,
  source: AptMovie,
  timeline: number,
  notes: string[],
  preset: ReadonlyMap<number, number>,
) => {
  const ids = new Map(preset);
  const copied: number[] = [];

  for (const id of clip.characters) {
    const character = source.characters[id];

    if (preset.has(id)) {
      continue;
    }

    if (character.type !== 'placeholder') {
      copied.push(id);
      continue;
    }

    const entry = source.imports.find((each) => each.character === id);
    const movie = readMovie(target);

    if (!entry) {
      continue;
    }
    if (sameName(entry.movie, target.name)) {
      const own = movie.exports.find((each) => sameName(each.name, entry.name));

      if (own) {
        if (timeline && holds(target.image.bytes, movie, own.character, timeline)) {
          throw new Error(l10n.t('A sprite cannot be pasted into itself'));
        }
        ids.set(id, own.character);
      } else {
        notes.push(l10n.t('{0} exports no {1}, so what showed it stays empty', target.name, entry.name));
      }
      continue;
    }

    const there = movie.imports.find((each) => sameName(each.movie, entry.movie) && sameName(each.name, entry.name));

    ids.set(
      id,
      there?.character ??
        applyAptEdit(target.image, target.movieOffset, { kind: 'addImport', movie: entry.movie, name: entry.name }).character!,
    );
  }

  const record = readMovie(target).record;
  const first = record.characterCount;

  target.image.growArray(record.offset + 24, first, copied.length);
  copied.forEach((id, index) => ids.set(id, first + index));
  target.image.setU32(record.offset + 20, first + copied.length);
  return { ids, copied };
};

export const pasteClip = async (
  target: PasteTarget,
  clip: AptClip,
  timeline: number,
  frame: number,
  { ids: preset = new Map(), keepsExport = () => true }: PasteOptions = {},
): Promise<Pasted> => {
  const { image } = target;
  const { movie: source, consts } = readClipSource(clip);
  const reader = new AptReader(clip.apt);
  const notes: string[] = [];
  const targetConsts = [...target.consts];
  const relocate = createBlockRelocator({ apt: clip.apt, consts, image, targetConsts });
  const before = readMovie(target);
  const files = new Map<string, Uint8Array>();
  const sourceDatBytes = clip.files.get(`${clip.name}.dat`);
  const sourceDat = parseDat(sourceDatBytes ? decodeWindows1252(sourceDatBytes) : '');
  const datBytes = await target.read(`${target.name}.dat`);
  const datText = datBytes ? decodeWindows1252(datBytes) : '';
  const dat = parseDat(datText);
  const isSized = dat.size ? isSizedDat(dat, datText) : isSizedDat(sourceDat, sourceDatBytes ? decodeWindows1252(sourceDatBytes) : '');
  const geometries = new Set(before.characters.flatMap((each) => (each.type === 'shape' ? [each.geometry] : [])));
  const texturePaths = new Set([...dat].map(([id, place]) => getTexturePath(target.name, id, place)));
  const pages = new Map<string, number>();
  const { countAt, pointerAt } = getTimelineFields(before, timeline);
  const states = decodeTimeline(image.bytes, parseFrames(new AptReader(image.bytes), image.u32(countAt), image.u32(pointerAt)));
  const display = states[frame]?.display;

  if (!display) {
    throw new Error(`#${timeline} has no frame ${frame}`);
  }

  const reuses = target.isSource && hasSameCharacters(before, source, clip);

  if (reuses && clip.characters.includes(timeline)) {
    throw new Error(l10n.t('A sprite cannot be pasted into itself'));
  }

  const { ids, copied } = reuses ? { ids: new Map<number, number>(), copied: [] } : assignIds(target, clip, source, timeline, notes, preset);
  const isTaken = ([x, y]: [number, number]) =>
    [...display.values()].some((slot) => slot.translate[0] === x && slot.translate[1] === y);
  let shift = 0;

  while (clip.instances.some(({ translate: [x, y] }) => isTaken([x + shift, y + shift]))) {
    shift += OFFSET_STEP;
  }
  const map = (id: number): number => {
    if (reuses || !id) {
      return id;
    }

    let to = ids.get(id);

    if (to === undefined) {
      to = addEmptySlot(target, before.record.offset);
      ids.set(id, to);
    }
    return to;
  };

  const copyString = (pointerAt: number, from: number) => {
    const pointer = reader.u32(from);

    image.setU32(pointerAt, pointer ? image.appendString(reader.cstr(pointer)) : 0);
  };
  const copyBytes = (from: number, length: number) => image.appendBytes(clip.apt.slice(from, from + length));

  const items = new Map<number, number>();

  const copyItem = (item: FrameItem): number => {
    let at = items.get(item.offset);

    if (at !== undefined) {
      return at;
    }
    at = copyBytes(item.offset, ITEM_LENGTHS[item.type]!);
    items.set(item.offset, at);
    if (item.type === 'action') {
      image.setU32(at + 4, relocate(item.block));
    } else if (item.type === 'initAction') {
      image.setU32(at + 4, map(item.sprite));
      image.setU32(at + 8, relocate(item.block));
    } else if (item.type === 'frameLabel') {
      copyString(at + 4, item.offset + 4);
    } else if (item.type === 'placeObject') {
      if (item.character !== undefined) {
        image.setU32(at + 12, map(item.character));
      }
      if (item.flags & PLACE_FLAGS.hasName) {
        copyString(at + 52, item.offset + 52);
      } else {
        image.setU32(at + 52, 0);
      }
      image.setU32(at + 60, item.clipActions ? copyClipActions(reader.u32(item.offset + 60)) : 0);
    }
    return at;
  };

  const copyClipActions = (list: number): number => {
    const count = reader.u32(list);
    const from = reader.u32(list + 4);
    const array = copyBytes(from, count * 12);

    for (let index = 0; index < count; index++) {
      image.setU32(array + index * 12 + 8, relocate(reader.u32(from + index * 12 + 8)));
    }
    return image.appendWords([count, array]);
  };

  for (const id of copied) {
    const character = source.characters[id];
    const length = RECORD_LENGTHS[character.type];
    const to = map(id);

    if (!length) {
      throw new Error(l10n.t('Character #{0} is of a kind that cannot be copied', id));
    }

    const at = copyBytes(character.offset, length);

    image.setU32(image.u32(before.record.offset + 24) + to * 4, at);
    switch (character.type) {
      case 'shape': {
        let geometry = to;

        while (geometries.has(geometry)) {
          geometry++;
        }
        geometries.add(geometry);
        image.setU32(at + 24, geometry);

        const ru = clip.files.get(`${clip.name}_geometry/${character.geometry}.ru`);

        if (ru) {
          const text = decodeWindows1252(ru).replace(
            /^(\s*s\s+tc:(?:[^:\r\n]*:){4})(\d+)/gm,
            (_, head: string, image: string) => `${head}${map(Number(image))}`,
          );

          files.set(`${target.name}_geometry/${geometry}.ru`, Uint8Array.from(text, (c) => c.charCodeAt(0)));
        }
        break;
      }
      case 'image': {
        image.setU32(at + 8, to);

        const location = sourceDat.get(character.texture);
        const path = location && getTexturePath(clip.name, character.texture, location);
        const pixels = path ? clip.files.get(path) : undefined;

        if (!location || !path || !pixels) {
          notes.push(l10n.t('No picture was found for image #{0}', id));
          break;
        }

        const shared = location.kind === 'atlas' ? pages.get(path) : undefined;

        if (shared !== undefined) {
          dat.set(to, { kind: 'atlas', page: shared });
          break;
        }

        let number = to;

        while (texturePaths.has(getTexturePath(target.name, number, { kind: 'atlas', page: number })) || (await target.read(getTexturePath(target.name, number, { kind: 'atlas', page: number })))) {
          number++;
        }

        let place: DatLocation = { kind: 'atlas', page: number };

        if (location.kind === 'standalone' && number === to) {
          const size = isSized ? (location.textureSize ?? findTgaSize(pixels)) : undefined;

          place = { kind: 'standalone', rect: location.rect, ...(size && { textureSize: size }) };
        } else {
          pages.set(path, number);
        }
        dat.set(to, place);
        files.set(getTexturePath(target.name, to, place), pixels);
        texturePaths.add(getTexturePath(target.name, to, place));
        break;
      }
      case 'editText':
        image.setU32(at + 24, map(character.font));
        copyString(at + 52, character.offset + 52);
        copyString(at + 56, character.offset + 56);
        break;
      case 'font':
        copyString(at + 8, character.offset + 8);
        image.setU32(at + 16, copyBytes(reader.u32(character.offset + 16), character.glyphs.length * 4));
        break;
      case 'button': {
        const vertices = reader.u32(character.offset + 32);
        const records = copyBytes(reader.u32(character.offset + 48), character.records.length * 68);

        image.setU32(at + 36, copyBytes(reader.u32(character.offset + 36), vertices * 8));
        image.setU32(at + 40, copyBytes(reader.u32(character.offset + 40), character.hitTriangles * 6));
        character.records.forEach((record, index) => image.setU32(records + index * 68 + 4, map(record.character)));
        image.setU32(at + 48, records);

        const actions = copyBytes(reader.u32(character.offset + 56), character.actions.length * 8);

        character.actions.forEach((action, index) => image.setU32(actions + index * 8 + 4, relocate(action.block)));
        image.setU32(at + 56, actions);
        break;
      }
      case 'sprite': {
        const frames = parseFrames(new AptReader(clip.apt), character.frameCount, character.framesOffset);
        const words = frames.flatMap(({ items: list }) => {
          const kept = list.filter((item) => ITEM_LENGTHS[item.type]);

          if (kept.length < list.length) {
            notes.push(l10n.t('Frame items of an unknown kind in #{0} were left out', id));
          }

          const pointers = kept.map(copyItem);

          return [pointers.length, pointers.length ? image.appendWords(pointers) : 0];
        });

        image.setU32(at + 12, image.appendWords(words));
        break;
      }
      case 'morph':
        image.setU32(at + 8, map(character.startShape));
        image.setU32(at + 12, map(character.endShape));
        break;
      case 'text': {
        const from = reader.u32(character.offset + 52);
        const records = copyBytes(from, character.records.length * 56);

        character.records.forEach((record, index) => {
          image.setU32(records + index * 56, map(record.font));
          image.setU32(records + index * 56 + 52, copyBytes(reader.u32(from + index * 56 + 52), record.glyphs.length * 8));
        });
        image.setU32(at + 52, records);
        break;
      }
      default:
        break;
    }
  }

  if (dat.size && [...files.keys()].some((path) => path.startsWith('art/'))) {
    files.set(`${target.name}.dat`, Uint8Array.from(writeDat(dat), (c) => c.charCodeAt(0)));
  }

  for (const { items: list } of source.frames) {
    for (const item of list) {
      if (item.type === 'initAction' && copied.includes(item.sprite)) {
        const at = copyItem(item);

        addFrameItem(image, readMovie(target), 0, 0, [8, image.u32(at + 4), image.u32(at + 8)]);
      }
    }
  }

  for (const entry of source.exports) {
    if (!copied.includes(entry.character) || !keepsExport(entry.character)) {
      continue;
    }

    const there = readMovie(target).exports.find((each) => sameName(each.name, entry.name));

    if (!there) {
      applyAptEdit(image, target.movieOffset, { kind: 'addExport', name: entry.name, character: map(entry.character) });
    } else if (there.character !== map(entry.character)) {
      notes.push(l10n.t('{0} already exports something else as {1}, which scripts attaching that name get', target.name, entry.name));
    }
  }

  const first = findDepthAbove(states);
  const depths = new Map(clip.instances.map((each, index) => [each.depth, first + index]));

  for (const instance of clip.instances) {
    const depth = depths.get(instance.depth)!;
    const clipActions = instance.clipActions ? copyClipActions(instance.clipActions) : undefined;

    addFrameItem(
      image,
      readMovie(target),
      timeline,
      frame,
      encodePlaceSpec(image, {
        move: false,
        depth,
        character: map(instance.character),
        matrix: instance.matrix,
        translate: [instance.translate[0] + shift, instance.translate[1] + shift],
        colorTransform: instance.colorTransform,
        colorAdd: instance.colorAdd,
        ratio: instance.ratio,
        name: instance.name,
        clipDepth: moveClipDepth(instance, instance.depth, depths),
        clipActions,
      }),
    );
  }

  return { depths: [...depths.values()], files, addedConsts: targetConsts.slice(target.consts.length), notes, ids };
};

export const pasteBlock = (
  target: Pick<PasteTarget, 'image' | 'consts'>,
  source: Pick<AptClip, 'apt' | 'constBytes'>,
  block: number,
): { start: number; addedConsts: ConstItem[] } => {
  const consts = [...target.consts];
  const relocate = createBlockRelocator({
    apt: source.apt,
    consts: parseConst(source.constBytes).items,
    image: target.image,
    targetConsts: consts,
  });
  const start = relocate(block);

  return { start, addedConsts: consts.slice(target.consts.length) };
};
