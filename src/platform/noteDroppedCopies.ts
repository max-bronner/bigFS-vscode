import type * as vscode from 'vscode';
import type { ConverterReview } from '../core/converterDialog';
import { isDroppedCopy } from './isDroppedCopy';
import { l10n } from '../core/l10n';

export const noteDroppedCopies = (review: ConverterReview, sources: readonly vscode.Uri[], output: unknown): void => {
  const count = sources.filter(isDroppedCopy).length;

  if (output === 'beside' && count) {
    review.notes.push(
      count === sources.length
        ? l10n.t('These files were dropped from outside VS Code, which gives no folder to write beside, so the results go to a folder you choose.')
        : l10n.t('{0} of the files were dropped from outside VS Code, which gives no folder to write beside, so their results go to a folder you choose.', count),
    );
  }
};
