import { parseConst } from '../aptMovie';
import type { ConstItemChange } from './aptEdit';
import { AptImage } from './aptImage';
import { l10n } from '../../../core/l10n';

export const changeConstItem = (
  bytes: Uint8Array,
  change: ConstItemChange,
): Uint8Array => {
  const parsed = parseConst(bytes);

  if (
    !Number.isInteger(change.index) ||
    change.index < 0 ||
    change.index >= parsed.items.length
  ) {
    throw new Error(l10n.t('The .const has no item {0}', change.index));
  }

  const image = new AptImage(bytes);
  const at = parsed.itemsOffset + change.index * 8;

  if (typeof change.value === 'string') {
    image.setU32(at + 4, image.appendString(change.value));
    image.setU32(at, 1);
  } else {
    if (!Number.isInteger(change.value)) {
      throw new Error(l10n.t('A .const number is a whole 32-bit word'));
    }
    image.setU32(at + 4, change.value);
    image.setU32(at, 4);
  }

  return image.bytes;
};
