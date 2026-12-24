import { listRemovalFiles, writeBoxRu } from '../../aptCharacterFiles';
import { parseDat, parseRu } from '../../aptGeometry';
import type { RuRun } from '../../aptGeometry';
import { findReferencesTo } from '../../aptManage';
import { parseAptMovie, parseConst, parseSpriteFrames } from '../../aptMovie';
import type { Frame } from '../../aptMovie';
import type { MovieText } from '../textModel';
import type { TextSave } from './saveMovieText';
import { TextSaveError } from './textSaveError';
import { decodeWindows1252 } from '../../../../core/windows1252';
import { l10n } from '../../../../core/l10n';

export const planTextSaveFiles = async (
  name: string,
  before: Uint8Array,
  saved: TextSave,
  after: MovieText,
  read: (path: string) => Promise<Uint8Array | undefined>,
): Promise<Map<string, Uint8Array>> => {
  const { movieOffset } = parseConst(saved.constBytes);
  const was = parseAptMovie(before, movieOffset).characters;
  const movie = parseAptMovie(saved.apt, movieOffset);
  const files = new Map<string, Uint8Array>();
  const readNow = async (path: string) => {
    const bytes = files.get(path) ?? (await read(path));

    return bytes?.length ? bytes : undefined;
  };
  const lineOf = (id: number) => after.characters[id]?.line ?? 0;
  const datBytes = await read(`${name}.dat`);
  const readDat = () =>
    parseDat(datBytes ? decodeWindows1252(datBytes) : '');
  const emptied = was.filter(
    (character) =>
      character.type !== 'placeholder' &&
      movie.characters[character.id].type === 'placeholder',
  );

  if (emptied.length) {
    const spriteFrames: Record<number, Frame[]> = {};
    const shapes: Record<number, RuRun[]> = {};

    for (const character of movie.characters) {
      if (character.type === 'sprite') {
        spriteFrames[character.id] = parseSpriteFrames(saved.apt, character);
      } else if (character.type === 'shape') {
        const ru = await read(`${name}_geometry/${character.geometry}.ru`);

        try {
          shapes[character.id] = ru ? parseRu(decodeWindows1252(ru)) : [];
        } catch {
        }
      }
    }

    const dat = emptied.some(({ type }) => type === 'image')
      ? readDat()
      : new Map();

    for (const character of emptied) {
      const { id } = character;
      const isFilled = movie.imports.some((each) => each.character === id);
      const references = isFilled
        ? []
        : findReferencesTo(movie, spriteFrames, shapes, id);

      if (references.length) {
        throw new TextSaveError(
          l10n.t(
            '#{0} is still used: {1}',
            id,
            `${references.slice(0, 5).join('; ')}${references.length > 5 ? '…' : ''}`,
          ),
          lineOf(id),
        );
      }
      listRemovalFiles(name, character, movie.characters, dat).forEach(
        (bytes, path) => files.set(path, bytes),
      );
    }
  }

  for (const character of movie.characters) {
    const old = was[character.id];

    if (
      character.type === 'shape' &&
      !(old?.type === 'shape' && old.geometry === character.geometry)
    ) {
      const path = `${name}_geometry/${character.geometry}.ru`;

      if (!(await readNow(path))) {
        files.set(path, writeBoxRu(character.bounds));
      }
    } else if (
      character.type === 'image' &&
      !(old?.type === 'image' && old.texture === character.texture) &&
      !readDat().has(character.texture)
    ) {
      throw new TextSaveError(
        l10n.t(
          'Image #{0} has no picture: {1}.dat has no texture {2}. Use the number of a texture the movie has, or add the image in the visual editor',
          character.id,
          name,
          character.texture,
        ),
        lineOf(character.id),
      );
    }
  }
  return files;
};
