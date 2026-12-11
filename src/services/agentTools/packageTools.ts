import os from 'os';
import path from 'path';
import type { CancellationToken, Uri } from 'vscode';
import { compareFileBytes } from '../../core/compareFileBytes';
import { describeError } from '../../core/errors';
import { l10n } from '../../core/l10n';
import { parseAssetCatalogue, toFileTime, writeAssetCatalogue } from '../../formats/asset/assetCatalogue';
import type { AssetCatalogue, AssetRecord } from '../../formats/asset/assetCatalogue';
import { readW3dAssetEntries } from '../../formats/asset/readW3dAssetEntries';
import { applyAssetChanges } from '../../game/asset/applyAssetChanges';
import type { RecordUpdate } from '../../game/asset/applyAssetChanges';
import { compareAssetCatalogue, findCatalogueLayer, isRecordStale } from '../../game/asset/compareAssetCatalogue';
import type { AssetFile } from '../../game/asset/compareAssetCatalogue';
import { getGameFiles } from '../../game/install/gameView';
import type { GameFile } from '../../game/install/gameView';
import { buildOverrideReport, getDefaultPackageFolder, isInsideOrSame, isSkippedFromPackage } from '../../node/modPackage';
import type { BaseArchive, Delivery, OverrideReport } from '../../node/modPackage';
import type { ArchiveSource } from '../archives/archiveSource';
import type { GameFileRef } from '../archives/gameViewModel';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentToolContext, AgentWriteTarget, PlannedChanges } from './agentTool';
import { recordChange } from './changeJournal';
import { formatDryRun, formatMoreLine } from './formatToolResult';
import { DRY_RUN_INPUT, TARGET_INPUT, resolveToolFolder, resolveToolTarget } from './resolveToolFolder';
import type { ToolFolder } from './resolveToolFolder';
import { CANCELLED, waitForIndex } from './waitForIndex';

const DEFAULT_LIMIT = 30;

const MAX_COMPARED = 300;

const MAX_COMPARED_BYTES = 16 * 1024 * 1024;

const MAX_CHECKED_MODELS = 500;

const CATALOGUE_NAME = 'asset.dat';

const formatBytes = (bytes: number): string =>
  bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const DELIVERY_TEXT: Record<Delivery, string> = {
  gameFolder: 'copied into the game folder, it loads by its name among the game\'s own archives',
  modFolder: 'loaded with -mod, it is a layer of its own and wins whatever its name',
};

interface ModFile {
  gamePath: string;
  file: GameFile<GameFileRef>;
  uri: Uri;
  base?: GameFile<GameFileRef>;
  isWinner: boolean;
}

interface ModScope {
  mod: AgentWriteTarget;
  folder: ToolFolder;
  files: ModFile[];
  skipped: string[];
  bases: ArchiveSource[];
}

const formatList = (title: string, items: readonly string[], limit: number, hint = 'Raise limit to see more.'): string[] =>
  items.length ? [`${title} (${items.length}):`, ...items.slice(0, limit).map((item) => `  ${item}`), formatMoreLine(Math.min(limit, items.length), items.length, hint)].filter(Boolean) : [];

const readModScope = async (context: AgentToolContext, target: string | undefined, token: CancellationToken): Promise<ModScope> => {
  const mod = resolveToolTarget(context, target);

  if (mod.kind !== 'folder') {
    throw new AgentToolError(`${mod.label} is an archive already; give target=<a mod folder> to package or compare.`);
  }

  const folder = resolveToolFolder(context, mod.source.baseUri.fsPath);

  await waitForIndex(context, token);

  const bases = folder.stack.filter((source) => source.base);
  const baseIds = new Set(bases.map(({ id }) => id));
  const sourceOf = (file: GameFile<GameFileRef>) => context.describeFile(context.getRefUri(file.ref)).sourceId;
  const files: ModFile[] = [];
  const skipped: string[] = [];

  for (const node of getGameFiles(await context.getGameRoot(folder.from))) {
    const copies = [node.winner!, ...(node.shadowed ?? [])];
    const own = copies.find((file) => file.ref.kind === 'loose' && sourceOf(file) === mod.source.id);

    if (!own) {
      continue;
    }
    if (isSkippedFromPackage(own.entryPath)) {
      skipped.push(own.entryPath);
      continue;
    }
    files.push({
      gamePath: own.entryPath,
      file: own,
      uri: context.getRefUri(own.ref),
      base: copies.find((file) => baseIds.has(sourceOf(file) ?? '')),
      isWinner: own === node.winner,
    });
  }
  return { mod, folder, files, skipped, bases };
};

