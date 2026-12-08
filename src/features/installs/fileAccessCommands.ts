import { stat } from 'fs/promises';
import path from 'path';
import * as vscode from 'vscode';
import { SCHEME } from '../../constants';
import {
  applyAccessPlan,
  checkGrantTarget,
  findGrantableFile,
  findMissingAccess,
  planGrant,
  recordAccessPlan,
  runLaunch,
} from '../../node/fileAccess';
import type { AccessPlan, AccessResult, GrantedAccess } from '../../node/fileAccess';
import { describeGrant, describeRevoke } from './describeAccess';
import { getSystemRoot, readWindowsUser } from '../../node/windowsUser';
import type { WindowsUser } from '../../node/windowsUser';
import { registerCommand } from '../../platform/commands';
import { offerErrorAction } from '../../platform/errorActions';
import type { ArchiveModel } from '../../services/archives/archiveModel';

const GRANTED_KEY = `${SCHEME}.grantedAccess`;

const GRANT_ACTION = vscode.l10n.t('Allow Changes…');

interface RevokeItem extends vscode.QuickPickItem {
  target: string;
  isFolder: boolean;
}

const reportUnchanged = (result: AccessResult, failed: string): void => {
  if (result.kind === 'cancelled') {
    void vscode.window.showInformationMessage(
      vscode.l10n.t('The administrator prompt was declined. Nothing was changed.'),
    );
  } else if (result.kind === 'failed') {
    void vscode.window.showErrorMessage(`${failed}: ${result.message}`);
  }
};

