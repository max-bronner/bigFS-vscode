import * as vscode from 'vscode';
import {
  BulkQueryError,
  planBulkChangesAcross,
  compileBulkQuery,
} from '../../game/ini-tools/bulkEdit';
import type { BulkQuery, BulkSource } from '../../game/ini-tools/bulkEdit';
import { isFragmentPath, parseSageIni } from '../../formats/ini/sageIniParser';
import { resolveIncludeUri } from '../../services/ini/sageIniInclude';
import {
  isArchiveUri,
  listArchiveEntries,
  offerOverride,
  readEntryText,
  restoreEntries,
  saveEntryTexts,
} from '../../services/ini/archiveText';
import { replaceInLines } from '../../formats/ini/iniTextEdits';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import { readWorkspaceText } from '../../services/ini/workspaceText';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { registerCommand } from '../../platform/commands';
import { formatCount } from '../../core/messages';

const LAST_QUERY = 'bigfs.bulkEdit.lastQuery';

const STEPS: {
  key: keyof BulkQuery;
  title: string;
  prompt: string;
  placeHolder: string;
}[] = [
  {
    key: 'blocks',
    title: vscode.l10n.t('Which blocks?'),
    prompt: vscode.l10n.t('A top-level keyword, and a name pattern with * and ? if you like'),
    placeHolder: vscode.l10n.t('Object *Archer*'),
  },
  {
    key: 'where',
    title: vscode.l10n.t('Only where… (optional)'),
    prompt:
      vscode.l10n.t('Conditions on the block\'s fields, separated by ;  —  = equals, ~ has the value, != !~, and < <= > >= on numbers'),
    placeHolder: vscode.l10n.t('Side = Rohan; KindOf ~ INFANTRY'),
  },
  {
    key: 'field',
    title: vscode.l10n.t('Which field?'),
    prompt:
      vscode.l10n.t('A field, Module/Field to name the module (keyword, type or tag), Field[2] for its second value only'),
    placeHolder: 'ActiveBody/MaxHealth',
  },
  {
    key: 'formula',
    title: vscode.l10n.t('New value'),
    prompt:
      vscode.l10n.t('A formula of x, the value now, and the block\'s own numeric fields by name; a whole number stays whole'),
    placeHolder: 'round(x * 1.1)',
  },
];

const askQuery = async (
  state: vscode.Memento,
): Promise<BulkQuery | undefined> => {
  const query: BulkQuery = {
    blocks: '',
    where: '',
    field: '',
    formula: 'x',
    ...state.get<BulkQuery>(LAST_QUERY),
  };

  for (const [index, step] of STEPS.entries()) {
    const answer = await vscode.window.showInputBox({
      title: vscode.l10n.t('Bulk edit INI values ({0}/{1}): {2}', index + 1, STEPS.length, step.title),
      prompt: step.prompt,
      placeHolder: step.placeHolder,
      value: query[step.key],
      ignoreFocusOut: true,
      validateInput: (value) => {
        try {
          compileBulkQuery({
            ...{ blocks: 'Object', where: '', field: 'X', formula: 'x' },
            [step.key]: value,
          });
          return undefined;
        } catch (error) {
          return error instanceof BulkQueryError ? error.message : undefined;
        }
      },
    });

    if (answer === undefined) {
      return undefined;
    }
    query[step.key] = answer;
  }
  await state.update(LAST_QUERY, query);
  return query;
};

