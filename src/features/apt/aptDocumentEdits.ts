import { parseAptMovie } from '../../formats/apt/aptMovie';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import type { AptEdit, EditResult } from '../../formats/apt/writer/aptEdit';
import { addBlock, replaceBlock } from '../../formats/apt/aptScript';
import { findReferencesTo } from '../../formats/apt/aptManage';
import {
  getTexturePath,
  parseDat,
  writeDat,
} from '../../formats/apt/aptGeometry';
import {
  listRemovalFiles,
  writeBoxRu,
} from '../../formats/apt/aptCharacterFiles';
import type { FromPage } from '../../webview/apt/protocol';
import { decodeWindows1252 } from '../../core/windows1252';
import type { AptDocument } from './aptDocument';
import { l10n } from '../../core/l10n';

export type ScriptSite = Extract<FromPage, { kind: 'addScript' }>['to'];

export type RecordChange = <T>(
  document: AptDocument,
  label: string,
  change: () => Promise<T>,
) => Promise<T>;

export const applyEdit = async (
  document: AptDocument,
  edit: AptEdit,
): Promise<EditResult> => {
  const before = document.snapshot();
  const source =
    edit.kind === 'duplicateCharacter'
      ? parseAptMovie(before.apt, document.constFile.movieOffset).characters[
          edit.id
        ]
      : undefined;
  const result = applyAptEdit(
    document.image,
    document.constFile.movieOffset,
    edit,
  );

  if (
    edit.kind === 'addCharacter' &&
    edit.type === 'shape' &&
    result.character !== undefined
  ) {
    document.files.set(
      `${document.name}_geometry/${result.character}.ru`,
      writeBoxRu([0, 0, 100, 100]),
    );
  }

  if (source?.type === 'shape' && result.character !== undefined) {
    const geometry = await document.readBeside(
      `${document.name}_geometry/${source.geometry}.ru`,
    );

    if (geometry) {
      document.files.set(
        `${document.name}_geometry/${result.character}.ru`,
        geometry,
      );
    }
  }

  if (source?.type === 'image' && result.character !== undefined) {
    await copyPicture(document, source.texture, result.character);
  }

  return result;
};

const copyPicture = async (
  document: AptDocument,
  texture: number,
  id: number,
): Promise<void> => {
  const datName = `${document.name}.dat`;
  const datBytes = await document.readBeside(datName);
  const dat = parseDat(datBytes ? decodeWindows1252(datBytes) : '');
  const location = dat.get(texture);

  if (!location) {
    applyAptEdit(document.image, document.constFile.movieOffset, {
      kind: 'character',
      id,
      change: { field: 'texture', value: texture },
    });
    return;
  }

  if (location.kind === 'standalone') {
    const pixels = await document.readBeside(
      getTexturePath(document.name, texture, location),
    );

    if (pixels) {
      document.files.set(getTexturePath(document.name, id, location), pixels);
    }
  }
  dat.set(id, location);
  document.files.set(
    datName,
    Uint8Array.from(writeDat(dat), (c) => c.charCodeAt(0)),
  );
};

export const editDocument = (
  record: RecordChange,
  document: AptDocument,
  edit: AptEdit,
): Promise<EditResult> =>
  record(document, edit.kind, () => applyEdit(document, edit));

export const editScript = (
  record: RecordChange,
  document: AptDocument,
  block: number,
  text: string,
): Promise<number> =>
  record(document, 'script', async () => {
    const { start, added } = replaceBlock(
      document.image,
      document.constFile.movieOffset,
      block,
      text,
      document.constFile.items,
    );

    document.addConstItems(added);

    return start;
  });

export const addScript = (
  record: RecordChange,
  document: AptDocument,
  site: ScriptSite,
): Promise<number> =>
  record(document, l10n.t('add script'), async () => {
    const { start, added } = addBlock(
      document.image,
      '',
      document.constFile.items,
    );
    const edit: AptEdit =
      site.kind === 'frame'
        ? {
            kind: 'addFrameScript',
            timeline: site.timeline,
            frame: site.frame,
            block: start,
          }
        : site.kind === 'button'
          ? {
              kind: 'addButtonAction',
              id: site.id,
              condition: site.condition,
              block: start,
            }
          : {
              kind: 'addClipAction',
              offset: site.offset,
              events: site.events,
              block: start,
            };

    applyAptEdit(document.image, document.constFile.movieOffset, edit);
    document.addConstItems(added);
    return start;
  });

export const removeCharacter = async (
  record: RecordChange,
  document: AptDocument,
  id: number,
): Promise<void> => {
  await record(document, l10n.t('remove character'), async () => {
    const { movie } = await document.build();
    const references = findReferencesTo(
      movie,
      movie.spriteFrames,
      movie.shapes,
      id,
    );
    const character = movie.characters[id];

    if (references.length) {
      throw new Error(
        l10n.t(
          '#{0} is still used: {1}',
          id,
          `${references.slice(0, 5).join('; ')}${references.length > 5 ? '…' : ''}`,
        ),
      );
    }

    applyAptEdit(document.image, document.constFile.movieOffset, {
      kind: 'removeCharacter',
      id,
    });

    if (character) {
      const datBytes =
        character.type === 'image'
          ? await document.readBeside(`${document.name}.dat`)
          : undefined;

      listRemovalFiles(
        document.name,
        character,
        movie.characters,
        parseDat(datBytes ? decodeWindows1252(datBytes) : ''),
      ).forEach((bytes, path) => document.files.set(path, bytes));
    }
  });
};