const listBaseArchives = async (context: AgentToolContext, scope: ModScope): Promise<BaseArchive[]> => {
  const archives: BaseArchive[] = [];

  for (const [layer, source] of scope.bases.entries()) {
    const loose = getGameFiles(await context.getGameRoot(source.baseUri)).flatMap((node) =>
      [node.winner!, ...(node.shadowed ?? [])].filter((file) => file.ref.kind === 'loose' && context.describeFile(context.getRefUri(file.ref)).sourceId === source.id).map((file) => file.entryPath.toLowerCase()),
    );

    if (loose.length) {
      archives.push({ path: `${source.label} (loose files)`, layer, loose: true, entries: new Set(loose) });
    }
    for (const archive of context.listArchives([source])) {
      archives.push({ path: archive.path, layer, entries: new Set((await archive.listEntries()).map((entry) => entry.toLowerCase())) });
    }
  }
  return archives;
};

const measureFiles = async (context: AgentToolContext, files: readonly ModFile[]): Promise<{ bytes: number; unknown: number }> => {
  let bytes = 0;
  let unknown = 0;

  for (const { uri } of files) {
    const size = await context.assets.readFileSize(uri);

    if (size === undefined) {
      unknown += 1;
    } else {
      bytes += size;
    }
  }
  return { bytes, unknown };
};

interface PackageInput {
  action: 'plan' | 'compare' | 'write';
  target?: string;
  archive?: string;
  delivery?: Delivery;
  output?: string;
  limit?: number;
  dryRun?: boolean;
}

const getArchiveName = (scope: ModScope, given?: string): string => given?.trim() || `__${path.basename(scope.mod.fsPath)}.big`;

const formatOverrideReport = (scope: ModScope, report: OverrideReport, limit: number): string[] => [
  ...formatList('Override the game (path, the archives it beats)', report.overrides.map(({ path: file, over }) => `${file}  over ${over.join(', ')}`), limit),
  ...formatList('New to the game', report.added, limit),
  ...formatList(
    'Ignored by the game, a base archive sorting first keeps its own (rename the archive to sort earlier, ! and _ first, or deliver with -mod)',
    report.ignored.map(({ path: file, keptBy }) => `${file}  kept by ${keptBy}`),
    limit,
  ),
  ...formatList('Lose already in this workspace (a layer above the mod folder holds them)', scope.files.filter(({ isWinner }) => !isWinner).map(({ gamePath }) => gamePath), limit),
  ...formatList('Left out of the archive (hidden files and archives)', scope.skipped, limit),
];

