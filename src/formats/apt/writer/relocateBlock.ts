import { decodeBlock } from '../aptBytecode';
import type { AptFunction, AptInstruction } from '../aptBytecode';
import { isSameConst } from '../aptConstant';
import { AptReader, createConstItem } from '../aptMovie';
import type { ConstItem } from '../aptMovie';
import type { AptImage } from './aptImage';
import { l10n } from '../../../core/l10n';

export interface Relocation {
  apt: Uint8Array;
  consts: ConstItem[];
  image: AptImage;
  targetConsts: ConstItem[];
}

const align4 = (offset: number) => (offset + 3) & ~3;

export const createBlockRelocator = ({ apt, consts, image, targetConsts }: Relocation) => {
  const reader = new AptReader(apt);
  const blocks = new Map<number, number>();

  const mapConst = (index: number): number => {
    const item = consts[index];

    if (!item) {
      throw new Error(l10n.t('A script names constant {0}, which the .const does not have', index));
    }

    const found = targetConsts.findIndex((each) => isSameConst(each.value, item.value));

    if (found >= 0) {
      return found;
    }
    targetConsts.push(createConstItem(item.value, -1));
    return targetConsts.length - 1;
  };

  const patch = (code: AptInstruction[], delta: number): void => {
    for (const { offset, name, operand } of code) {
      let at = align4(offset + 1);
      const string = (pointerAt: number) =>
        image.setU32(pointerAt + delta, image.appendString(reader.cstr(reader.u32(pointerAt))));

      if (typeof operand === 'string') {
        string(at);
      } else if (name === 'GetUrl') {
        string(at);
        string(at + 4);
      } else if (name === 'ConstantPool' || name === 'PushData') {
        image.setU32(at + 4 + delta, image.appendWords((operand as number[]).map(mapConst)));
      } else if (operand && typeof operand === 'object' && 'body' in operand) {
        const fn = operand as AptFunction;
        const stride = fn.isVersion2 ? 8 : 4;

        string(at);
        at += 4 + (fn.isVersion2 ? 8 : 4);

        const source = reader.u32(at);
        const params = image.appendBytes(apt.subarray(source, source + fn.params.length * stride));

        image.setU32(at + delta, params);
        fn.params.forEach((param, index) =>
          image.setU32(params + index * stride + stride - 4, image.appendString(param.name)),
        );
        patch(fn.body, delta);
      }
    }
  };

  return (block: number): number => {
    let copy = blocks.get(block);

    if (copy === undefined) {
      const code = decodeBlock(apt, block);
      const end = code[code.length - 1].offset + 1;
      const lead = block % 4;

      copy = image.appendBytes(apt.subarray(block - lead, end), 4) + lead;
      blocks.set(block, copy);
      patch(code, copy - block);
    }
    return copy;
  };
};
