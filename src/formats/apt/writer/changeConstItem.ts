import { TYPED_CONST_CODES, isTypedConst, toTypedConst } from '../aptConstant';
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
  const current = parsed.items[change.index];
  let { value } = change;

  if (
    typeof value === 'number' &&
    current.kind === 'typed' &&
    !change.asRegister
  ) {
    const typed = toTypedConst(current.value.type, value);

    if (!typed) {
      throw new Error(
        l10n.t('{0} does not fit a .const item of type {1}', value, current.value.type),
      );
    }
    value = typed;
  }

  if (typeof value === 'string') {
    image.setU32(at + 4, image.appendString(value));
    image.setU32(at, 1);
  } else if (isTypedConst(value)) {
    image.setU32(at + 4, value.word);
    image.setU32(at, TYPED_CONST_CODES[value.type]);
  } else {
    if (!Number.isInteger(value)) {
      throw new Error(l10n.t('A .const number is a whole 32-bit word'));
    }
    image.setU32(at + 4, value);
    image.setU32(at, 4);
  }

  return image.bytes;
};
