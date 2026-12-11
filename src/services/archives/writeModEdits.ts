import * as vscode from 'vscode';
import { findFileEditConflict } from '../../core/fileEdits';
import type { FileEdit } from '../../core/fileEdits';
import { findMissingAccess } from '../../node/fileAccess';
import { createPermissionRefusal } from '../../node/writeRefusedError';
import { applyFileEdits } from '../../platform/applyFileEdits';
import { showErrorWithActions } from '../../platform/errorActions';
import { findGameNode, getFileUri } from './modGame';
import type { ModServices } from './modGame';
import { checkTargetWins, isInTarget } from './writeTargets';
import type { WriteTarget } from './writeTargets';

export type UnwrittenModEdit = { kind: 'refused'; reason: string } | { kind: 'stale' } | { kind: 'cancelled' };

const refuse = (reason: string): UnwrittenModEdit => ({ kind: 'refused', reason });

interface LosingCreate {
  gamePath: string;
  winner: string;
  suggestion?: string;
}

const findLosingCreate = async (
  { archives, gameView }: Pick<ModServices, 'archives' | 'gameView'>,
  mod: WriteTarget,
  planned: readonly FileEdit[],
): Promise<LosingCreate | undefined> => {
  const creates = planned.filter((each) => each.kind === 'create');

  if (!mod.archive || !creates.length) {
    return undefined;
  }

  const root = await gameView.getRoot(mod.source.baseUri);

  for (const each of creates) {
    const gamePath = archives.resolveUri(vscode.Uri.parse(each.uri))?.entryPath;
    const winner = gamePath ? findGameNode(root, gamePath)?.winner : undefined;

    if (!gamePath || !winner) {
      continue;
    }

    const winnerUri = getFileUri(winner);
    const checked = checkTargetWins(archives, mod, gamePath, winnerUri);

    if (!checked.wins) {
      return { gamePath, winner: archives.loadOrder.describeOrigin(winnerUri) ?? winner.origin, suggestion: checked.suggestion };
    }
  }
  return undefined;
};

const findArchiveRefusal = async (mod: WriteTarget, planned: readonly FileEdit[]): Promise<string | undefined> => {
  if (!mod.archive || !planned.some((each) => each.kind === 'create')) {
    return undefined;
  }

  const missing = await findMissingAccess(mod.fsPath);

  if (missing === 'busy') {
    return vscode.l10n.t('{0} is open in another program (the game?); close it and try again. Nothing was changed.', mod.label);
  }
  if (missing === 'readOnlyAttribute') {
    return vscode.l10n.t('{0} has its read-only attribute set; clear it under Properties in File Explorer and try again.', mod.label);
  }
  if (!missing.file && !missing.folder) {
    return undefined;
  }

  const refusal = createPermissionRefusal(mod.fsPath);

  void showErrorWithActions(refusal.message, refusal);
  return refusal.message;
};

export const writeModEdits = async (
  { archives, gameView, index, isDryRun }: ModServices & { isDryRun?: boolean },
  mod: WriteTarget,
  planned: readonly FileEdit[],
  label: string,
  isAsking = false,
): Promise<'applied' | UnwrittenModEdit> => {
  const isProtected = (each: FileEdit) => {
    const uri = vscode.Uri.parse(each.uri);

    return archives.isReadOnlyUri(uri) || (each.kind === 'create' && !isInTarget(archives, mod, uri));
  };
  const blocked = planned.find(isProtected);

  if (blocked) {
    return refuse(vscode.l10n.t('{0} is read-only', vscode.workspace.asRelativePath(vscode.Uri.parse(blocked.uri))));
  }

  const losing = await findLosingCreate({ archives, gameView }, mod, planned);

  if (losing) {
    const message = losing.suggestion
      ? vscode.l10n.t('{0} loses to {1} at {2}, so the game would go on loading that copy. Renamed {3}, the archive would win.', mod.label, losing.winner, losing.gamePath, losing.suggestion)
      : vscode.l10n.t('{0} loses to {1} at {2}, so the game would go on loading that copy.', mod.label, losing.winner, losing.gamePath);

    if (!isAsking) {
      return refuse(message);
    }

    const writeAnyway = vscode.l10n.t('Write Anyway');

    if ((await vscode.window.showWarningMessage(message, { modal: true }, writeAnyway)) !== writeAnyway) {
      return { kind: 'cancelled' };
    }
  }
  if (isDryRun) {
    return findFileEditConflict(planned) ? refuse(vscode.l10n.t('The change could not be applied')) : 'applied';
  }

  const result = await applyFileEdits(planned, label);

  if (result === 'stale') {
    return { kind: 'stale' };
  }
  if (result !== 'applied') {
    return refuse((await findArchiveRefusal(mod, planned)) ?? vscode.l10n.t('The change could not be applied'));
  }
  for (const each of planned) {
    if (each.kind === 'create') {
      await index.readFile(vscode.Uri.parse(each.uri));
    }
  }
  if (planned.some((each) => each.kind === 'create')) {
    gameView.invalidate();
  }
  return 'applied';
};
