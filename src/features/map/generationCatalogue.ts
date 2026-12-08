import * as vscode from 'vscode';
import type { Catalogue } from '../../game/mapgen/catalogue/buildCatalogue';
import { GENERATED_OBJECT_TYPES, type CatalogueEntry } from '../../game/mapgen/catalogue/catalogueModel';
import { USER_CATALOGUE_KEY, readStoredUserCatalogue } from '../../services/map/mapReaders';
import { MAX_USER_ENTRIES, mergeUserCatalogue, readUserCatalogue, toStoredUserCatalogue, type MergedCatalogue, type UserCatalogue } from '../../game/mapgen/catalogue/userCatalogue';

const MAX_IMPORT_BYTES = 512 * 1024;

export const storeUserCatalogue = async (state: vscode.Memento, value: unknown): Promise<UserCatalogue> => {
  if (readStoredUserCatalogue(state).isNewer) {
    throw new Error(vscode.l10n.t('Your generation list was saved by a newer bigFS; update bigFS to change it'));
  }
  const { catalogue } = readUserCatalogue(value);

  await state.update(USER_CATALOGUE_KEY, toStoredUserCatalogue(catalogue));
  return catalogue;
};

export const importUserCatalogue = async (state: vscode.Memento, notify: (message: string) => void = () => undefined): Promise<UserCatalogue | undefined> => {
  const [uri] =
    (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Generation list JSON': ['json'] }, openLabel: vscode.l10n.t('Import'), title: vscode.l10n.t('Import generation list') })) ?? [];

  if (!uri) {
    return undefined;
  }
  if ((await vscode.workspace.fs.stat(uri)).size > MAX_IMPORT_BYTES) {
    throw new Error(vscode.l10n.t('{0}: a generation list is read up to {1} KB', String(uri.path.split('/').pop()), MAX_IMPORT_BYTES / 1024));
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));
  } catch {
    throw new Error(vscode.l10n.t('{0} is not JSON', String(uri.path.split('/').pop())));
  }
  const name = uri.path.split('/').pop();
  const imported = readUserCatalogue(parsed);

  if (imported.isNewer) {
    throw new Error(vscode.l10n.t('{0} was saved by a newer bigFS; update bigFS to import it', String(name)));
  }
  const stored = readStoredUserCatalogue(state).catalogue;
  const combined = {
    additions: [...stored.additions, ...imported.catalogue.additions],
    exclusions: [...stored.exclusions, ...imported.catalogue.exclusions],
  };
  const capped = imported.capped + readUserCatalogue(combined).capped;
  const result = await storeUserCatalogue(state, combined);

  if (imported.skipped || capped) {
    notify(
      [
        imported.skipped &&
          (imported.skipped === 1
            ? vscode.l10n.t('1 entry of {0} did not read and was skipped', String(name))
            : vscode.l10n.t('{0} entries of {1} did not read and were skipped', imported.skipped, String(name))),
        capped &&
          (capped === 1
            ? vscode.l10n.t('1 entry was left out for a list holds {0} of each', MAX_USER_ENTRIES)
            : vscode.l10n.t('{0} entries were left out for a list holds {1} of each', capped, MAX_USER_ENTRIES)),
      ]
        .filter(Boolean)
        .join('; '),
    );
  }
  return result;
};

export const exportUserCatalogue = async (state: vscode.Memento): Promise<void> => {
  const { catalogue } = readStoredUserCatalogue(state);

  if (!catalogue.additions.length && !catalogue.exclusions.length) {
    throw new Error(vscode.l10n.t('Your generation list is empty'));
  }
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const uri = await vscode.window.showSaveDialog({
    filters: { 'Generation list JSON': ['json'] },
    saveLabel: vscode.l10n.t('Export'),
    title: vscode.l10n.t('Export generation list'),
    defaultUri: folder && vscode.Uri.joinPath(folder, 'generation list.json'),
  });

  if (uri) {
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(`${JSON.stringify(toStoredUserCatalogue(catalogue), undefined, 2)}\n`));
  }
};

const isListed = (entry: CatalogueEntry): boolean =>
  entry.kind === 'texture' || GENERATED_OBJECT_TYPES.has(entry.type as never) || entry.isUsable || entry.evidence.some((each) => each.source === 'user');

export const toCatalogueView = (catalogue: Catalogue, user: UserCatalogue): MergedCatalogue => {
  const merged = mergeUserCatalogue(catalogue, user);

  return { textures: merged.textures, objects: merged.objects.filter(isListed), missing: merged.missing };
};
