import { window, l10n } from 'vscode';
import { validateEntryName } from '../core/entryName';
import type { ConflictChoice } from '../core/transferPlan';

const MAX_LISTED_NAMES = 5;

const REPLACE_LABEL = l10n.t('Replace');
const SKIP_LABEL = l10n.t('Skip');
const KEEP_BOTH_LABEL = l10n.t('Keep Both');
const DELETE_LABEL = l10n.t('Delete');

type OverwriteChoice = 'replace' | 'skip' | 'cancel';

export interface NamePrompt {
  title: string;
  takenNames: Set<string>;
  currentName?: string;
  normalizeName?: (input: string) => { name: string } | { error: string };
}

export const askForName = async (
  prompt: NamePrompt,
): Promise<string | undefined> => {
  const takenKeys = new Set(
    Array.from(prompt.takenNames, (takenName) => takenName.toLowerCase()),
  );
  const currentKey = prompt.currentName?.toLowerCase();

  const normalize =
    prompt.normalizeName ??
    ((input: string) => {
      const name = input.trim();
      const error = validateEntryName(name);

      return error ? { error } : { name };
    });

  const validateName = (input: string): string | undefined => {
    const result = normalize(input);

    if ('error' in result) {
      return result.error;
    }

    const key = result.name.toLowerCase();

    return key !== currentKey && takenKeys.has(key)
      ? l10n.t('{0} already exists here.', result.name)
      : undefined;
  };

  const input = await window.showInputBox({
    title: prompt.title,
    value: prompt.currentName,
    validateInput: validateName,
  });

  if (input === undefined) {
    return undefined;
  }

  const result = normalize(input);

  return 'name' in result ? result.name : undefined;
};

const formatNameList = (names: string[]): string => {
  const listedNames = names.slice(0, MAX_LISTED_NAMES);
  const hiddenCount = names.length - listedNames.length;

  if (hiddenCount) {
    listedNames.push(l10n.t('and {0} more', hiddenCount));
  }

  return listedNames.join(', ');
};

const askForOverwrite = async (names: string[]): Promise<OverwriteChoice> => {
  const subject =
    names.length === 1 ? l10n.t('item already exists') : l10n.t('items already exist');

  const selectedOption = await window.showWarningMessage(
    l10n.t('{0} {1} here.', names.length, subject),
    { modal: true, detail: formatNameList(names) },
    REPLACE_LABEL,
    SKIP_LABEL,
  );

  switch (selectedOption) {
    case REPLACE_LABEL:
      return 'replace';
    case SKIP_LABEL:
      return 'skip';
    default:
      return 'cancel';
  }
};

export const askForTransferConflict = async (
  names: string[],
): Promise<ConflictChoice | undefined> => {
  const subject =
    names.length === 1 ? l10n.t('file already exists') : l10n.t('files already exist');

  const selectedOption = await window.showWarningMessage(
    l10n.t('{0} {1} in the target.', names.length, subject),
    { modal: true, detail: formatNameList(names) },
    REPLACE_LABEL,
    SKIP_LABEL,
    KEEP_BOTH_LABEL,
  );

  switch (selectedOption) {
    case REPLACE_LABEL:
      return 'replace';
    case SKIP_LABEL:
      return 'skip';
    case KEEP_BOTH_LABEL:
      return 'keepBoth';
    default:
      return undefined;
  }
};

export const resolveConflicts = async <T extends { name: string }>(
  items: T[],
  isConflicting: (item: T) => boolean,
): Promise<T[]> => {
  const conflictingItems = items.filter(isConflicting);

  if (!conflictingItems.length) {
    return items;
  }

  const conflictingItemNames = conflictingItems.map((item) => item.name);

  switch (await askForOverwrite(conflictingItemNames)) {
    case 'replace':
      return items;
    case 'skip':
      return items.filter((item) => !isConflicting(item));
    default:
      return [];
  }
};

export const confirmDeleteArchives = async (
  names: string[],
): Promise<boolean> => {
  const subject =
    names.length === 1 ? l10n.t('this archive') : l10n.t('these {0} archives', names.length);

  const selectedOption = await window.showWarningMessage(
    l10n.t('Move {0} to the trash?', subject),
    { modal: true, detail: formatNameList(names) },
    DELETE_LABEL,
  );

  return selectedOption === DELETE_LABEL;
};

export const confirmDelete = async (names: string[]): Promise<boolean> => {
  const subject =
    names.length === 1 ? l10n.t('this item') : l10n.t('these {0} items', names.length);

  const selectedOption = await window.showWarningMessage(
    l10n.t('Permanently delete {0} from the archive?', subject),
    { modal: true, detail: formatNameList(names) },
    DELETE_LABEL,
  );

  return selectedOption === DELETE_LABEL;
};