const planPackage = async (context: AgentToolContext, input: PackageInput, token: CancellationToken): Promise<PlannedChanges & { scope?: ModScope; archive?: Uri; name?: string }> => {
  const scope = await readModScope(context, input.target, token);
  const name = getArchiveName(scope, input.archive);
  const title = l10n.t('Package {0} into {1}', scope.mod.label, name);
  const layers = scope.bases.map((source) => source.baseUri.fsPath);
  const outputFolder = input.output?.trim() || getDefaultPackageFolder(scope.mod.fsPath, layers, os.homedir());
  const archive = context.parseAddress(path.join(outputFolder, name));

  if (!/^[^\\/:*?"<>|]+\.big$/i.test(name)) {
    return { title, files: [], refusal: `${name} is not an archive name: a file name ending in .big.` };
  }
  if (!archive || archive.scheme !== 'file' || !path.isAbsolute(outputFolder)) {
    return { title, files: [], refusal: `${outputFolder} is not a folder on disk; give output=<an absolute folder path>.` };
  }
  if (layers.some((base) => isInsideOrSame(outputFolder, base))) {
    return { title, files: [], refusal: `${outputFolder} lies in a game install, which is never written. Give output=<another folder>, then copy the archive into the game folder yourself.` };
  }
  if (isInsideOrSame(outputFolder, scope.mod.fsPath)) {
    return { title, files: [], refusal: `${outputFolder} lies in the mod folder, where the archive would shadow the mod's own files; give output=<a folder outside it>.` };
  }
  if ((await context.assets.readFileSize(archive)) !== undefined) {
    return { title, files: [], refusal: `${archive.fsPath} exists already and is never replaced; give another archive name or output folder, or delete it first.` };
  }
  if (!scope.files.length) {
    return { title, files: [], refusal: `${scope.mod.label} holds no loose files to pack.` };
  }
  return {
    title,
    files: [{ path: archive.fsPath, change: 'create', uri: archive }],
    notes: [`${scope.files.length} files of ${scope.mod.label}; delivered ${input.delivery ?? 'gameFolder'}: ${DELIVERY_TEXT[input.delivery ?? 'gameFolder']}.`],
    scope,
    archive,
    name,
  };
};

const packageMod = defineAgentTool<PackageInput>({
  name: 'bigfs_package',
  displayName: 'Package Mod',
  toolReferenceName: 'bigfsPackage',
  userDescription: 'Plans, compares and packs your mod into one .big as Package Mod does: what it overrides, adds and loses. Packing asks first.',
  modelDescription:
    'Ships a mod folder as Package Mod does. action=plan (default use): the files the archive would hold and their size, which override the game (and the base archives they beat), which are new, which the game ignores because a base archive sorts before the archive name, which already lose to a layer above, and what is left out. ' +
    'action=compare: everything the load order holds beyond the retail game (the mod folder, its archives, archives and loose files a mod put into an install), file by file: changed with the lines each text file adds and removes, the same as the game (copies that change nothing, candidates to remove), new, and copies the game never loads because another copy wins. ' +
    'action=write packs it into a new archive outside the mod folder (beside it by default, never in a game install, never over a file); dryRun=true first, a real run asks the user and is taken back with bigfs_revertChange. ' +
    'delivery=gameFolder (default: the archive is copied into the game folder, so its name decides what it overrides; "__" sorts first, "!" does not work) or modFolder (loaded with -mod). Run bigfs_checkMod before packing.',
  tags: ['bigfs', 'package', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', description: 'plan, compare or write.', enum: ['plan', 'compare', 'write'] },
      target: { ...TARGET_INPUT, description: 'The mod folder, by the name bigfs_writeTargets lists. Default: the place kept for the workspace, else the first mod folder.' },
      archive: { type: 'string', description: 'File name of the archive; "__<mod folder name>.big" by default.', minLength: 1, maxLength: 200 },
      delivery: { type: 'string', description: 'How players install it: gameFolder (default) or modFolder (-mod).', enum: ['gameFolder', 'modFolder'] },
      output: { type: 'string', description: 'write: absolute folder the archive goes into; beside the mod folder by default.', minLength: 1, maxLength: 1000 },
      limit: { type: 'integer', description: 'Files each list shows, 30 by default.', minimum: 1, maximum: 1000 },
      dryRun: DRY_RUN_INPUT,
    },
    required: ['action'],
    additionalProperties: false,
  },
  isReadOnly: false,
  isReadingCall: ({ action }) => action !== 'write',
  narrowHint: 'Lower limit.',
  describeInvocation: ({ action, dryRun }) =>
    action === 'write' && !dryRun ? l10n.t('Packing the mod') : action === 'compare' ? l10n.t('Comparing the mod with the base game') : l10n.t('Planning the mod package'),
  planChanges: async (input, context, token) =>
    input.action === 'write' ? planPackage(context, input, token) : { title: l10n.t('Read the mod package'), files: [], refusal: `action=${input.action} writes nothing.` },
  run: async (input, context, token) => {
    const limit = input.limit ?? DEFAULT_LIMIT;

    if (input.action === 'compare') {
      return compareMod(context, input, limit, token);
    }

    if (input.action === 'plan' || input.dryRun) {
      const scope = await readModScope(context, input.target, token);
      const name = getArchiveName(scope, input.archive);
      const delivery = input.delivery ?? 'gameFolder';
      const report = buildOverrideReport(scope.files.map(({ gamePath }) => gamePath), name, await listBaseArchives(context, scope), delivery);
      const size = await measureFiles(context, scope.files);
      const lines = [
        scope.folder.header,
        `Package plan for ${scope.mod.label}: ${scope.files.length} files, ${formatBytes(size.bytes)}${size.unknown ? ` (${size.unknown} not measured)` : ''}, into ${name}. Delivered ${delivery}: ${DELIVERY_TEXT[delivery]}.`,
        ...formatOverrideReport(scope, report, limit),
        scope.bases.length ? '' : 'No base game in this load order: every file counts as new.',
      ].filter(Boolean);

      if (input.action === 'write') {
        const plan = await planPackage(context, input, token);

        lines.push(formatDryRun(plan));
      }
      return token.isCancellationRequested ? CANCELLED : lines.join('\n');
    }

    const plan = await planPackage(context, input, token);

    if (plan.refusal || !plan.scope || !plan.archive || !plan.name) {
      throw new AgentToolError(`Nothing written: ${plan.refusal}`);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }

    const { scope, archive, name } = plan;
    let packed = 0;
    let failure = '';
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_package' }, plan.files, async () => {
      const answer = await context.assets.packageMod({ folder: scope.mod.source.baseUri, name, delivery: input.delivery ?? 'gameFolder', archive });

      if ('error' in answer) {
        failure = answer.error;
        return undefined;
      }
      packed = answer.packed;
      return packed ? [{ uri: archive, change: 'create' as const }] : undefined;
    });

    if (!recorded) {
      throw new AgentToolError(`Nothing written: ${failure || 'Package Mod packed no file.'}`);
    }
    return {
      text: [
        `Packed ${packed} files of ${scope.mod.label} into ${archive.fsPath}.`,
        `Delivered ${input.delivery ?? 'gameFolder'}: ${DELIVERY_TEXT[input.delivery ?? 'gameFolder']}. Only the user copies it into the game and starts the game.`,
      ].join('\n'),
      files: recorded.files,
      changeId: recorded.changeId,
    };
  },
});

