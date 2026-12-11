import type { CancellationToken, Uri } from 'vscode';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import { isFragmentPath, parseSageIni } from '../../formats/ini/sageIniParser';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import { getGameFiles } from '../../game/install/gameView';
import type { GameViewNode } from '../archives/gameViewModel';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentToolContext } from './agentTool';
import { checkIniText } from './checkIniText';
import type { IniFinding } from './checkIniText';
import { formatMoreLine } from './formatToolResult';
import { MAP_TOOLS } from './mapTools';
import { FOLDER_INPUT, resolveToolFolder } from './resolveToolFolder';
import type { ToolFolder } from './resolveToolFolder';
import { CANCELLED, waitForIndex } from './waitForIndex';

const PROBLEM_CAP = 100;

const CHECK_PATH_MAX = 20;

const MOD_INI_MAX = 3000;

const MOD_MAP_MAX = 10;

const FINDING_DEFAULT = 40;
const FINDING_MAX = 200;

const MAP_LINE_CAP = 8;

const resolveCheckedFile = async (context: AgentToolContext, resolved: ToolFolder, path: string): Promise<Uri> => {
  const uri = context.parseAddress(path);

  if (uri) {
    return uri;
  }

  const wanted = path.replace(/\\/g, '/').toLowerCase().replace(/^\/+/, '');
  const node = getGameFiles(await context.getGameRoot(resolved.from)).find((each) => each.path === wanted);

  if (!node) {
    throw new AgentToolError([resolved.header, `No file ${path} in this load order. Give a path on disk, an address from another bigfs tool, or an exact game path.`].join('\n'));
  }
  return context.getRefUri(node.winner!.ref);
};

const checkOneFile = async (context: AgentToolContext, resolved: ToolFolder, path: string, token: CancellationToken): Promise<string[]> => {
  const uri = await resolveCheckedFile(context, resolved, path);
  let text: string;

  try {
    text = await context.readText(uri);
  } catch {
    throw new AgentToolError(`${path} could not be read.`);
  }

  const schema = await context.getSchema();
  const place = context.describeFile(uri);
  const waited = await waitForIndex(context, token).then(
    () => undefined,
    (error: Error) => error.message,
  );
  const all = checkIniText(context, uri, text, schema, { hasReferences: !waited });
  const problems = all.filter(({ kind }) => kind === 'grammar');
  const name = place.gamePath ?? place.address;
  const lines = [`${name}  [${place.container}]  checked against the ${schema.game} grammar${waited ? '; references not checked: the index is still building' : ''}`];

  if (!all.length) {
    lines.push('No problems found.');
  } else {
    lines.push(`${formatCount(problems.length, 'grammar problem')}, ${formatCount(all.length - problems.length, 'unresolved name')}:`);
    lines.push(...all.slice(0, PROBLEM_CAP).map(({ line, start, severity, message }) => `${name}:${line + 1}:${start + 1}  ${severity}  ${message}`));
    lines.push(formatMoreLine(Math.min(all.length, PROBLEM_CAP), all.length, 'Fix the first problems and check again.'));
  }
  return lines.filter(Boolean);
};

const checkIni = defineAgentTool<{ path?: string; paths?: string[]; folder?: string }>({
  name: 'bigfs_checkIni',
  displayName: 'Check INI File',
  toolReferenceName: 'bigfsCheckIni',
  userDescription: 'Checks an INI file the way the editor does: grammar problems and names nothing defines.',
  modelDescription:
    'Checks SAGE INI files the way bigFS\'s editor diagnostics do, including unsaved edits: unknown blocks, fields and module types, unclosed blocks and other grammar problems, then every reference value (a Weapon, CommandSet, Upgrade, FXList, ...) that names nothing defined in the file\'s load order. ' +
    'The writing bigfs tools check the files they write in their own answer; use this for files changed another way. path (or paths, up to 20) is a path on disk, an address another bigfs tool returned, or a game path ("data/ini/object/x.ini") resolved in the folder\'s load order. Returns file:line:column, severity and message. bigfs_checkMod checks a whole mod.',
  tags: ['bigfs', 'sage-ini', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path on disk, a bigfs: address, or a game path.', minLength: 1, maxLength: 1000 },
      paths: {
        type: 'array',
        description: 'Several files to check in one call, each as path takes it.',
        items: { type: 'string', minLength: 1, maxLength: 1000 },
        minItems: 1,
        maxItems: CHECK_PATH_MAX,
      },
      folder: FOLDER_INPUT,
    },
    additionalProperties: false,
  },
  isReadOnly: true,
  narrowHint: 'Fix the first problems and check again, or check fewer files at a time.',
  describeInvocation: ({ path, paths }) => l10n.t('Checking {0}', [...(path ? [path] : []), ...(paths ?? [])].join(', ')),
  run: async ({ path, paths, folder }, context, token) => {
    const wanted = [...(path ? [path] : []), ...(paths ?? [])];

    if (!wanted.length) {
      throw new AgentToolError('Give path, or paths with up to 20 files.');
    }

    const resolved = resolveToolFolder(context, folder);
    const sections: string[] = [];

    for (const each of wanted) {
      if (token.isCancellationRequested) {
        return CANCELLED;
      }
      sections.push((await checkOneFile(context, resolved, each, token)).join('\n'));
    }
    return sections.join('\n\n');
  },
});

