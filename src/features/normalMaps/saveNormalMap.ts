import path from 'path';
import { FileType, Uri, l10n, window, workspace } from 'vscode';
import { describeError } from '../../core/errors';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { encodeNormalMap } from '../../game/normalMaps/encodeNormalMap';
import type { NormalMapTarget } from '../../game/normalMaps/resolveNormalMapTarget';
import { WriteRefusedError } from '../../node/writeRefusedError';
import { showErrorWithActions } from '../../platform/errorActions';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { askWriteTarget, dropUnusedArchive } from '../../services/archives/askWriteTarget';
import type { WriteTargetTexts } from '../../services/archives/askWriteTarget';
import { checkTargetWins, getTargetUri } from '../../services/archives/writeTargets';
import type { WriteTargetStore } from '../../services/archives/writeTargets';
import type { EntryLocator } from '../../services/entryLocator';

export interface NormalMapSave {
  message: string;
  isWritten: boolean;
}

const getNormalMapTexts = (): WriteTargetTexts => ({
  placeholder: l10n.t('The mod archive or folder the normal map is written into, at the path the game looks it up by'),
  chooseTitle: l10n.t('Archive the normal map is written into'),
  newTitle: l10n.t('New archive the normal map is written into'),
  describeGone: (name) => l10n.t('{0} came with the game or is gone, so the normal map cannot be written into it', name),
});

const readIfThere = async (uri: Uri): Promise<Uint8Array | undefined> => {
  const stat = await Promise.resolve(workspace.fs.stat(uri)).catch(() => undefined);

  return stat?.type === FileType.File ? workspace.fs.readFile(uri) : undefined;
};

export const saveNormalMap = async (
  archives: ArchiveModel,
  locator: EntryLocator,
  store: WriteTargetStore,
  from: Uri,
  target: NormalMapTarget,
  image: RgbaImage,
): Promise<NormalMapSave> => {
  const name = path.posix.basename(target.gamePath);
  const asked = await askWriteTarget(archives, store, from, getNormalMapTexts());

  if (typeof asked === 'string') {
    return { message: asked, isWritten: false };
  }
  if (!asked) {
    return { message: l10n.t('Not saved.'), isWritten: false };
  }
  const uri = getTargetUri(asked, target.gamePath);

  try {
    const own = await readIfThere(uri);
    const replace = l10n.t('Replace');

    if (own && (await window.showWarningMessage(l10n.t('{0} already holds {1}. Replace it?', asked.label, target.gamePath), { modal: true }, replace)) !== replace) {
      return { message: l10n.t('Not saved.'), isWritten: false };
    }
    const winnerUri = await locator.findUri(target.gamePath, from);
    const original = own ?? (winnerUri && (await locator.read(target.gamePath, from)));
    const encoded = encodeNormalMap(target.gamePath, image, original);

    if (asked.archive) {
      await archives.writeFiles([{ uri, content: encoded.content }]);
    } else {
      await workspace.fs.writeFile(uri, encoded.content);
    }
    store.takeCreated();

    const checked = checkTargetWins(archives, asked, target.gamePath, winnerUri);

    return {
      message: checked.wins
        ? l10n.t('Wrote {0} into {1} as {2}.', target.gamePath, asked.label, encoded.format)
        : l10n.t('Wrote {0} into {1} as {2}, but that archive loses to the copy the game loads now.', target.gamePath, asked.label, encoded.format),
      isWritten: true,
    };
  } catch (error) {
    await dropUnusedArchive(archives, store);
    if (error instanceof WriteRefusedError) {
      void showErrorWithActions(error.message, error);
    }
    return { message: l10n.t('{0} could not be written: {1}', name, describeError(error)), isWritten: false };
  }
};
