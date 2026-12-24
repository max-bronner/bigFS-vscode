import { decodeBlock } from './aptBytecode';
import { getTexturePath, parseDat, parseRu } from './aptGeometry';
import type { DatLocation } from './aptGeometry';
import { collectTextKeys, getTextKey, getTextLabel, isTextKeyMissing } from './aptText';
import { parseAptMovie, parseConst, parseSpriteFrames } from './aptMovie';
import type { AptMovie, Character, ConstFile, Frame } from './aptMovie';
import { describeError } from '../../core/errors';
import { decodeWindows1252 } from '../../core/windows1252';
import { l10n } from '../../core/l10n';

export type Severity = 'error' | 'warning' | 'info';

export interface Problem {
  severity: Severity;
  message: string;
  character?: number;
  file?: string;
  textKey?: string;
}

export interface MovieAccess {
  name: string;
  apt: Uint8Array;
  read(relative: string): Promise<Uint8Array | undefined>;
  list(relative: string): Promise<string[] | undefined>;
  findText?(label: string): string | undefined;
}

export const readTgaSize = (
  bytes: Uint8Array,
): { width: number; height: number } | undefined =>
  bytes.length >= 18 && [1, 2, 3, 9, 10, 11].includes(bytes[2])
    ? {
        width: bytes[12] | (bytes[13] << 8),
        height: bytes[14] | (bytes[15] << 8),
      }
    : undefined;

const describe = (character: Character) => `#${character.id} ${character.type}`;

