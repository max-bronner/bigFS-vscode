import * as vscode from 'vscode';
import os from 'os';
import path from 'path';
import { listBaseArchives } from '../../node/modDiff';
import {
  getDefaultPackageFolder,
  buildOverrideReport,
  renderOverrideReport,
  isSkippedFromPackage,
} from '../../node/modPackage';
import type { Delivery, OverrideReport } from '../../node/modPackage';
import { getPackedArchives } from '../../services/archives/packagedOutputs';
import { decodeWindows1252 } from '../../core/windows1252';
import { diagnoseIniText } from '../../services/ini/diagnoseIniText';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { findBaseGameFolders } from '../../services/archives/baseGameFolders';
import { listFiles, packFolderInto } from './modCommands';
import { registerCommand } from '../../platform/commands';
import { settings } from '../../platform/settings';

export interface PackageRequest {
  folder: vscode.Uri;
  name: string;
  delivery: Delivery;
  target?: vscode.Uri;
  confirm?: boolean;
}

const getBaseFolder = async (): Promise<string | undefined> => {
  const configured = settings.baseGameFolder.get();

  if (configured) {
    return configured;
  }

  const [picked] =
    (await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      openLabel: vscode.l10n.t('Use as Base Game'),
      title: vscode.l10n.t('The install folder of the unmodded game'),
    })) ?? [];

  if (picked) {
    await settings.baseGameFolder.update(picked.fsPath, vscode.ConfigurationTarget.Global);
  }

  return picked?.fsPath;
};

const findBaseLayers = async (): Promise<string[]> =>
  (await getBaseFolder()) ? findBaseGameFolders() : [];

const findIniErrors = async (
  files: { uri: vscode.Uri; relativePath: string }[],
  documents: SageIniDocuments,
) => {
  const schema = await documents.getSchema();
  const errors: { path: string; line: number; message: string }[] = [];

  for (const { uri, relativePath } of files) {
    if (!/\.(ini|inc)$/i.test(relativePath)) {
      continue;
    }

    try {
      const text = decodeWindows1252(await vscode.workspace.fs.readFile(uri));

      for (const diagnostic of diagnoseIniText(text, relativePath, schema)) {
        if (diagnostic.severity === vscode.DiagnosticSeverity.Error) {
          errors.push({
            path: relativePath,
            line: diagnostic.range.start.line,
            message: diagnostic.message,
          });
        }
      }
    } catch {
    }
  }

  return errors;
};

const askPackageRequest = async (): Promise<PackageRequest | undefined> => {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const folder =
    folders.length === 1
      ? folders[0].uri
      : (
          await vscode.window.showOpenDialog({
            canSelectFiles: false,
            canSelectFolders: true,
            defaultUri: folders[0]?.uri,
            openLabel: vscode.l10n.t('Package'),
            title: vscode.l10n.t('The mod folder to package'),
          })
        )?.[0];

  if (!folder) {
    return undefined;
  }

  const name = await vscode.window.showInputBox({
    title: vscode.l10n.t('Package mod: archive name'),
    prompt:
      vscode.l10n.t('In the game folder an archive overrides only those whose names sort after it: start the name with _ to sort first'),
    value: `__${path.basename(folder.fsPath)}.big`,
    validateInput: (value) =>
      /^[^\\/:*?"<>|]+\.big$/i.test(value)
        ? undefined
        : vscode.l10n.t('A file name ending in .big'),
  });

  if (!name) {
    return undefined;
  }

  const delivery = await vscode.window.showQuickPick(
    [
      {
        label: vscode.l10n.t('Copied into the game folder'),
        detail: vscode.l10n.t('Loads by its name among the game\'s own archives'),
        delivery: 'gameFolder' as const,
      },
      {
        label: vscode.l10n.t('Loaded with -mod'),
        detail: vscode.l10n.t('A layer of its own, before the game: wins whatever its name'),
        delivery: 'modFolder' as const,
      },
    ],
    { title: vscode.l10n.t('Package mod: how players install it') },
  );

  return delivery && { folder, name, delivery: delivery.delivery };
};

export const registerPackageMod = (
  documents: SageIniDocuments,
  archiveModel: ArchiveModel,
): vscode.Disposable =>
  registerCommand(
    'bigfs.packageMod',
    async (
      given?: PackageRequest,
    ): Promise<{ report: OverrideReport; packed: number } | undefined> => {
      const request = given ?? (await askPackageRequest());

      if (!request) {
        return undefined;
      }

      const layers = await findBaseLayers();
      const listed = (await listFiles(request.folder)).filter(
        (file) => !isSkippedFromPackage(file.relativePath),
      );
      const files = listed.map((file) => file.relativePath);
      const archives = layers.length
        ? (await listBaseArchives(layers, { exclude: getPackedArchives() }))
            .archives
        : [];
      const report = buildOverrideReport(
        files,
        request.name,
        archives,
        request.delivery,
      );
      const problems = await findIniErrors(listed, documents);

      if (request.confirm !== false) {
        const document = await vscode.workspace.openTextDocument({
          language: 'markdown',
          content: renderOverrideReport(
            report,
            request.name,
            request.delivery,
            problems,
            layers.length > 0,
          ),
        });

        await vscode.commands.executeCommand(
          'markdown.showPreviewToSide',
          document.uri,
        );

        const choice = await vscode.window.showInformationMessage(
          vscode.l10n.t('{0} files: {1} override the game, {2} new, {3} ignored; {4} INI errors.', files.length, report.overrides.length, report.added.length, report.ignored.length, problems.length),
          { modal: true, detail: vscode.l10n.t('The full report is open beside the editor.') },
          vscode.l10n.t('Pack'),
        );

        if (choice !== vscode.l10n.t('Pack')) {
          return { report, packed: 0 };
        }
      }

      const target =
        request.target ??
        (await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.file(
            path.join(
              getDefaultPackageFolder(request.folder.fsPath, layers, os.homedir()),
              request.name,
            ),
          ),
          filters: { 'BIG archive': ['big'] },
          saveLabel: vscode.l10n.t('Pack'),
        }));

      if (!target) {
        return { report, packed: 0 };
      }

      if (archiveModel.isReadOnlyUri(target)) {
        void vscode.window.showErrorMessage(
          vscode.l10n.t('{0} was not packed: {1} is one of the game\'s own archives, which bigFS keeps read-only. Save it under another name or folder, or turn off the bigfs.protectGameArchives setting.', path.basename(target.fsPath), target.fsPath),
        );

        return { report, packed: 0 };
      }

      const packed = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: vscode.l10n.t('Packing {0}', path.basename(target.fsPath)),
        },
        () => packFolderInto(request.folder, target, isSkippedFromPackage),
      );

      archiveModel.getArchiveByPath(target.fsPath)?.forgetFileStamp();

      void vscode.window.showInformationMessage(
        vscode.l10n.t('Packed {0} files into {1}.', packed, path.basename(target.fsPath)),
      );
      return { report, packed };
    },
  );
