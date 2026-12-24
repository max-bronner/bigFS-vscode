import { FileType, Uri, window, workspace, l10n } from 'vscode';
import { ASSET_CATALOGUE_NAME } from '../../formats/asset/assetCatalogue';
import { detectInstallKind, isInsideSource } from '../../game/install/installLayers';
import type { ArchiveSource } from '../../services/archives/archiveSource';

export const canHoldCatalogue = (source: ArchiveSource): boolean =>
  source.kind === 'mod' && !source.base;

const isInsideInstall = async (
  folder: Uri,
  sources: readonly ArchiveSource[],
): Promise<boolean> => {
  if (
    sources.some(
      (source) =>
        !canHoldCatalogue(source) && isInsideSource(folder.fsPath, source.baseUri.fsPath),
    )
  ) {
    return true;
  }

  try {
    const names = (await workspace.fs.readDirectory(folder))
      .filter(([, type]) => type === FileType.File)
      .map(([name]) => name);

    return detectInstallKind(names) !== 'mod';
  } catch {
    return false;
  }
};

export const canWriteCatalogue = async (
  catalogue: Uri,
  sources: readonly ArchiveSource[],
): Promise<boolean> => !(await isInsideInstall(Uri.joinPath(catalogue, '..'), sources));

export const chooseCatalogueTarget = async (
  catalogue: Uri,
  source: ArchiveSource,
  sources: readonly ArchiveSource[],
): Promise<Uri | undefined> => {
  if (
    canHoldCatalogue(source) &&
    !(await isInsideInstall(Uri.joinPath(catalogue, '..'), sources))
  ) {
    return catalogue;
  }

  const overwrite = l10n.t('Overwrite');
  const answer = await window.showWarningMessage(
    l10n.t('{0} belongs to the game install {1}.', catalogue.fsPath, source.label),
    {
      modal: true,
      detail:
        l10n.t('Overwrite replaces it and keeps the first original as asset.dat.org. Copy to Mod writes the synced catalogue as asset.dat in a mod folder you choose instead.'),
    },
    l10n.t('Copy to Mod…'),
    overwrite,
  );

  if (answer === overwrite) {
    return catalogue;
  }
  if (!answer) {
    return undefined;
  }

  const [folder] =
    (await window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      defaultUri: sources.find(canHoldCatalogue)?.baseUri,
      openLabel: l10n.t('Write Here'),
      title: l10n.t('Mod folder that gets the synced asset.dat'),
    })) ?? [];

  if (!folder) {
    return undefined;
  }

  if (await isInsideInstall(folder, sources)) {
    void window.showErrorMessage(
      l10n.t('{0} is a game install, which bigFS never writes to. Choose a mod folder.', folder.fsPath),
    );
    return undefined;
  }

  return Uri.joinPath(folder, ASSET_CATALOGUE_NAME);
};