export const checkMovie = async (access: MovieAccess): Promise<Problem[]> => {
  const problems: Problem[] = [];
  const report = (
    severity: Severity,
    message: string,
    extra: Partial<Problem> = {},
  ) => problems.push({ severity, message, ...extra });
  const { name, apt } = access;
  const constName = `${name}.const`;
  const constBytes = await access.read(constName);
  let constFile: ConstFile;
  let movie: AptMovie;

  if (!constBytes) {
    report('error', l10n.t('{0} is missing: the movie cannot be loaded', constName), {
      file: constName,
    });
    return problems;
  }
  try {
    constFile = parseConst(constBytes);
    movie = parseAptMovie(apt, constFile.movieOffset);
  } catch (error) {
    report(
      'error',
      l10n.t('The movie does not parse: {0}', describeError(error)),
    );
    return problems;
  }

  const { characters } = movie;
  const isKind = (id: number | undefined, ...kinds: Character['type'][]) =>
    id !== undefined && kinds.includes(characters[id]?.type);
  const imported = new Set(movie.imports.map((entry) => entry.character));
  const datName = `${name}.dat`;
  const datBytes = await access.read(datName);
  let dat = new Map<number, DatLocation>();

  if (!datBytes) {
    if (characters.some((character) => character.type === 'image')) {
      report('error', l10n.t('{0} is missing: no image can find its texture', datName), {
        file: datName,
      });
    }
  } else {
    try {
      dat = parseDat(decodeWindows1252(datBytes));
    } catch (error) {
      report(
        'error',
        `${datName}: ${describeError(error)}`,
        { file: datName },
      );
    }
  }

  const checkBlock = (block: number, where: string, character?: number) => {
    try {
      decodeBlock(apt, block);
    } catch (error) {
      report(
        'error',
        l10n.t('The script {0} does not decode: {1}', where, describeError(error)),
        { character },
      );
    }
  };
  const checkFrames = (frames: Frame[], owner: Character) => {
    frames.forEach((frame, index) => {
      for (const item of frame.items) {
        const where = l10n.t('in frame {0} of {1}', index, describe(owner));

        if (item.type === 'action' || item.type === 'initAction') {
          checkBlock(item.block, where, owner.id);
        } else if (item.type === 'placeObject') {
          if (item.character !== undefined && !characters[item.character]) {
            report(
              'error',
              l10n.t('{0} places #{1}, which does not exist', where, item.character),
              { character: owner.id },
            );
          }
          item.clipActions?.forEach((clip) =>
            checkBlock(clip.block, l10n.t('{0} on @{1}', where, item.depth), owner.id),
          );
        }
      }
    });
  };

  const { findText } = access;
  const reportedTexts = new Set<string>();
  const checkText = (field: Extract<Character, { type: 'editText' }>) => {
    const key = getTextKey(field.text ?? '');

    if (!key || !findText || !isTextKeyMissing(key, findText)) {
      return;
    }
    reportedTexts.add(key.toLowerCase());
    report(
      field.variable ? 'info' : 'warning',
      l10n.t('{0} shows {1}, and no string table has {2}', describe(field), key, getTextLabel(key)),
      { character: field.id, textKey: key },
    );
  };

  checkFrames(movie.frames, characters[0]);

  const usedGeometry = new Set<string>();
  const usedTextures = new Set<string>();
  const usedDat = new Set<number>();

  for (const character of characters) {
    switch (character.type) {
      case 'sprite':
        try {
          checkFrames(parseSpriteFrames(apt, character), character);
        } catch (error) {
          report(
            'error',
            l10n.t('The timeline of {0} does not parse: {1}', describe(character), describeError(error)),
            { character: character.id },
          );
        }
        break;
      case 'shape': {
        const file = `${name}_geometry/${character.geometry}.ru`;
        const bytes = await access.read(file);

        usedGeometry.add(`${character.geometry}.ru`);
        if (!bytes) {
          report(
            'error',
            l10n.t('{0}: its geometry {1} is missing', describe(character), file),
            { character: character.id, file },
          );
          break;
        }
        try {
          for (const run of parseRu(decodeWindows1252(bytes))) {
            if (
              run.style.kind === 'texture' &&
              !isKind(run.style.character, 'image') &&
              !imported.has(run.style.character)
            ) {
              report(
                'error',
                l10n.t('{0}: {1} samples #{2}, which is not an image', describe(character), file, run.style.character),
                { character: character.id, file },
              );
            }
          }
        } catch (error) {
          report(
            'error',
            `${file}: ${describeError(error)}`,
            { character: character.id, file },
          );
        }
        break;
      }
      case 'image': {
        const location = dat.get(character.texture);

        usedDat.add(character.texture);
        if (character.texture !== character.id) {
          report(
            'info',
            l10n.t('{0} names texture {1}; the shipped movies always name their own id', describe(character), character.texture),
            { character: character.id },
          );
        }
        if (!location) {
          if (datBytes) {
            report(
              'error',
              l10n.t('{0}: {1} has no line for texture {2}', describe(character), datName, character.texture),
              { character: character.id, file: datName },
            );
          }
          break;
        }

        const file = getTexturePath(name, character.texture, location);
        const bytes = await access.read(file);
        const size = bytes && readTgaSize(bytes);

        usedTextures.add(file.toLowerCase());
        if (!bytes) {
          report(
            'error',
            l10n.t('{0}: its texture {1} is missing', describe(character), file),
            { character: character.id, file },
          );
        } else if (!size) {
          report('error', l10n.t('{0}: {1} is not a TGA', describe(character), file), {
            character: character.id,
            file,
          });
        } else if (location.kind === 'standalone') {
          const [left, top, right, bottom] = location.rect;

          if (
            left < 0 ||
            top < 0 ||
            right > size.width ||
            bottom > size.height ||
            right <= left ||
            bottom <= top
          ) {
            report(
              'warning',
              l10n.t('{0}: the box {1} is not inside the {2}×{3} {4}', describe(character), location.rect.join(' '), size.width, size.height, file),
              { character: character.id, file },
            );
          }
        }
        break;
      }
      case 'button':
        for (const record of character.records) {
          if (!characters[record.character]) {
            report(
              'error',
              l10n.t('{0} shows #{1}, which does not exist', describe(character), record.character),
              { character: character.id },
            );
          }
        }
        character.actions.forEach((action) =>
          checkBlock(action.block, l10n.t('of {0}', describe(character)), character.id),
        );
        break;
      case 'editText':
        if (!isKind(character.font, 'font', 'placeholder')) {
          report(
            'info',
            l10n.t('{0} uses font #{1}, which is not a font', describe(character), character.font),
            { character: character.id },
          );
        }
        checkText(character);
        break;
    }
  }

  for (const key of collectTextKeys(constFile.items.map((item) => item.value))) {
    if (findText && !reportedTexts.has(key.toLowerCase()) && isTextKeyMissing(key, findText)) {
      report('info', l10n.t('A script names the text {0}, and no string table has {1}', key, getTextLabel(key)), { textKey: key });
    }
  }

  for (const entry of movie.exports) {
    if (!characters[entry.character]) {
      report(
        'error',
        l10n.t('The export "{0}" names #{1}, which does not exist', entry.name, entry.character),
      );
    }
  }
  for (const entry of movie.imports) {
    if (!isKind(entry.character, 'placeholder')) {
      report(
        'error',
        l10n.t('The import {0}:{1} fills #{2}, which is not an import slot', entry.movie, entry.name, entry.character),
        { character: entry.character },
      );
    }
  }
  for (const id of dat.keys()) {
    if (!usedDat.has(id)) {
      report(
        'warning',
        l10n.t('{0} has a line for texture {1}, which no image uses', datName, id),
        { file: datName },
      );
    }
  }

  for (const file of (await access.list(`${name}_geometry`)) ?? []) {
    if (/\.ru$/i.test(file) && !usedGeometry.has(file.toLowerCase())) {
      report('warning', l10n.t('{0}_geometry/{1} belongs to no shape', name, file), {
        file: `${name}_geometry/${file}`,
      });
    }
  }

  const prefix = `apt_${name.toLowerCase()}_`;

  for (const file of (await access.list('art/textures')) ?? []) {
    const path = `art/textures/${file}`;

    if (
      file.toLowerCase().startsWith(prefix) &&
      /^\d+\.\w+$/.test(file.slice(prefix.length)) &&
      !usedTextures.has(path.toLowerCase())
    ) {
      report('warning', l10n.t('{0} is used by no image', path), { file: path });
    }
  }

  return problems;
};