const compareMod = async (context: AgentToolContext, input: PackageInput, limit: number, token: CancellationToken): Promise<string> => {
  const scope = await readModScope(context, input.target, token);
  const changes = await context.listModChanges(scope.folder.from);
  const where = (file: GameFile<GameFileRef>) => context.describeFile(context.getRefUri(file.ref)).container;
  const added: string[] = [];
  const changed: string[] = [];
  const same: string[] = [];
  const unloaded: string[] = [];
  const unread: string[] = [];
  const lines = { added: 0, removed: 0 };
  let compared = 0;

  for (const { kind, copy, retail, loaded } of changes) {
    if (token.isCancellationRequested) {
      return CANCELLED;
    }
    if (kind === 'unloaded') {
      unloaded.push(`${copy.entryPath}  in ${where(copy)}, loses to ${where(loaded!)}`);
      continue;
    }
    if (kind === 'added') {
      added.push(`${copy.entryPath}  in ${where(copy)}`);
      continue;
    }

    const place = `${copy.entryPath}  in ${where(copy)} over ${where(retail!)}`;

    if (compared >= MAX_COMPARED || ((await context.assets.readFileSize(context.getRefUri(copy.ref))) ?? 0) > MAX_COMPARED_BYTES) {
      unread.push(place);
      continue;
    }
    compared += 1;

    const [mine, theirs] = await Promise.all([context.readGameFile(copy.ref), context.readGameFile(retail!.ref)]);
    const comparison = mine && theirs ? compareFileBytes(copy.entryPath, theirs, mine) : undefined;

    if (comparison?.isSame) {
      same.push(place);
      continue;
    }
    if (comparison?.lines) {
      lines.added += comparison.lines.added;
      lines.removed += comparison.lines.removed;
    }
    changed.push(comparison?.lines ? `${place}  +${comparison.lines.added} -${comparison.lines.removed}${comparison.lines.isEstimate ? ' (at least)' : ''}` : place);
  }
  return [
    scope.folder.header,
    `${scope.mod.label} against the base game (${scope.bases.map(({ label }) => label).join(' > ') || 'none'}): ${changed.length} changed (+${lines.added} -${lines.removed} lines), ${same.length} the same, ${added.length} new, ${unloaded.length} never loaded${unread.length ? `, ${unread.length} not compared` : ''}. Counts everything not retail: the mod folder, its archives, and archives or loose files a mod put into a game install.`,
    ...formatList('Changed (bigfs_readGameFile reads either copy)', changed, limit),
    ...formatList('The same as the game: copies that change nothing, candidates to remove', same, limit),
    ...formatList('New', added, limit),
    ...formatList('Never loaded: another copy of the path wins (rename the archive to sort earlier, ! and _ first)', unloaded, limit),
    ...formatList(`Not compared (past ${MAX_COMPARED} files or ${formatBytes(MAX_COMPARED_BYTES)})`, unread, limit),
  ].join('\n');
};

