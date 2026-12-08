import { l10n } from '../../core/l10n';
import { decompressEar, isEarWrapped } from '../../formats/refpack/refpack';
import { encodeTga } from '../../formats/texture/textureEncode';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { decodeEditedImage, readImageShape } from './readImageShape';
import type { DecodePng, ImageShape } from './readImageShape';

export type DdsEditFormat = 'png' | 'tga' | 'dds';

export type EncodePng = (image: RgbaImage) => Uint8Array;

export interface ImageEditPlan {
  name: string;
  original: Uint8Array;
  editName: string;
  editContent: Uint8Array;
  isDds: boolean;
  shape?: ImageShape;
}

const toSafeName = (name: string) => name.replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^\.+/, '_') || '_';

export const planImageEdit = (
  name: string,
  bytes: Uint8Array,
  ddsFormat: DdsEditFormat,
  codecs: { encodePng: EncodePng; decodePng: DecodePng },
): ImageEditPlan => {
  const original = isEarWrapped(bytes) ? decompressEar(bytes) : bytes;
  const isDds = /\.dds$/i.test(name);
  let shape: ImageShape | undefined;

  try {
    shape = readImageShape(name, original, codecs.decodePng);
  } catch {
    shape = undefined;
  }
  const safeName = toSafeName(name);

  if (!isDds || ddsFormat === 'dds') {
    return { name, original, editName: safeName, editContent: original, isDds, shape };
  }
  const image = decodeEditedImage(name, original, codecs.decodePng);

  if (!image) {
    throw new Error(l10n.t('{0} is not a DDS bigFS can hand over as {1}', name, ddsFormat.toUpperCase()));
  }
  const editName = safeName.replace(/\.dds$/i, `.${ddsFormat}`);

  return { name, original, editName, editContent: ddsFormat === 'png' ? codecs.encodePng(image) : encodeTga(image, true), isDds, shape };
};