export const registerFileAccessCommands = (
  context: vscode.ExtensionContext,
  archives: ArchiveModel,
): void => {
  const getGranted = (): GrantedAccess => {
    const held = context.globalState.get<Partial<GrantedAccess>>(GRANTED_KEY, {});

    return { files: held.files ?? [], folders: held.folders ?? [] };
  };

  const record = (plan: AccessPlan): Thenable<void> =>
    context.globalState.update(GRANTED_KEY, recordAccessPlan(getGranted(), plan));

  const isReadOnly = (filePath: string): boolean => archives.isReadOnlyUri(vscode.Uri.file(filePath));

  const readUser = async (failed: string): Promise<WindowsUser | undefined> => {
    const user = await readWindowsUser(getSystemRoot(process.env));

    if (!user) {
      void vscode.window.showErrorMessage(vscode.l10n.t('{0}: bigFS could not read your Windows user from whoami.', failed));
    }

    return user;
  };

  const runPlan = (plan: AccessPlan, user: WindowsUser, allowed: readonly string[], progress: string) =>
    vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: progress }, () =>
      applyAccessPlan(plan, user, allowed, { run: runLaunch, systemRoot: getSystemRoot(process.env) }),
    );

  const pickFile = async (): Promise<string | undefined> => {
    const [install] = archives.getInstallFolders();
    const picked = await vscode.window.showOpenDialog({
      title: vscode.l10n.t('Allow changes to which file in a game folder?'),
      canSelectMany: false,
      openLabel: vscode.l10n.t('Choose'),
      defaultUri: install ? vscode.Uri.file(install) : undefined,
    });

    return picked?.[0]?.fsPath;
  };

  const grant = async (target?: unknown, retry?: () => Thenable<unknown>): Promise<void> => {
    const failed = vscode.l10n.t('Nothing was allowed');

    if (process.platform !== 'win32') {
      void vscode.window.showInformationMessage(vscode.l10n.t('Changing file permissions is only offered on Windows.'));
      return;
    }

    await archives.whenReady();
    const chosen = typeof target === 'string' ? target : await pickFile();

    if (!chosen) {
      return;
    }

    const installs = archives.getInstallFolders();
    const checked = await checkGrantTarget(chosen, installs);
    const refusal =
      checked.kind === 'refused'
        ? checked.reason
        : isReadOnly(chosen) || isReadOnly(checked.path)
          ? vscode.l10n.t('{0} came with the game, and bigFS keeps the game\'s own archives read-only.', path.basename(chosen))
          : undefined;

    if (refusal || checked.kind === 'refused') {
      void vscode.window.showErrorMessage(`${failed}: ${refusal}`);
      return;
    }

    const filePath = checked.path;

    const missing = await findMissingAccess(filePath);

    if (missing === 'busy') {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('{0} is open in another program (the game?); close it and try again.', path.basename(filePath)),
      );
      return;
    }

    if (missing === 'readOnlyAttribute') {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('{0} has its read-only attribute set; clear it under Properties in File Explorer and try again.', path.basename(filePath)),
      );
      return;
    }

    if (!missing.file && !missing.folder) {
      void vscode.window.showInformationMessage(
        vscode.l10n.t('Windows already lets your user change {0} and add files to its folder, so permissions are not what stopped the write.', path.basename(filePath)),
      );
      return;
    }

    const user = await readUser(failed);

    if (!user) {
      return;
    }

    const confirmed = await vscode.window.showWarningMessage(
      describeGrant(user.name, filePath, missing),
      { modal: true },
      vscode.l10n.t('Allow'),
    );

    if (confirmed !== vscode.l10n.t('Allow')) {
      return;
    }

    const plan = planGrant(filePath, missing);
    const result = await runPlan(plan, user, installs, vscode.l10n.t('Waiting for Windows to approve the change…'));

    if (result.kind !== 'changed') {
      reportUnchanged(result, failed);
      return;
    }

    await record(plan);

    const after = await findMissingAccess(filePath);

    if (typeof after !== 'string' && (after.file || after.folder)) {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('Windows applied the change, but {0} still cannot be saved: another permission may deny it. Run VS Code as administrator or keep the mod outside Program Files.', path.basename(filePath)),
      );
      return;
    }

    if (retry) {
      await retry();
      return;
    }

    void vscode.window.showInformationMessage(
      vscode.l10n.t('bigFS can now save {0}. Try again now.', path.basename(filePath)),
    );
  };

  const revoke = async (): Promise<void> => {
    const failed = vscode.l10n.t('Nothing was removed');

    if (process.platform !== 'win32') {
      void vscode.window.showInformationMessage(vscode.l10n.t('Changing file permissions is only offered on Windows.'));
      return;
    }

    const held = getGranted();
    const items: RevokeItem[] = [
      ...held.folders.map((folder) => ({
        label: vscode.l10n.t('Add files to {0}', path.basename(folder) || folder),
        description: folder,
        target: folder,
        isFolder: true,
      })),
      ...held.files.map((file) => ({
        label: vscode.l10n.t('Change {0}', path.basename(file)),
        description: file,
        target: file,
        isFolder: false,
      })),
    ];

    if (!items.length) {
      void vscode.window.showInformationMessage(vscode.l10n.t('bigFS has given no permissions, so there are none to remove.'));
      return;
    }

    const picked = await vscode.window.showQuickPick(items, {
      title: vscode.l10n.t('Remove which permissions bigFS gave?'),
      canPickMany: true,
      ignoreFocusOut: true,
    });

    if (!picked?.length) {
      return;
    }

    const exists = async ({ target }: RevokeItem) => Boolean(await stat(target).catch(() => undefined));
    const present = (await Promise.all(picked.map(async (item) => ((await exists(item)) ? item : undefined))))
      .filter((item): item is RevokeItem => item !== undefined);
    const gone = picked.filter((item) => !present.includes(item));
    const toPlan = (chosen: readonly RevokeItem[]): AccessPlan => ({
      change: 'revoke',
      files: chosen.filter(({ isFolder }) => !isFolder).map(({ target }) => target),
      folders: chosen.filter(({ isFolder }) => isFolder).map(({ target }) => target),
    });

    await record(toPlan(gone));

    if (!present.length) {
      void vscode.window.showInformationMessage(vscode.l10n.t('Those files and folders are gone, so there was nothing to remove.'));
      return;
    }

    const plan = toPlan(present);
    const user = await readUser(failed);

    if (!user) {
      return;
    }

    const confirmed = await vscode.window.showWarningMessage(
      describeRevoke(user.name, plan.files, plan.folders),
      { modal: true },
      vscode.l10n.t('Remove'),
    );

    if (confirmed !== vscode.l10n.t('Remove')) {
      return;
    }

    const result = await runPlan(plan, user, [...held.files, ...held.folders], vscode.l10n.t('Waiting for Windows to approve removing the permissions…'));

    if (result.kind !== 'changed') {
      reportUnchanged(result, failed);
      return;
    }

    await record(plan);
    void vscode.window.showInformationMessage(vscode.l10n.t('The permissions bigFS gave were removed.'));
  };

  context.subscriptions.push(
    registerCommand('bigfs.grantFileAccess', (target?: unknown) => grant(target)),
    registerCommand('bigfs.revokeFileAccess', () => revoke()),
    offerErrorAction((error, retry) => {
      const filePath = findGrantableFile(error, archives.getInstallFolders(), isReadOnly);

      return filePath ? { title: GRANT_ACTION, run: () => grant(filePath, retry) } : undefined;
    }),
  );
};