interface CatalogueFindings {
  folder: ToolFolder;
  layer?: { source: ArchiveSource; uri: Uri; catalogue: AssetCatalogue };
  missing: AssetFile<GameFile<GameFileRef>>[];
  stale: { record: AssetRecord; file: AssetFile<GameFile<GameFileRef>> }[];
  gone: AssetRecord[];
  baseMissing: number;
  unchecked: number;
}

const checkCatalogue = async (context: AgentToolContext, folder: ToolFolder, token: CancellationToken): Promise<CatalogueFindings> => {
  const stack = folder.stack;
  const found = await Promise.all(stack.map((source) => context.assets.findCatalogue(source)));
  const layerIndex = findCatalogueLayer(found.map(Boolean), 0);
  const findings: CatalogueFindings = { folder, missing: [], stale: [], gone: [], baseMissing: 0, unchecked: 0 };

  if (layerIndex === undefined) {
    return findings;
  }

  const uri = found[layerIndex]!;
  const state = await context.snapshotFile(uri);

  if (!state || !('bytes' in state)) {
    throw new AgentToolError(`${context.describeFile(uri).address} could not be read.`);
  }

  let catalogue: AssetCatalogue;

  try {
    catalogue = parseAssetCatalogue(state.bytes);
  } catch (error) {
    throw new AgentToolError(`${context.describeFile(uri).address} does not read as asset.dat: ${describeError(error)}`);
  }

  const indexOf = (ref: GameFileRef) => stack.findIndex(({ id }) => id === context.describeFile(context.getRefUri(ref)).sourceId);
  const isModLayer = (ref: GameFileRef) => !stack[indexOf(ref)]?.base;
  const winners = getGameFiles(await context.getGameRoot(folder.from)).map((node) => node.winner!);
  const comparison = compareAssetCatalogue(
    catalogue.records,
    winners.map((file) => ({ entryPath: file.entryPath, ref: file, isOwned: findCatalogueLayer(found.map(Boolean), Math.max(0, indexOf(file.ref))) === layerIndex })),
  );

  findings.layer = { source: stack[layerIndex], uri, catalogue };
  findings.missing = comparison.missing.filter((file) => isModLayer(file.ref.ref));
  findings.baseMissing = comparison.missing.length - findings.missing.length;
  findings.gone = stack[layerIndex].base ? [] : comparison.gone;

  const toCheck = comparison.toCheck.filter(({ file }) => isModLayer(file.ref.ref));

  findings.unchecked = Math.max(0, toCheck.length - MAX_CHECKED_MODELS);
  for (const check of toCheck.slice(0, MAX_CHECKED_MODELS)) {
    if (token.isCancellationRequested) {
      break;
    }

    const bytes = await context.readGameFile(check.file.ref.ref);

    try {
      if (bytes && isRecordStale(check.record, readW3dAssetEntries(bytes))) {
        findings.stale.push(check);
      }
    } catch {
      findings.stale.push(check);
    }
  }
  return findings;
};