interface ModFinding extends Omit<IniFinding, 'kind'> {
  kind: IniFinding['kind'] | 'duplicate';
  file: string;
}

const rankFinding = ({ kind, severity }: ModFinding): number =>
  severity === 'error' ? 0 : kind === 'unresolved' ? 1 : kind === 'duplicate' ? 2 : kind === 'grammar' && severity === 'warning' ? 3 : kind === 'string' ? 4 : kind === 'asset' ? 5 : 6;

const labelFinding = ({ kind, severity }: ModFinding): string =>
  kind === 'unresolved' ? 'unresolved' : kind === 'string' ? 'missing string' : kind === 'asset' ? 'missing art' : kind === 'duplicate' ? 'duplicate' : severity;

const isWonBy = (context: AgentToolContext, node: GameViewNode, sourceId: string): boolean =>
  context.describeFile(context.getRefUri(node.winner!.ref)).sourceId === sourceId;

const checkModMap = async (context: AgentToolContext, resolved: ToolFolder, node: GameViewNode, token: CancellationToken): Promise<string[]> => {
  const inspect = MAP_TOOLS.find(({ name }) => name === 'bigfs_inspectMap')!;

  try {
    const result = await inspect.run({ path: node.path, folder: resolved.source.label, sections: ['check'], limit: 5 }, context, token);
    const text = typeof result === 'string' ? result : result.text;

    return text.split('\n').slice(1, 1 + MAP_LINE_CAP).map((line) => `  ${line}`);
  } catch (error) {
    return [`  could not be checked: ${(error as Error).message}`];
  }
};

