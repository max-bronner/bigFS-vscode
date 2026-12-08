import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import { isFragmentPath, parseSageIni } from '../../formats/ini/sageIniParser';
import { findSageIniProblems } from '../../formats/ini/sageIniProblems';
import { findUnresolvedReferences } from '../../formats/ini/sageIniReferenceCheck';
import { getGameFiles } from '../../game/install/gameView';
import { AgentToolError, defineAgentTool } from './agentTool';
import { formatMoreLine } from './formatToolResult';
import { FOLDER_INPUT, resolveToolFolder } from './resolveToolFolder';
import { waitForIndex } from './waitForIndex';

const PROBLEM_CAP = 100;

const checkIni = defineAgentTool<{ path: string; folder?: string }>({
  name: 'bigfs_checkIni',
  displayName: 'Check INI File',
  toolReferenceName: 'bigfsCheckIni',
  userDescription: 'Checks an INI file the way the editor does: grammar problems and names nothing defines.',
  modelDescription:
    'Checks one SAGE INI file the way bigFS\'s editor diagnostics do, including unsaved edits: unknown blocks, fields and module types, unclosed blocks and other grammar problems, then every reference value (a Weapon, CommandSet, Upgrade, FXList, ...) that names nothing defined in the file\'s load order. ' +
    'Run it after every edit. path is a path on disk, an address another bigfs tool returned, or a game path ("data/ini/object/x.ini") resolved in the folder\'s load order. Returns file:line:column, severity and message.',
  tags: ['bigfs', 'sage-ini', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path on disk, a bigfs: address, or a game path.', minLength: 1, maxLength: 1000 },
      folder: FOLDER_INPUT,
    },
    required: ['path'],
    additionalProperties: false,
  },
  isReadOnly: true,
  narrowHint: 'Fix the first problems and check again.',
  describeInvocation: ({ path }) => l10n.t('Checking {0}', path),
  run: async ({ path, folder }, context, token) => {
    const resolved = resolveToolFolder(context, folder);

    let uri = context.parseAddress(path);

    if (!uri) {
      const wanted = path.replace(/\\/g, '/').toLowerCase().replace(/^\/+/, '');
      const node = getGameFiles(await context.getGameRoot(resolved.from)).find(
        (each) => each.path === wanted,
      );

      if (!node) {
        throw new AgentToolError([resolved.header, `No file ${path} in this load order. Give a path on disk, an address from another bigfs tool, or an exact game path.`].join('\n'));
      }
      uri = context.getRefUri(node.winner!.ref);
    }

    let text: string;

    try {
      text = await context.readText(uri);
    } catch {
      throw new AgentToolError(`${path} could not be read.`);
    }

    const schema = await context.getSchema();
    const place = context.describeFile(uri);
    const parsed = parseSageIni(text.split(/\r?\n/), schema, { isFragment: isFragmentPath(uri.path) });
    const problems = findSageIniProblems(parsed, schema).map(
      ({ line, start, message, severity }) => ({ line, start, severity: severity === 'hint' ? 'info' : severity, message }),
    );
    const waited = await waitForIndex(context, token).then(
      () => undefined,
      (error: Error) => error.message,
    );
    const unresolved = waited
      ? []
      : findUnresolvedReferences(
          parsed,
          schema,
          {
            findMacro: (name) => context.index.findMacro(name, uri),
            findDefinitions: (namespace, name) => context.index.findDefinitions(namespace, name, uri),
            countDefinitions: (namespace) => context.index.countDefinitions(namespace),
          },
          true,
        ).map(({ name, line, start, namespaces }) => ({
          line,
          start,
          severity: 'info',
          message: `No ${namespaces.join(' or ')} named '${name}' is defined in this load order`,
        }));
    const all = [...problems, ...unresolved].sort((a, b) => a.line - b.line || a.start - b.start);
    const name = place.gamePath ?? place.address;
    const lines = [`${name}  [${place.container}]  checked against the ${schema.game} grammar${waited ? '; references not checked: the index is still building' : ''}`];

    if (!all.length) {
      lines.push('No problems found.');
    } else {
      lines.push(`${formatCount(problems.length, 'grammar problem')}, ${formatCount(unresolved.length, 'unresolved name')}:`);
      lines.push(...all.slice(0, PROBLEM_CAP).map(({ line, start, severity, message }) => `${name}:${line + 1}:${start + 1}  ${severity}  ${message}`));
      lines.push(formatMoreLine(Math.min(all.length, PROBLEM_CAP), all.length, 'Fix the first problems and check again.'));
    }
    return lines.filter(Boolean).join('\n');
  },
});

export const CHECK_TOOLS = [checkIni];