interface AssetCatalogueInput {
  action: 'check' | 'sync';
  target?: string;
  limit?: number;
  dryRun?: boolean;
}

const planSync = async (context: AgentToolContext, input: AssetCatalogueInput, token: CancellationToken) => {
  const place = resolveToolTarget(context, input.target);
  const title = l10n.t('Sync asset.dat of {0}', place.label);

  if (place.kind !== 'folder') {
    return { title, files: [], refusal: `${place.label} is an archive; asset.dat sits loose at the root of a mod folder. Give target=<a mod folder>.` };
  }

  const findings = await checkCatalogue(context, resolveToolFolder(context, place.source.baseUri.fsPath), token);
  const own = findings.layer?.source.id === place.source.id ? findings.layer.uri : undefined;
  const uri = own ?? context.parseAddress(path.join(place.fsPath, CATALOGUE_NAME))!;
  const count = findings.missing.length + findings.stale.length + findings.gone.length;

  if (!count) {
    return { title, files: [], refusal: 'asset.dat lists every model and texture of the mod as it is: nothing to sync.', findings };
  }

  const put: RecordUpdate[] = [];

  for (const file of [...findings.missing, ...findings.stale.map(({ file: each }) => each)]) {
    const bytes = file.kind === 'model' ? await context.readGameFile(file.ref.ref) : undefined;

    put.push({
      name: findings.stale.find((each) => each.file === file)?.record.name ?? file.name,
      kind: file.kind,
      timestamp: toFileTime(await context.assets.readFileTime(file.ref.ref)),
      contents: bytes ? readW3dAssetEntries(bytes) : undefined,
    });
  }

  const base = findings.layer?.catalogue ?? { version: 0, records: [], dependencies: [] };
  const bytes = writeAssetCatalogue(applyAssetChanges(base, { put, remove: findings.gone.map(({ name }) => name) }));

  return {
    title,
    files: [{ path: context.describeFile(uri).address, change: own ? ('change' as const) : ('create' as const), uri }],
    notes: [
      `${findings.missing.length} added, ${findings.stale.length} written again, ${findings.gone.length} removed${own ? '' : `, starting from ${findings.layer ? context.describeFile(findings.layer.uri).address : 'an empty catalogue'}`}.`,
    ],
    findings,
    bytes,
    uri,
    isNew: !own,
  };
};

const formatFindings = (context: AgentToolContext, findings: CatalogueFindings, limit: number): string[] => {
  if (!findings.layer) {
    return ['No asset.dat in this load order: the game reads every model and texture itself. action=sync writes one into the mod folder.'];
  }

  const where = context.describeFile(findings.layer.uri).address;

  return [
    `asset.dat answering for the mod: ${where} (${findings.layer.catalogue.records.length} records${findings.layer.source.base ? ', the base game\'s' : ''}).`,
    findings.missing.length || findings.stale.length || findings.gone.length
      ? `${findings.missing.length} missing, ${findings.stale.length} stale, ${findings.gone.length} listed in vain. A missing or stale model record makes the game draw it wrongly or not at all: run action=sync.`
      : 'Every model and texture of the mod is listed as it is.',
    ...formatList('Missing (file, the record it needs)', findings.missing.map((file) => `${file.entryPath}  ${file.name}`), limit),
    ...formatList('Stale: the model changed since it was listed', findings.stale.map(({ record, file }) => `${file.entryPath}  ${record.name}`), limit),
    ...formatList('Listed in vain: no file answers', findings.gone.map(({ name }) => name), limit),
    findings.baseMissing ? `${findings.baseMissing} base game files are not listed either; they are the game's own and not the mod's to fix.` : '',
    findings.unchecked ? `${findings.unchecked} models of the mod past ${MAX_CHECKED_MODELS} were not read for staleness.` : '',
  ].filter(Boolean);
};