const checkMod = defineAgentTool<{ folder?: string; limit?: number; offset?: number }>({
  name: 'bigfs_checkMod',
  displayName: 'Check Mod',
  toolReferenceName: 'bigfsCheckMod',
  userDescription: 'Checks a whole mod for what would stop it loading or look wrong in game, and gives a verdict.',
  modelDescription:
    'Checks every file a mod folder adds or overrides, in its load order, and answers whether it will load: a verdict line, counts, then the findings, what stops loading first. ' +
    'It reports INI grammar problems, reference values naming nothing defined, definitions written twice in the mod, string labels the string table lacks, models, textures and sounds no archive or folder holds (when the asset check is on), the map check of the mod\'s maps, and mod files another layer shadows. ' +
    'Run it before saying a change is done. Results are paged: offset and limit page through the findings.',
  tags: ['bigfs', 'sage-ini', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      folder: { ...FOLDER_INPUT, description: 'The mod folder to check, by the name the explorer shows (or its path). Default: the highest layer, normally the mod.' },
      limit: { type: 'integer', description: `Findings to list, ${FINDING_DEFAULT} by default.`, minimum: 1, maximum: FINDING_MAX },
      offset: { type: 'integer', description: 'Findings to skip, to page on from an earlier call.', minimum: 0 },
    },
    additionalProperties: false,
  },
  isReadOnly: true,
  narrowHint: 'Page with offset and a lower limit.',
  describeInvocation: ({ folder }) => (folder ? l10n.t('Checking the mod {0}', folder) : l10n.t('Checking the mod')),
  run: async ({ folder, limit = FINDING_DEFAULT, offset = 0 }, context, token) => {
    const resolved = resolveToolFolder(context, folder);

    await waitForIndex(context, token);

    const sourceId = resolved.source.id;
    const files = getGameFiles(await context.getGameRoot(resolved.from));
    const own = files.filter((node) => isWonBy(context, node, sourceId));
    const shadowed = files.filter(
      (node) => !isWonBy(context, node, sourceId) && node.shadowed?.some((copy) => context.describeFile(context.getRefUri(copy.ref)).sourceId === sourceId),
    );
    const iniFiles = own.filter(({ path }) => /\.(ini|inc)$/.test(path));
    const maps = own.filter(({ path }) => path.endsWith('.map'));
    const schema = await context.getSchema();
    const assetNames = await context.listAssetNames(resolved.from);
    const findings: ModFinding[] = [];
    const definitions = new Map<string, { file: string; line: number }[]>();

    for (const node of iniFiles.slice(0, MOD_INI_MAX)) {
      if (token.isCancellationRequested) {
        return CANCELLED;
      }

      const uri = context.getRefUri(node.winner!.ref);
      let text: string;

      try {
        text = await context.readText(uri);
      } catch {
        findings.push({ kind: 'grammar', severity: 'error', line: 0, start: 0, message: 'The file could not be read', file: node.path });
        continue;
      }
      findings.push(
        ...checkIniText(context, uri, text, schema, { hasReferences: true, hasStrings: true, assetNames }).map((finding) => ({ ...finding, file: node.path })),
      );
      for (const block of parseSageIni(text.split(/\r?\n/), schema, { isFragment: isFragmentPath(node.path) }).blocks) {
        const name = block.name?.split(/\s+/)[0];

        if (name && schema.isEngineBlock(block.keyword)) {
          const key = `${toCanonicalNamespace(block.keyword)} ${name}`.toLowerCase();

          definitions.set(key, [...(definitions.get(key) ?? []), { file: node.path, line: block.startLine }]);
        }
      }
    }
    for (const [key, places] of definitions) {
      if (places.length > 1) {
        const [first, ...rest] = places;

        findings.push({
          kind: 'duplicate',
          severity: 'warning',
          line: rest[0].line,
          start: 0,
          message: `${key.split(' ')[1]} is defined ${places.length} times in the mod (first at ${first.file}:${first.line + 1}); the game reads only one`,
          file: rest[0].file,
        });
      }
    }

    const mapLines: string[] = [];

    for (const node of maps.slice(0, MOD_MAP_MAX)) {
      mapLines.push(`${node.path}:`, ...(await checkModMap(context, resolved, node, token)));
    }
    findings.sort((a, b) => rankFinding(a) - rankFinding(b) || a.file.localeCompare(b.file) || a.line - b.line);

    const blocking = findings.filter((finding) => rankFinding(finding) <= 1).length;
    const count = (kind: ModFinding['kind']) => findings.filter((finding) => finding.kind === kind).length;
    const shown = findings.slice(offset, offset + limit);

    return [
      resolved.header,
      `Mod files: ${formatCount(own.length, 'file')} the game loads from ${resolved.source.label} (${formatCount(iniFiles.length, 'INI file')}, ${formatCount(maps.length, 'map')})${iniFiles.length > MOD_INI_MAX ? `; the first ${MOD_INI_MAX} INI files checked` : ''}.`,
      blocking
        ? `Verdict: blocked. ${formatCount(blocking, 'finding')} would stop the mod loading or break what it adds: fix those first.`
        : `Verdict: likely loads. ${findings.length ? `${formatCount(findings.length, 'finding')} to look at.` : 'Nothing found.'}`,
      `Found: ${formatCount(findings.filter(({ severity, kind }) => severity === 'error' && kind === 'grammar').length, 'grammar error')}, ${formatCount(count('unresolved'), 'unresolved name')}, ${formatCount(count('duplicate'), 'duplicate definition')}, ${formatCount(findings.filter(({ severity, kind }) => severity !== 'error' && kind === 'grammar').length, 'grammar warning')}, ${formatCount(count('string'), 'missing string')}, ${assetNames ? formatCount(count('asset'), 'missing art file') : 'art not checked (the asset check is off)'}.`,
      ...(shown.length ? [`Findings ${offset + 1}-${offset + shown.length} of ${findings.length}, what stops loading first:`] : []),
      ...shown.map((finding) => `  ${finding.file}:${finding.line + 1}:${finding.start + 1}  ${labelFinding(finding)}  ${finding.message}`),
      formatMoreLine(offset + shown.length, findings.length, `Call again with offset=${offset + shown.length}.`),
      ...(mapLines.length ? [`Map check of the mod's maps${maps.length > MOD_MAP_MAX ? ` (the first ${MOD_MAP_MAX} of ${maps.length})` : ''}:`, ...mapLines] : []),
      ...(shadowed.length
        ? [
            `Mod files another layer shadows, which the game never reads (${shadowed.length}):`,
            ...shadowed.slice(0, 10).map((node) => `  ${node.path}  (loses to ${context.describeFile(context.getRefUri(node.winner!.ref)).container})`),
            formatMoreLine(Math.min(10, shadowed.length), shadowed.length, ''),
          ]
        : []),
    ]
      .filter(Boolean)
      .join('\n');
  },
});

export const CHECK_TOOLS = [checkIni, checkMod];
