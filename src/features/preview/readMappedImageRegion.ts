import type { ArchiveModel } from '../../services/archives/archiveModel';
import { describeFileLocation } from '../../services/archives/describeFileLocation';
import { isEditable } from '../../services/ini/archiveText';
import {
  locateMappedImageBlock,
  readMappedImageBlock,
} from '../../formats/mappedImage/mappedImageEdit';
import { getMappedPixelRect } from '../../formats/mappedImage/mappedRegion';
import { isRotated } from '../../formats/mappedImage/mappedImage';
import type { TextureRegion } from '../../webview/preview/protocol';
import { getMappedImageRegionId } from './mappedImageRegionId';
import type { MappedImageSource } from './mappedImageRegionId';
import { l10n } from '../../core/l10n';

export const readMappedImageRegion = (
  archives: ArchiveModel,
  source: MappedImageSource,
  lines: readonly string[],
  decoded: readonly [number, number],
): TextureRegion | undefined => {
  const header = locateMappedImageBlock(lines, source.name, source.line);
  const block =
    header === undefined ? undefined : readMappedImageBlock(lines, header);

  if (!block) {
    return undefined;
  }

  const { image } = block;
  const pixels = getMappedPixelRect(image, decoded);
  const editable = isEditable(archives, source.uri);

  return {
    id: getMappedImageRegionId(source),
    label: image.name,
    group: 'MappedImage',
    rect: pixels
      ? [pixels.left, pixels.top, pixels.right, pixels.bottom]
      : [0, 0, decoded[0], decoded[1]],
    rotated: isRotated(image),
    editable,
    note:
      [
        pixels
          ? ''
          : l10n.t('No Coords: this covers the whole texture. Drag to give it some.'),
        editable
          ? ''
          : l10n.t('In a read-only archive: override the INI file in a folder to edit it.'),
      ]
        .filter((each) => each)
        .join(' ') || undefined,
    source: { uri: source.uri.toString(), line: header as number },
    location: describeFileLocation(archives, source.uri),
  };
};
