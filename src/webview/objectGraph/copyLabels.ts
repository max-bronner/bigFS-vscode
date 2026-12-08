import { l10n } from '../../core/l10n';

export const EDIT_IN_MOD_LABEL = l10n.t('Edit in mod…');

export const LOCKED_VALUE_TITLE = l10n.t("In the game's files, which bigFS never changes. Click to edit it in your mod.");

export const describeOwnVersion = (file: string, mod: string | undefined): string =>
  mod
    ? l10n.t("Copies the game's whole {0} into {1} at the same path, which replaces it from then on", file, mod)
    : l10n.t("Copies the game's whole {0} into the mod at the same path, which replaces it from then on", file);