export const registerBulkEdit = (
  context: vscode.ExtensionContext,
  documents: SageIniDocuments,
  archiveModel: ArchiveModel,
): vscode.Disposable =>
  registerCommand(
    'bigfs.bulkEditIni',
    async (given?: BulkQuery & { confirm?: boolean }) => {
      const query = given ?? (await askQuery(context.workspaceState));

      if (!query) {
        return undefined;
      }

      let compiled;

      try {
        compiled = compileBulkQuery(query);
      } catch (error) {
        void vscode.window.showErrorMessage(String((error as Error).message));
        return undefined;
      }

      const schema = await documents.getSchema();
      const files = await vscode.workspace.findFiles(
        '**/*.ini',
        '**/node_modules/**',
      );
      const edit = new vscode.WorkspaceEdit();
      const confirm = given?.confirm ?? true;
      const sources = new Map<string, BulkSource | undefined>();
      const read = async (uri: vscode.Uri) => {
        const key = uri.toString();

        if (!sources.has(key)) {
          sources.set(key, undefined);
          try {
            sources.set(key, {
              uri: key,
              document: parseSageIni(
                (isArchiveUri(uri) ? await readEntryText(uri) : await readWorkspaceText(uri)).split(/\r?\n/),
                schema,
                { isFragment: isFragmentPath(uri.path) },
              ),
            });
          } catch {
          }
        }
        return sources.get(key);
      };
      const readIncludes = async (source: BulkSource) => {
        for (const include of source.document.includes) {
          const target = resolveIncludeUri(
            vscode.Uri.parse(source.uri),
            include.path,
          );

          if (!sources.has(target.toString())) {
            const loaded = await read(target);

            if (loaded) {
              await readIncludes(loaded);
            }
          }
        }
      };
      const roots: BulkSource[] = [];

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: vscode.l10n.t('Finding values to change'),
        },
        async () => {
          const entries = await listArchiveEntries(archiveModel, /\.ini$/i);

          for (const uri of [...files, ...entries.map((entry) => entry.uri)]) {
            const source = await read(uri);

            if (source) {
              roots.push(source);
              await readIncludes(source);
            }
          }
        },
      );

      const result = planBulkChangesAcross(
        {
          sources: roots,
          include: (from, path) =>
            sources.get(
              resolveIncludeUri(vscode.Uri.parse(from.uri), path).toString(),
            ),
        },
        compiled,
      );
      const unwritable = result.changes.filter(
        (change) =>
          isArchiveUri(vscode.Uri.parse(change.uri)) &&
          archiveModel.isReadOnlyUri(vscode.Uri.parse(change.uri)),
      );
      const writable = result.changes.filter(
        (change) => !unwritable.includes(change),
      );
      const inArchives = writable.filter((change) =>
        isArchiveUri(vscode.Uri.parse(change.uri)),
      );
      const changed = writable.length;
      const blocks = result.blocks;
      const skipped = result.skipped;
      const touched = new Set(writable.map((change) => change.uri)).size;
      const readOnlyFiles = [
        ...new Set(unwritable.map((change) => change.uri)),
      ];

      for (const change of writable.filter(
        (each) => !inArchives.includes(each),
      )) {
        edit.replace(
          vscode.Uri.parse(change.uri),
          new vscode.Range(change.line, change.start, change.line, change.end),
          change.after,
          {
            needsConfirmation: confirm,
            label: change.block,
            description: vscode.l10n.t('{0} → {1}{2}', change.before, change.after, change.via ? ` (${change.via})` : ''),
          },
        );
      }

      const summary =
        vscode.l10n.t('{0} in {1}', formatCount(changed, vscode.l10n.t('value'), vscode.l10n.t('values')), formatCount(blocks, vscode.l10n.t('matching block'), vscode.l10n.t('matching blocks'))) +
        (touched ? vscode.l10n.t(' across {0}', formatCount(touched, vscode.l10n.t('file'), vscode.l10n.t('files'))) : '') +
        (result.redirected
          ? vscode.l10n.t('; {0} edited where defined (macro, included file or parent object)', result.redirected)
          : '') +
        (skipped ? vscode.l10n.t('; {0} left alone, not being numbers', skipped) : '') +
        (result.unresolved.length
          ? vscode.l10n.t('; {0} cannot be edited: {1}', result.unresolved.length, result.unresolved.slice(0, 3).join('; '))
          : '') +
        (unwritable.length
          ? vscode.l10n.t('; {0} in base game archives, which are read-only', unwritable.length)
          : '');

      if (unwritable.length) {
        void offerOverride(
          archiveModel,
          readOnlyFiles.map((uri) => vscode.Uri.parse(uri)),
          vscode.l10n.t(
            '{0} are defined in {1}, which are never changed. Override them in a folder of your mod, then run the edit again.',
            formatCount(unwritable.length, vscode.l10n.t('value'), vscode.l10n.t('values')),
            formatCount(readOnlyFiles.length, vscode.l10n.t('base game file'), vscode.l10n.t('base game files')),
          ),
        );
      }
      if (!changed) {
        void vscode.window.showInformationMessage(
          vscode.l10n.t('Nothing to change: {0}', summary),
        );
        return 0;
      }

      const archives = new Set(
        inArchives.map((change) => {
          const resolved = vscode.Uri.parse(change.uri);

          return archiveModel.getNode(resolved)?.archive.name ?? change.uri;
        }),
      );

      if (confirm) {
        void vscode.window.showInformationMessage(
          vscode.l10n.t('{0}. Review them in the refactor preview, then apply.', summary),
        );
      }
      if (
        confirm &&
        inArchives.length &&
        (await vscode.window.showWarningMessage(
          vscode.l10n.t('Save {0} into {1}?', formatCount(inArchives.length, vscode.l10n.t('value'), vscode.l10n.t('values')), formatCount(archives.size, vscode.l10n.t('archive'), vscode.l10n.t('archives'))),
          {
            modal: true,
            detail: vscode.l10n.t('{0}. Each archive is rewritten once; you can undo it afterwards.', [...archives].join(', ')),
          },
          vscode.l10n.t('Save'),
        )) !== vscode.l10n.t('Save')
      ) {
        return 0;
      }
      if (inArchives.length) {
        const byEntry = new Map<string, typeof inArchives>();

        for (const change of inArchives) {
          byEntry.set(change.uri, [...(byEntry.get(change.uri) ?? []), change]);
        }

        const texts = await Promise.all(
          [...byEntry].map(async ([uri, changes]) => {
            const target = vscode.Uri.parse(uri);

            return {
              uri: target,
              text: replaceInLines(await readEntryText(target), changes),
            };
          }),
        );
        const saved = await saveEntryTexts(archiveModel, texts);

        void vscode.window
          .showInformationMessage(
            vscode.l10n.t('Saved {0} into {1}.', formatCount(inArchives.length, vscode.l10n.t('value'), vscode.l10n.t('values')), formatCount(archives.size, vscode.l10n.t('archive'), vscode.l10n.t('archives'))),
            vscode.l10n.t('Undo'),
          )
          .then(async (answer) => {
            if (answer === vscode.l10n.t('Undo')) {
              await restoreEntries(archiveModel, saved);
            }
          });
      }
      if (!edit.size) {
        return changed;
      }
      await vscode.workspace.applyEdit(edit, { isRefactoring: true });
      return changed;
    },
  );
