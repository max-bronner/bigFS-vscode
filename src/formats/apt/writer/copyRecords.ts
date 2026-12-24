import { createDecodeBudget, decodeBlock } from '../aptBytecode';
import { PLACE_FLAGS } from '../aptMovie';
import type { Frame } from '../aptMovie';
import type { AptImage } from './aptImage';
import { l10n } from '../../../core/l10n';

const ITEM_LENGTHS: Record<number, number> = {
  1: 8,
  2: 16,
  3: 64,
  4: 8,
  5: 8,
  8: 12,
};

export const createRecordCopier = (image: AptImage) => {
  const source = image.bytes;
  const budget = createDecodeBudget(source);
  const blocks = new Map<number, number>();
  const items = new Map<number, number>();

  const copyBlock = (block: number): number => {
    let copy = blocks.get(block);

    if (copy === undefined) {
      copy = block;
      try {
        const code = decodeBlock(source, block, budget);
        const lead = block % 4;
        const end = code[code.length - 1].offset + 1;

        copy = image.appendCopy(block - lead, end - block + lead) + lead;
      } catch {
      }
      blocks.set(block, copy);
    }
    return copy;
  };

  const copyClipActions = (list: number): number => {
    const count = image.u32(list);
    const array = image.appendCopy(image.u32(list + 4), count * 12);

    for (let index = 0; index < count; index++) {
      const at = array + index * 12 + 8;

      image.setU32(at, copyBlock(image.u32(at)));
    }
    return image.appendWords([count, array]);
  };

  const copyItem = (offset: number): number => {
    const type = image.u32(offset);
    const length = ITEM_LENGTHS[type];

    if (!length) {
      throw new Error(l10n.t('An unknown frame item cannot be duplicated'));
    }

    const copy = image.appendCopy(offset, length);

    if (type === 1) {
      image.setU32(copy + 4, copyBlock(image.u32(offset + 4)));
    } else if (type === 8) {
      image.setU32(copy + 8, copyBlock(image.u32(offset + 8)));
    } else if (type === 3 && image.u32(offset + 4) & PLACE_FLAGS.hasClipActions) {
      const list = image.u32(offset + 60);

      if (list) {
        image.setU32(copy + 60, copyClipActions(list));
      }
    }
    return copy;
  };

  const copyTimeline = (pointerAt: number, frames: Frame[]): void => {
    const array = image.appendCopy(image.u32(pointerAt), frames.length * 8);

    frames.forEach((frame, index) => {
      const copies = frame.items.map(({ offset, type }) => {
        let copy = items.get(offset);

        if (copy === undefined) {
          copy = type === 'unknown' ? offset : copyItem(offset);
          items.set(offset, copy);
        }
        return copy;
      });

      image.setU32(array + index * 8 + 4, image.appendWords(copies));
    });
    image.setU32(pointerAt, array);
  };

  return { copyBlock, copyClipActions, copyItem, copyTimeline };
};
