import { isSameConst, isTypedConst } from '../../aptConstant';
import { createConstItem } from '../../aptMovie';
import type { MovieText } from '../textModel';
import type { SaveSession } from './saveSession';
import { TextSaveError } from './textSaveError';
import { l10n } from '../../../../core/l10n';

export const saveConstants = (
  session: SaveSession,
  before: MovieText,
  after: MovieText,
): void => {
  if (after.constants.length < before.constants.length) {
    throw new TextSaveError(
      l10n.t('Constants cannot be removed: scripts name them by number'),
      after.constants.at(-1)?.line ?? 0,
    );
  }

  after.constants.forEach((item, index) => {
    const was = before.constants[index];

    if (was && !isSameConst(was.value, item.value)) {
      session.changeConstant({
        index,
        value: item.value,
        ...(isTypedConst(was.value) &&
          typeof item.value === 'number' && { asRegister: true }),
      });
    }
  });
  session.addConstants(
    after.constants
      .slice(before.constants.length)
      .map((item) => createConstItem(item.value)),
  );
};