const assetCatalogue = defineAgentTool<AssetCatalogueInput>({
  name: 'bigfs_assetCatalogue',
  displayName: 'Check asset.dat',
  toolReferenceName: 'bigfsAssetCatalogue',
  userDescription: 'Checks whether asset.dat lists the models and textures of your mod as they are, and syncs it. Sync asks first.',
  modelDescription:
    'asset.dat is the catalogue the game reads models and textures through; a model or texture of the mod it lacks, or a model changed since it was listed, draws wrongly or not at all. ' +
    'action=check lists the mod\'s files the catalogue answering for the mod lacks, its stale model records, and records no file answers. ' +
    'action=sync writes the mod folder\'s asset.dat with those fixed (from the base game\'s catalogue when the mod has none, as Sync with Assets does); dryRun=true first, a real run asks the user and is taken back with bigfs_revertChange. ' +
    'Run it after adding or changing models or textures, before packaging.',
  tags: ['bigfs', 'assets', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', description: 'check or sync.', enum: ['check', 'sync'] },
      target: { ...TARGET_INPUT, description: 'The mod folder, by the name bigfs_writeTargets lists. Default: the place kept for the workspace, else the first mod folder.' },
      limit: { type: 'integer', description: 'Files each list shows, 30 by default.', minimum: 1, maximum: 1000 },
      dryRun: DRY_RUN_INPUT,
    },
    required: ['action'],
    additionalProperties: false,
  },
  isReadOnly: false,
  isReadingCall: ({ action }) => action === 'check',
  isDestructive: true,
  narrowHint: 'Lower limit.',
  describeInvocation: ({ action, dryRun }) => (action === 'sync' && !dryRun ? l10n.t('Syncing asset.dat') : l10n.t('Checking asset.dat')),
  planChanges: async (input, context, token) =>
    input.action === 'sync' ? planSync(context, input, token) : { title: l10n.t('Check asset.dat'), files: [], refusal: 'action=check writes nothing.' },
  run: async (input, context, token) => {
    const limit = input.limit ?? DEFAULT_LIMIT;

    if (input.action === 'check') {
      const place = resolveToolTarget(context, input.target);
      const folder = resolveToolFolder(context, place.source.baseUri.fsPath);

      await waitForIndex(context, token);

      const findings = await checkCatalogue(context, folder, token);

      return token.isCancellationRequested ? CANCELLED : [folder.header, ...formatFindings(context, findings, limit)].join('\n');
    }

    const plan = await planSync(context, input, token);

    if (input.dryRun) {
      return [...(plan.findings ? formatFindings(context, plan.findings, limit) : []), formatDryRun(plan)].join('\n');
    }
    if (plan.refusal || !('bytes' in plan) || !plan.bytes) {
      throw new AgentToolError(`Nothing written: ${plan.refusal}`);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }

    const { uri, bytes } = plan;
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_assetCatalogue' }, plan.files, async () =>
      (await context.writeFileStates([{ uri, state: { bytes } }], plan.title)) ? [{ uri, change: plan.isNew ? ('create' as const) : ('change' as const) }] : undefined,
    );

    if (!recorded) {
      throw new AgentToolError('Nothing written: the editor refused the change.');
    }
    return {
      text: [`Wrote ${context.describeFile(uri).address}: ${plan.notes[0]}`, 'bigfs_assetCatalogue action=check reads it back.'].join('\n'),
      files: recorded.files,
      changeId: recorded.changeId,
    };
  },
});

export const PACKAGE_TOOLS = [packageMod, assetCatalogue];
