import path from 'path';
import { TabInputCustom, window, l10n } from 'vscode';
import type { EventEmitter } from 'vscode';
import { ASSET_CATALOGUE_NAME, parseAssetCatalogue } from '../../formats/asset/assetCatalogue';
import { getOriginalTime, restoreOriginal } from '../../node/originalCopy';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { toUri } from '../../services/archives/commandTarget';
import type { CatalogueChange } from './catalogueChange';
import { canWriteCatalogue } from './chooseCatalogueTarget';

const isAssetCatalogue = (content: Uint8Array): boolean => {
  try {
    parseAssetCatalogue(content);
    return true;
  } catch {
    return false;
  }
};

export const restoreAssetCatalogue = async (
  target: unknown,
  archives: ArchiveModel,
  changes: EventEmitter<CatalogueChange>,
): Promise<void> => {
  const input = window.tabGroups.activeTabGroup.activeTab?.input;
  const uri = toUri(target) ?? (input instanceof TabInputCustom ? input.uri : undefined);

  if (
    !uri ||
    uri.scheme !== 'file' ||
    path.basename(uri.fsPath).toLowerCase() !== ASSET_CATALOGUE_NAME
  ) {
    void window.showInformationMessage(
      l10n.t('Restore Original asset.dat works on an asset.dat on disk: run it from the file\'s menu or its viewer.'),
    );
    return;
  }

  const time = await getOriginalTime(uri.fsPath);

  if (time === undefined) {
    void window.showInformationMessage(
      l10n.t('There is no asset.dat.org beside {0}: it is written by Sync with Assets when Keep the original is ticked.', uri.fsPath),
    );
    return;
  }

  if (!(await canWriteCatalogue(uri, archives.getSources()))) {
    void window.showErrorMessage(
      l10n.t('{0} belongs to a game install, which bigFS never changes; its asset.dat.org is left unused.', uri.fsPath),
    );
    return;
  }

  const answer = await window.showWarningMessage(
    l10n.t('Restore {0} from asset.dat.org?', uri.fsPath),
    {
      modal: true,
      detail: l10n.t('The asset.dat.org kept on {0} is copied over asset.dat, and every change since is lost. asset.dat.org stays.', new Date(time).toLocaleString()),
    },
    l10n.t('Restore'),
  );

  if (answer !== l10n.t('Restore')) {
    return;
  }

  await restoreOriginal(uri.fsPath, isAssetCatalogue);
  changes.fire({ uri, cause: 'restore' });
  void window.showInformationMessage(l10n.t('Restored {0} from asset.dat.org.', uri.fsPath));
};
