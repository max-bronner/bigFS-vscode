import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import { l10n } from '../../core/l10n';
import type { PictureSource, PlaceAt } from '../../webview/apt/protocol';
import type { AptDocument } from './aptDocument';
import type { RecordChange } from './aptDocumentEdits';

const isWhole = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

export const checkPlaceAt = (at: PlaceAt): void => {
  const numbers = [...(at?.matrix ?? []), ...(at?.translate ?? [])];

  if (!isWhole(at?.timeline) || !isWhole(at.frame) || !isWhole(at.depth) || numbers.length !== 6 || !numbers.every(Number.isFinite)) {
    throw new Error(l10n.t('The placement is not well formed'));
  }
};

export const placeCharacter = (document: AptDocument, at: PlaceAt, character: number): void => {
  applyAptEdit(document.image, document.constFile.movieOffset, {
    kind: 'placeObject',
    timeline: at.timeline,
    frame: at.frame,
    depth: at.depth,
    character,
    matrix: at.matrix,
    translate: at.translate,
  });
};

export const addPicture = (record: RecordChange, document: AptDocument, picture: PictureSource, at: PlaceAt): Promise<number> => {
  checkPlaceAt(at);

  return record(document, l10n.t('add image'), async () => {
    const image =
      'pixels' in picture ? await document.addTexture(picture.width, picture.height, new Uint8Array(picture.pixels)) : picture.image;
    const shape = document.addPictureShape(image, 'pixels' in picture ? [0, 0, picture.width, picture.height] : picture.box);

    placeCharacter(document, at, shape);
    return shape;
  });
};
