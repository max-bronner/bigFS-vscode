import { win32 as path } from 'path';
import type { MissingAccess } from '../../node/fileAccess';
import { l10n } from '../../core/l10n';

export const describeGrant = (
  user: string,
  filePath: string,
  missing: MissingAccess,
): string => {
  const name = path.basename(filePath);
  const folder = path.dirname(filePath);
  const asked =
    missing.file && missing.folder
      ? l10n.t('to change {0} and to add files to {1}', name, folder)
      : missing.file
        ? l10n.t('to change {0}', name)
        : l10n.t('to add files to {0}', folder);
  const why = missing.folder
    ? l10n.t(' bigFS saves through a new file beside the old one, which needs adding files to the folder; files you add there are yours. Adding files also lets any program running as your user add new files to that folder, such as a DLL the game loads, which matters if you run the game as administrator.')
    : '';

  return (
    l10n.t('Allow your Windows user ({0}) {1}?{2} Every other file already there stays as it was: the game\'s own archives and programs stay read-only. Windows will ask for administrator approval once.', user, asked, why)
  );
};

export const describeRevoke = (user: string, files: readonly string[], folders: readonly string[]): string => {
  const parts = [
    files.length ? l10n.t('changing {0}', files.map((file) => path.basename(file)).join(', ')) : '',
    folders.length ? l10n.t('adding files to {0}', folders.join(', ')) : '',
  ].filter(Boolean);

  return (
    l10n.t('Remove what bigFS gave your Windows user ({0}): {1}. This removes every permission given directly to your user on those files and folders, also any not given by bigFS; what your user gets through a group or a parent folder stays. A file bigFS saved since is a new copy your user created and owns, and an owner may always set its permissions again; without adding files to its folder bigFS cannot save it again. Windows will ask for administrator approval once.', user, parts.join(l10n.t(' and ')))
  );
};

