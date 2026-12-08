import {
  ProgressLocation,
  commands,
  languages,
  window,
  workspace, l10n,
} from 'vscode';
import type { Diagnostic, Disposable, Uri } from 'vscode';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { getFileNodes } from '../../services/archives/virtualTree';
import { getNodeUri } from '../../services/archives/nodeAddress';
import { formatCount } from '../../core/messages';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import { decodeIniText } from '../../core/windows1252';
import type { EntryLocator } from '../../services/entryLocator';
import { getAssetNamesToCheck } from '../../services/ini/sageIniAssetCheck';
import { diagnoseIniText } from '../../services/ini/diagnoseIniText';
import { registerCommand } from '../../platform/commands';

const INI_PATTERN = /\.(ini|inc|bhav)$/i;

export const registerSageIniValidation = (
  documents: SageIniDocuments,
  archiveModel: ArchiveModel,
  locator?: EntryLocator,
): Disposable[] => {
  const collection = languages.createDiagnosticCollection(
    'sage-ini-validation',
  );

  const validate = async (): Promise<void> => {
    const schema = await documents.getSchema();
    const assetNames = await getAssetNamesToCheck(locator);
    const results: [Uri, Diagnostic[]][] = [];
    let fileCount = 0;

    const completed = await window.withProgress(
      {
        location: ProgressLocation.Notification,
        title: l10n.t('Validating INI files'),
        cancellable: true,
      },
      async (progress, token) => {
        for (const root of archiveModel.getArchiveRoots()) {
          if (token.isCancellationRequested) {
            return false;
          }

          progress.report({ message: root.name });

          try {
            await archiveModel.loadArchiveOf(root);
          } catch {
            continue;
          }

          const nodes = getFileNodes(root).filter((node) =>
            INI_PATTERN.test(node.name),
          );

          await archiveModel.readFiles(
            nodes.map((node) => ({ node })),
            async ({ node }, content) => {
              fileCount += 1;
              results.push([
                getNodeUri(node),
                diagnoseIniText(
                  decodeIniText(content),
                  node.entryPath,
                  schema,
                  assetNames,
                ),
              ]);
            },
          );
        }

        progress.report({ message: l10n.t('loose files') });

        for (const uri of await workspace.findFiles(
          '**/*.{ini,inc,bhav,INI,INC,BHAV}',
          '**/node_modules/**',
        )) {
          if (token.isCancellationRequested) {
            return false;
          }

          fileCount += 1;
          results.push([
            uri,
            diagnoseIniText(
              decodeIniText(await workspace.fs.readFile(uri)),
              uri.path,
              schema,
              assetNames,
            ),
          ]);
        }

        return !token.isCancellationRequested;
      },
    );

    if (!completed) {
      return;
    }

    collection.clear();
    collection.set(results.filter(([, diagnostics]) => diagnostics.length));

    const problems = results.reduce(
      (total, [, diagnostics]) => total + diagnostics.length,
      0,
    );

    if (problems) {
      window.showWarningMessage(
        l10n.t('{0} in {1} checked; see the Problems panel.', formatCount(problems, l10n.t('problem'), l10n.t('problems')), formatCount(fileCount, l10n.t('file'), l10n.t('files'))),
      );
      await commands.executeCommand('workbench.actions.view.problems');
    } else {
      window.showInformationMessage(
        l10n.t('No problems in {0}.', formatCount(fileCount, l10n.t('INI file'), l10n.t('INI files'))),
      );
    }
  };

  return [
    collection,
    registerCommand('bigfs.validateIni', validate),
  ];
};
