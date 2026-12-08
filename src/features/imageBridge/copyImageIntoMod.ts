import path from 'path';
import { Uri, window, l10n } from 'vscode';
import { describeError } from '../../core/errors';
import { WriteRefusedError } from '../../node/writeRefusedError';
import { showErrorWithActions } from '../../platform/errorActions';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { askWriteTarget, dropUnusedArchive } from '../../services/archives/askWriteTarget';
import type { WriteTargetTexts } from '../../services/archives/askWriteTarget';
import { getLooseGamePath } from '../../services/archives/modCopies';
import type { ModCopy } from '../../services/archives/modCopies';
import type { ModTarget } from '../../services/archives/modTargets';
import { planModCopies, writeModCopies } from '../../services/archives/writeModCopies';
import { checkTargetWins, resolveWriteTarget } from '../../services/archives/writeTargets';
import type { WriteTarget, WriteTargetStore } from '../../services/archives/writeTargets';

const getImageTexts = (): WriteTargetTexts => ({
  placeholder: l10n.t('The mod archive or folder the image is copied into and edited in, at its game path'),
  chooseTitle: l10n.t('Archive the image is copied into'),
  newTitle: l10n.t('New archive the image is copied into'),
  describeGone: (name) => l10n.t('{0} came with the game or is gone, so the image cannot be copied into it', name),
});

const findModCopy = async (archives: ArchiveModel, uri: Uri): Promise<ModCopy | undefined> => {
  if (uri.scheme === 'file') {
    const gamePath = getLooseGamePath(archives.loadOrder, uri);

    return gamePath ? { gamePath, source: { kind: 'loose', uri } } : undefined;
  }
  const node = await archives.resolveNode(uri);

  return node?.entryPath ? { gamePath: node.entryPath, source: { kind: 'entry', node } } : undefined;
};

const warnWhenLosing = (archives: ArchiveModel, target: WriteTarget, gamePath: string, winnerUri: Uri) => {
  const checked = checkTargetWins(archives, target, gamePath, winnerUri);

  if (checked.wins) {
    return;
  }
  const winner = archives.loadOrder.describeOrigin(winnerUri) ?? path.posix.basename(winnerUri.path);

  void window.showWarningMessage(
    checked.suggestion
      ? l10n.t('{0} loses to {1} at {2}, so the game would go on loading that copy. Renamed {3}, the archive would win.', target.label, winner, gamePath, checked.suggestion)
      : l10n.t('{0} loses to {1} at {2}, so the game would go on loading that copy.', target.label, winner, gamePath),
  );
};

export const copyImageIntoMod = async (archives: ArchiveModel, store: WriteTargetStore, uri: Uri, target?: ModTarget): Promise<Uri | undefined> => {
  const copy = await findModCopy(archives, uri);
  const name = path.posix.basename(uri.path);

  if (!copy) {
    void window.showErrorMessage(l10n.t('{0} has no game path a mod could override it at.', name));
    return undefined;
  }
  const kept = target ? undefined : resolveWriteTarget(archives, store.get());

  if (kept) {
    const held = await planModCopies(archives, [copy], { kind: kept.kind, fsPath: kept.fsPath }).catch(() => undefined);

    if (held?.existing.length) {
      return held.files[0]?.uri;
    }
  }
  const asked = target ?? (await askWriteTarget(archives, store, uri, getImageTexts()));

  if (typeof asked === 'string') {
    void window.showErrorMessage(asked);
    return undefined;
  }
  if (!asked) {
    return undefined;
  }
  const chosen: ModTarget = { kind: asked.kind, fsPath: asked.fsPath };
  const resolved = target ? resolveWriteTarget(archives, chosen) : (asked as WriteTarget);

  try {
    const plan = await planModCopies(archives, [copy], chosen);

    if (plan.existing.length) {
      return plan.files[0]?.uri;
    }
    const written = await writeModCopies(archives, [copy], chosen, () => Promise.resolve(true));

    store.takeCreated();

    if (resolved) {
      warnWhenLosing(archives, resolved, copy.gamePath, uri);
    }
    return written?.[0];
  } catch (error) {
    await dropUnusedArchive(archives, store);
    if (error instanceof WriteRefusedError) {
      void showErrorWithActions(error.message, error);
      return undefined;
    }
    void window.showErrorMessage(l10n.t('{0} could not be copied into {1}: {2}', name, path.basename(chosen.fsPath), describeError(error)));
    return undefined;
  }
};
