import { parseConst } from '../aptMovie';
import type { ConstItem } from '../aptMovie';
import { decompileBlock } from '../aptScript';
import { movieToText } from './fromMovie';
import type { ScriptText } from './textModel';
import { printMovieText } from './printer';
import { describeError } from '../../../core/errors';
import { l10n } from '../../../core/l10n';

export const createScriptReader =
  (apt: Uint8Array, constants: readonly ConstItem[]) =>
  (block: number): ScriptText => {
    try {
      const script = decompileBlock(apt, block, constants);

      return {
        mode:
          script.mode === 'script'
            ? 'as'
            : script.mode === 'assembly'
              ? 'asm'
              : 'listing',
        text: script.text,
        block,
      };
    } catch (error) {
      return {
        mode: 'listing',
        text: l10n.t('; the block at {0} cannot be read: {1}', block, describeError(error)),
        block,
      };
    }
  };

export const printMovieFiles = (
  apt: Uint8Array,
  constBytes: Uint8Array,
  name?: string,
): string =>
  printMovieText(
    movieToText(
      apt,
      constBytes,
      createScriptReader(apt, parseConst(constBytes).items),
    ),
    name,
  );
