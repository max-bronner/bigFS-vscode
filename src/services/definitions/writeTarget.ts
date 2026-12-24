import * as vscode from 'vscode';
import path from 'path';
import { deriveModPrefix } from '../../game/objects/planDefinitionCopy';
import { askWriteTarget as askSharedWriteTarget } from '../archives/askWriteTarget';
import type { WriteTargetTexts } from '../archives/askWriteTarget';
import type { TargetArchives, WriteTarget, WriteTargetStore } from '../archives/writeTargets';

export const getTargetPrefix = (target: WriteTarget): string =>
  deriveModPrefix(target.archive ? path.parse(target.fsPath).name : path.basename(target.fsPath));

const getDefinitionTexts = (): WriteTargetTexts => ({
  placeholder: vscode.l10n.t('The mod archive or folder new and changed definitions go into'),
  chooseTitle: vscode.l10n.t('Archive new and changed definitions go into'),
  newTitle: vscode.l10n.t('New archive for new and changed definitions'),
  describeGone: (name) => vscode.l10n.t('{0} came with the game or is gone, so definitions cannot be written into it', name),
});

export const askWriteTarget = (archives: TargetArchives, store: WriteTargetStore, from?: vscode.Uri): Promise<WriteTarget | string | undefined> =>
  askSharedWriteTarget(archives, store, from, getDefinitionTexts());
