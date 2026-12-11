import type { Uri } from 'vscode';
import { findAssetReferences } from '../../formats/ini/sageIniAssets';
import { isFragmentPath, parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageDocument } from '../../formats/ini/sageIniParser';
import { findSageIniProblems } from '../../formats/ini/sageIniProblems';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { findUnresolvedReferences } from '../../formats/ini/sageIniReferenceCheck';
import type { AgentToolContext } from './agentTool';

export type IniFindingKind = 'grammar' | 'unresolved' | 'string' | 'asset';

export interface IniFinding {
  kind: IniFindingKind;
  severity: 'error' | 'warning' | 'info';
  line: number;
  start: number;
  message: string;
}

export interface IniCheckOptions {
  hasReferences: boolean;
  hasStrings?: boolean;
  assetNames?: Set<string>;
}

const LABEL_PATTERN = /^[A-Za-z][A-Za-z0-9_]*:[A-Za-z_][^\s"]*$/;

const findLabels = (parsed: SageDocument): { label: string; line: number; start: number }[] =>
  parsed.statements.flatMap((statement) =>
    statement.kind === 'field' && statement.values.length === 1 && LABEL_PATTERN.test(statement.values[0].text)
      ? [{ label: statement.values[0].text, line: statement.line, start: statement.values[0].start }]
      : [],
  );

export const checkIniText = (
  context: Pick<AgentToolContext, 'index'>,
  uri: Uri,
  text: string,
  schema: SageIniSchema,
  { hasReferences, hasStrings = false, assetNames }: IniCheckOptions,
): IniFinding[] => {
  const parsed = parseSageIni(text.split(/\r?\n/), schema, { isFragment: isFragmentPath(uri.path) });
  const findings: IniFinding[] = findSageIniProblems(parsed, schema).map(({ line, start, message, severity }) => ({
    kind: 'grammar',
    severity: severity === 'hint' ? 'info' : severity,
    line,
    start,
    message,
  }));

  if (hasReferences) {
    findings.push(
      ...findUnresolvedReferences(
        parsed,
        schema,
        {
          findMacro: (name) => context.index.findMacro(name, uri),
          findDefinitions: (namespace, name) => context.index.findDefinitions(namespace, name, uri),
          countDefinitions: (namespace) => context.index.countDefinitions(namespace),
        },
        true,
      ).map(({ name, line, start, namespaces }): IniFinding => ({
        kind: 'unresolved',
        severity: 'info',
        line,
        start,
        message: `No ${namespaces.join(' or ')} named '${name}' is defined in this load order`,
      })),
    );
  }
  if (hasReferences && hasStrings) {
    findings.push(
      ...findLabels(parsed)
        .filter(({ label }) => !context.index.findString(label, uri))
        .map(({ label, line, start }): IniFinding => ({
          kind: 'string',
          severity: 'warning',
          line,
          start,
          message: `No string ${label} in this load order's string table: the game shows it as missing text`,
        })),
    );
  }
  if (assetNames) {
    findings.push(
      ...findAssetReferences(parsed)
        .filter(({ candidates }) => candidates.every((candidate) => !assetNames.has(candidate)))
        .map(({ kind, name, line, start, candidates }): IniFinding => ({
          kind: 'asset',
          severity: 'warning',
          line,
          start,
          message: `${kind} '${name}' is in no archive or folder of this load order (looked for ${candidates.slice(0, 2).join(' or ')}${candidates.length > 2 ? ' or another texture format' : ''})`,
        })),
    );
  }
  return findings.sort((a, b) => a.line - b.line || a.start - b.start);
};
