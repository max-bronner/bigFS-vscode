import {
  CodeAction,
  CodeActionKind,
  Range,
  WorkspaceEdit,
  workspace, l10n,
} from 'vscode';
import type { Uri } from 'vscode';
import type { CodeActionProvider, Diagnostic, TextDocument } from 'vscode';
import type { SageIniDocuments } from '../../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../../services/ini/sageIniIndex';
import { findClosestNames, findMissingEndLine } from '../../../formats/ini/sageIniFormat';
import {
  findGameTextLabels,
  parseMissingTextLabel,
  createPlaceholderText,
} from '../../../game/text/gameTextLabels';
import { formatStrRecord } from '../../../formats/str/sageStringRecords';
import type { SageDocument } from '../../../formats/ini/sageIniParser';
import {
  isMissingAssetMessage,
  parseSuggestedAssetNames,
} from '../../../formats/ini/sageIniAssets';
import { l10n as coreL10n } from '../../../core/l10n';

const findStringTable = async (
  parsed: SageDocument,
  index: SageIniIndex,
): Promise<Uri | undefined> => {
  for (const label of findGameTextLabels(parsed)) {
    const place = index.findString(label.text);

    if (place && /\.str$/i.test(place.uri.path)) {
      return place.uri;
    }
  }

  const [loose] = await workspace.findFiles('**/*.{str,STR}', undefined, 1);

  return loose;
};

export const createSageIniCodeActionProvider = (
  documents: SageIniDocuments,
  index: SageIniIndex,
): CodeActionProvider => ({
  async provideCodeActions(document: TextDocument, _range: Range, context) {
    const ours = context.diagnostics.filter(
      (diagnostic) =>
        diagnostic.source === 'bigFS' ||
        (diagnostic.source === 'bigFS validation' &&
          isMissingAssetMessage(diagnostic.message)),
    );

    if (!ours.length) {
      return [];
    }

    const [parsed, schema] = await Promise.all([
      documents.parse(document),
      documents.getSchema(),
    ]);
    let allLines: string[] | undefined;
    const getLines = (): string[] =>
      (allLines ??= Array.from(
        { length: document.lineCount },
        (_, line) => document.lineAt(line).text,
      ));
    const actions: CodeAction[] = [];
    const fix = (
      title: string,
      diagnostic: Diagnostic,
      build: (edit: WorkspaceEdit) => void,
      preferred = false,
    ) => {
      const action = new CodeAction(title, CodeActionKind.QuickFix);
      const edit = new WorkspaceEdit();

      build(edit);
      action.edit = edit;
      action.diagnostics = [diagnostic];
      action.isPreferred = preferred;
      actions.push(action);
    };

    for (const diagnostic of ours) {
      const line = diagnostic.range.start.line;
      const message = diagnostic.message;

      if (coreL10n.match('\'{0}\' is never closed with End', message)) {
        const lines = getLines();
        const at = findMissingEndLine(lines, line);
        const indent = lines[line].slice(
          0,
          lines[line].length - lines[line].trimStart().length,
        );
        const eol = document.eol === 2 ? '\r\n' : '\n';

        fix(
          l10n.t('Add the missing End'),
          diagnostic,
          (edit) =>
            at >= lines.length
              ? edit.insert(
                  document.uri,
                  document.lineAt(lines.length - 1).range.end,
                  `${eol}${indent}End`,
                )
              : edit.insert(
                  document.uri,
                  document.lineAt(at).range.start,
                  `${indent}End${eol}`,
                ),
          true,
        );
      } else if (message === coreL10n.t('End with no block open to close')) {
        fix(
          l10n.t('Remove this End'),
          diagnostic,
          (edit) =>
            edit.delete(
              document.uri,
              document.lineAt(line).rangeIncludingLineBreak,
            ),
          true,
        );
      } else if (coreL10n.match('\'{0}\' is not a block or field {1} reads {2}', message)) {
        const statement = parsed.statements.find(
          (candidate) => candidate.line === line,
        );

        if (statement) {
          const known = schema
            .getContextKeywords(statement.context)
            .map((keyword) => keyword.name);

          for (const name of findClosestNames(statement.keyword.text, known)) {
            fix(l10n.t('Change to \'{0}\'', name), diagnostic, (edit) =>
              edit.replace(document.uri, diagnostic.range, name),
            );
          }
        }
      } else if (isMissingAssetMessage(message)) {
        parseSuggestedAssetNames(message).forEach((name, place) =>
          fix(
            l10n.t('Change to \'{0}\'', name),
            diagnostic,
            (edit) => edit.replace(document.uri, diagnostic.range, name),
            place === 0,
          ),
        );
      } else if (parseMissingTextLabel(message)) {
        const label = parseMissingTextLabel(message)!;
        const table = await findStringTable(parsed, index);

        if (table) {
          const target = await workspace.openTextDocument(table);
          const eol = target.eol === 2 ? '\r\n' : '\n';
          const last = target.lineAt(target.lineCount - 1);
          const name = table.path.slice(table.path.lastIndexOf('/') + 1);

          fix(
            l10n.t('Add \'{0}\' to {1}', label, name),
            diagnostic,
            (edit) =>
              edit.insert(
                table,
                last.range.end,
                (last.text ? eol : '') +
                  formatStrRecord(label, createPlaceholderText(label), eol),
              ),
            true,
          );
        }
      } else {
        const unresolved = /^No (.+) named '(.+)' is defined/.exec(message);

        if (unresolved) {
          const names = unresolved[1]
            .split(' or ')
            .flatMap((namespace) => index.getNames(namespace));

          for (const name of findClosestNames(unresolved[2], names)) {
            fix(l10n.t('Change to \'{0}\'', name), diagnostic, (edit) =>
              edit.replace(document.uri, diagnostic.range, name),
            );
          }
        }
      }
    }

    return actions;
  },
});

export const SAGE_INI_CODE_ACTION_KINDS = [CodeActionKind.QuickFix];
