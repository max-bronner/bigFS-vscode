import { parseAptMovie } from '../aptMovie';
import { applyButtonEdit } from './applyButtonEdit';
import { applyCharacterEdit } from './applyCharacterEdit';
import { applyFrameItemEdit } from './applyFrameItemEdit';
import { applyImportExportEdit } from './applyImportExportEdit';
import { applyInstanceEdit } from './applyInstanceEdit';
import { applyTextRecordEdit } from './applyTextRecordEdit';
import { applyTimelineEdit, computeEditedTimelineFrames } from './applyTimelineEdit';
import type { AptEdit, EditResult } from './aptEdit';
import type { AptImage } from './aptImage';
import { l10n } from '../../../core/l10n';

export const applyAptEdit = (
  image: AptImage,
  movieOffset: number,
  edit: AptEdit,
): EditResult => {
  const movie = parseAptMovie(image.bytes, movieOffset);

  switch (edit.kind) {
    case 'character':
    case 'movieUnknown36':
    case 'screen':
    case 'duplicateCharacter':
    case 'addCharacter':
    case 'removeCharacter':
      return applyCharacterEdit(image, movie, edit);
    case 'placement':
    case 'frameLabel':
    case 'backgroundColor':
    case 'addBackgroundColor':
    case 'initAction':
    case 'removeObjectDepth':
    case 'placeObject':
    case 'duplicateItem':
    case 'removeObject':
    case 'addFrameLabel':
    case 'removeItem':
    case 'moveItem':
    case 'addFrameScript':
    case 'addClipAction':
    case 'clipAction':
    case 'removeClipAction':
      return applyFrameItemEdit(image, movie, edit);
    case 'buttonRecord':
    case 'addButtonRecord':
    case 'moveButtonRecord':
    case 'removeButtonRecord':
    case 'addButtonAction':
    case 'buttonAction':
    case 'removeButtonAction':
    case 'buttonHitMesh':
      return applyButtonEdit(image, movie, edit);
    case 'textRecord':
    case 'addTextRecord':
    case 'removeTextRecord':
    case 'duplicateTextRecord':
      return applyTextRecordEdit(image, movie, edit);
    case 'export':
    case 'addExport':
    case 'removeExport':
    case 'import':
    case 'addImport':
    case 'removeImport':
      return applyImportExportEdit(image, movie, edit);
    case 'removeInstances':
    case 'duplicateInstances':
    case 'groupInstances':
      return applyInstanceEdit(image, movie, edit);
    case 'batch':
      for (const each of edit.edits) {
        if (each.kind === 'batch') {
          throw new Error(l10n.t('A batch cannot hold a batch'));
        }
        applyAptEdit(image, movieOffset, each);
      }
      return {};
    case 'swapDepths':
    case 'setTimeline':
    case 'addFrame':
      return applyTimelineEdit(image, movie, edit);
    case 'timeline':
    case 'timelineScript':
      return applyAptEdit(image, movieOffset, {
        kind: 'setTimeline',
        timeline: edit.timeline,
        frames: computeEditedTimelineFrames(image, movie, edit),
      });
  }
};
