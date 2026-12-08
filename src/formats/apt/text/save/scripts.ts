import type { ScriptSite, SaveSession } from './saveSession';
import { TextSaveError } from './textSaveError';
import { describeError } from '../../../../core/errors';
import { l10n } from '../../../../core/l10n';

export const saveScripts = (session: SaveSession): void => {
  const byBlock = new Map<number, ScriptSite[]>();

  for (const site of session.sites) {
    byBlock.set(site.block, [...(byBlock.get(site.block) ?? []), site]);
  }

  for (const [block, sites] of byBlock) {
    const texts = new Set(sites.map((site) => site.after.text));
    const changed = sites.find((site) => site.after.text !== site.before.text);

    if (!changed) {
      continue;
    }
    if (texts.size > 1) {
      throw new TextSaveError(
        l10n.t('This script runs in {0} places (lines {1}); edit every copy alike', sites.length, sites
          .map((site) => (site.after.line ?? 0) + 1)
          .join(', ')),
        changed.after.line,
      );
    }
    if (changed.before.mode === 'listing') {
      throw new TextSaveError(
        l10n.t('This block shows as a listing, which cannot be compiled back'),
        changed.after.line,
      );
    }
    if (changed.after.mode === 'listing') {
      throw new TextSaveError(
        l10n.t('A listing cannot be compiled; write the script in an ```as fence'),
        changed.after.line,
      );
    }

    try {
      session.replaceScript(block, changed.after);
    } catch (error) {
      throw new TextSaveError(
        l10n.t('The script does not compile: {0}', describeError(error)),
        changed.after.line,
      );
    }
  }
};
