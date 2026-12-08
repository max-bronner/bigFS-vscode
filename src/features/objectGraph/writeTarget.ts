import * as vscode from 'vscode';
import path from 'path';
import { deriveModPrefix } from '../../game/objects/planDefinitionCopy';
import { askWriteTarget as askSharedWriteTarget } from '../../services/archives/askWriteTarget';
import type { WriteTargetTexts } from '../../services/archives/askWriteTarget';
import type { TargetArchives, WriteTarget, WriteTargetStore } from '../../services/archives/writeTargets';

export const getTargetPrefix = (target: WriteTarget): string =>
  deriveModPrefix(target.archive ? path.parse(target.fsPath).name : path.basename(target.fsPath));

const getGraphTexts = (): WriteTargetTexts => ({
  placeholder: vscode.l10n.t('The mod archive or folder new and changed definitions go into'),
  chooseTitle: vscode.l10n.t('Archive the graph writes into'),
  newTitle: vscode.l10n.t('New archive the graph writes into'),
  describeGone: (name) => vscode.l10n.t('{0} came with the game or is gone, so the graph cannot write into it', name),
});

export const askWriteTarget = (archives: TargetArchives, store: WriteTargetStore, from?: vscode.Uri): Promise<WriteTarget | string | undefined> =>
  askSharedWriteTarget(archives, store, from, getGraphTexts());
