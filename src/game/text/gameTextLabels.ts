import { stripComment, tokenize } from '../../formats/ini/sageIniParser';
import type { SageDocument } from '../../formats/ini/sageIniParser';
import { l10n } from '../../core/l10n';

const LABEL = /^[A-Z][A-Z0-9_]{2,}:[A-Za-z_][\w.-]*$/;

export interface LabelToken {
  text: string;
  line: number;
  start: number;
  end: number;
}

export const findGameTextLabels = (parsed: SageDocument): LabelToken[] =>
  parsed.statements.flatMap((statement) =>
    statement.kind === 'field'
      ? statement.values
          .filter((value) => LABEL.test(value.text))
          .map((value) => ({
            text: value.text,
            line: statement.line,
            start: value.start,
            end: value.end,
          }))
      : [],
  );

export const findLabelsInText = (text: string): string[] =>
  text.split(/\r?\n/).flatMap((line) =>
    tokenize(stripComment(line))
      .slice(1)
      .map((token) => token.text)
      .filter((word) => LABEL.test(word)),
  );

export const formatMissingTextMessage = (label: string): string =>
  l10n.t('No game text for \'{0}\' in any string table', label);

export const parseMissingTextLabel = (message: string): string | undefined =>
  l10n.match('No game text for \'{0}\' in any string table', message)?.[0] || undefined;

export const createPlaceholderText = (label: string): string =>
  label
    .slice(label.indexOf(':') + 1)
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .trim();
