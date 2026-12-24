import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { encodeFxTexture, planFxTextureSave } from '../../game/fxTextures/planFxTextureSave';
import { readFxTextureSettings } from '../../game/fxTextures/readFxTextureSettings';
import { WriteRefusedError } from '../../node/writeRefusedError';
import { showErrorWithActions } from '../../platform/errorActions';
import { dropUnusedArchive } from '../archives/askWriteTarget';
import { findGameNode, getFileUri } from '../archives/modGame';
import type { ArchiveModel } from '../archives/archiveModel';
import type { GameViewModel } from '../archives/gameViewModel';
import { checkTargetWins, getTargetUri } from '../archives/writeTargets';
import type { WriteTarget, WriteTargetStore } from '../archives/writeTargets';
import { askWriteTarget } from '../definitions/writeTarget';

export interface FxTextureSaveRequest {
  stem: string;
  settings: unknown;
  isAdditive: boolean;
}

export type FxTextureSaveOutcome = { iniName: string; gamePath: string; message: string } | { message: string };

export interface FxTextureSaveServices {
  archives: Pick<ArchiveModel, 'getSources' | 'getArchivesOf' | 'getArchiveByPath' | 'isReadOnlyUri' | 'resolveUri' | 'loadOrder' | 'scanWorkspace' | 'writeFiles'>;
  gameView: Pick<GameViewModel, 'getRoot' | 'invalidate'>;
  store: WriteTargetStore;
  askTarget?: (from: vscode.Uri) => Promise<WriteTarget | string | undefined>;
}

const isThere = async (uri: vscode.Uri): Promise<boolean> =>
  (await Promise.resolve(vscode.workspace.fs.stat(uri)).catch(() => undefined))?.type === vscode.FileType.File;

export const saveFxTexture = async (services: FxTextureSaveServices, from: vscode.Uri, request: FxTextureSaveRequest): Promise<FxTextureSaveOutcome> => {
  const { archives, gameView, store } = services;
  const settings = readFxTextureSettings(request.settings);

  if (typeof settings === 'string') {
    return { message: settings };
  }

  const plan = planFxTextureSave(request.stem, settings, request.isAdditive);

  if (typeof plan === 'string') {
    return { message: plan };
  }

  const asked = await (services.askTarget ?? ((near) => askWriteTarget(archives, store, near)))(from);

  if (typeof asked === 'string') {
    return { message: asked };
  }
  if (!asked) {
    return { message: vscode.l10n.t('Not saved.') };
  }

  const uri = getTargetUri(asked, plan.gamePath);

  try {
    if (archives.isReadOnlyUri(uri)) {
      throw new Error(vscode.l10n.t('{0} is read-only', asked.label));
    }

    const replace = vscode.l10n.t('Replace');

    if (
      (await isThere(uri)) &&
      (await vscode.window.showWarningMessage(vscode.l10n.t('{0} already holds {1}. Replace it?', asked.label, plan.gamePath), { modal: true }, replace)) !== replace
    ) {
      return { message: vscode.l10n.t('Not saved.') };
    }

    const winner = findGameNode(await gameView.getRoot(from), plan.gamePath)?.winner;
    const content = encodeFxTexture(settings, plan.format);

    if (asked.archive) {
      await archives.writeFiles([{ uri, content }]);
    } else {
      await vscode.workspace.fs.writeFile(uri, content);
      gameView.invalidate();
    }
    store.takeCreated();

    const message = checkTargetWins(archives, asked, plan.gamePath, winner && getFileUri(winner)).wins
      ? vscode.l10n.t('Wrote {0} into {1} as {2}.', plan.gamePath, asked.label, plan.format)
      : vscode.l10n.t('Wrote {0} into {1} as {2}, but that archive loses to the copy the game loads now.', plan.gamePath, asked.label, plan.format);

    return { iniName: plan.iniName, gamePath: plan.gamePath, message };
  } catch (error) {
    await dropUnusedArchive(archives, store);
    if (error instanceof WriteRefusedError) {
      void showErrorWithActions(error.message, error);
    }
    return { message: vscode.l10n.t('{0} could not be written: {1}', plan.gamePath, describeError(error)) };
  }
};
