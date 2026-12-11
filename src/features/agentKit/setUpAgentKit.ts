import { Uri, commands, l10n, window, workspace } from 'vscode';
import type { QuickPickItem } from 'vscode';
import type { Services } from '../../services/createServices';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import { settings } from '../../platform/settings';
import { KIT_CHOICES, parseAgentKitManifest } from './agentKitManifest';
import type { AgentKitManifest, KitChoice } from './agentKitManifest';
import { NEW_VERSION_SUFFIX, formatKitRecord, listKitPaths, parseKitRecord, planAgentKit } from './planAgentKit';
import { toDenyRules } from './toDenyRules';
import type { KitFileOutcome, PlannedKitFile } from './planAgentKit';

const KIT_FOLDER = ['assets', 'agentKit'];

const toUri = (folder: Uri, path: string): Uri => Uri.joinPath(folder, ...path.split('/'));

const readText = async (uri: Uri): Promise<string | undefined> => {
  try {
    return new TextDecoder().decode(await workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
};

const exists = async (uri: Uri): Promise<boolean> => {
  try {
    await workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
};

const readKit = async (extensionUri: Uri): Promise<{ manifest: AgentKitManifest; sources: Map<string, string> }> => {
  const kit = Uri.joinPath(extensionUri, ...KIT_FOLDER);
  const manifest = parseAgentKitManifest((await readText(Uri.joinPath(kit, 'manifest.json'))) ?? '');
  const sources = new Map<string, string>();

  for (const { source } of manifest.files) {
    sources.set(source, (await readText(toUri(kit, source))) ?? '');
  }
  return { manifest, sources };
};

const pickModFolder = async (sources: readonly ArchiveSource[]): Promise<ArchiveSource | undefined> => {
  const mods = sources.filter((source) => source.kind === 'mod' && !source.external);

  if (mods.length <= 1) {
    return mods[0];
  }
  const picked = await window.showQuickPick(
    mods.map((source) => ({ label: source.label, description: source.baseUri.fsPath, source })),
    { title: l10n.t('Set Up AI Agents'), placeHolder: l10n.t('Which mod folder should the AI agent files go into?') },
  );

  return picked?.source;
};

const describeChoice = (choice: KitChoice): { label: string; detail: string } => {
  switch (choice) {
    case 'claude':
      return {
        label: l10n.t('Claude Code'),
        detail: l10n.t("Instructions, skills, the reviewer and scout subagents, and the entry for bigFS's agent server"),
      };
    case 'agents':
      return {
        label: l10n.t('Codex, Grok Build and other agents'),
        detail: l10n.t('Shared instructions and skills for agents that read them from the folder'),
      };
    case 'guard':
      return {
        label: l10n.t('Keep Claude Code out of the game folders'),
        detail: l10n.t('Personal deny rules for editing the game installs bigFS knows, kept out of version control'),
      };
  }
};

const pickChoices = async (previous: readonly KitChoice[] | undefined): Promise<KitChoice[] | undefined> => {
  const items: (QuickPickItem & { choice: KitChoice })[] = KIT_CHOICES.map((choice) => ({
    ...describeChoice(choice),
    choice,
    picked: previous ? previous.includes(choice) : true,
  }));
  const picked = await window.showQuickPick(items, {
    title: l10n.t('Set Up AI Agents'),
    placeHolder: l10n.t('Pick the agents to write files for. GitHub Copilot in VS Code gets bigFS\'s skills without any file.'),
    canPickMany: true,
  });

  return picked?.map(({ choice }) => choice);
};

const writePlan = async (folder: Uri, files: readonly PlannedKitFile[]): Promise<void> => {
  for (const { path, outcome, text } of files) {
    if (text === undefined) {
      continue;
    }
    const uri = toUri(folder, outcome === 'kept' || outcome === 'unreadable' ? `${path}${NEW_VERSION_SUFFIX}` : path);

    await workspace.fs.createDirectory(Uri.joinPath(uri, '..'));
    await workspace.fs.writeFile(uri, new TextEncoder().encode(text));
  }
};

const countOutcomes = (files: readonly PlannedKitFile[]): string => {
  const count = (outcome: KitFileOutcome) => files.filter((file) => file.outcome === outcome).length;

  return [
    l10n.t('{0} created', count('created')),
    l10n.t('{0} updated', count('updated')),
    l10n.t('{0} unchanged', count('unchanged')),
    l10n.t('{0} kept with the new version beside them', count('kept')),
    ...(count('unreadable') ? [l10n.t('{0} left alone as they could not be read', count('unreadable'))] : []),
  ].join(', ');
};

const compareKept = async (folder: Uri, kept: readonly PlannedKitFile[]): Promise<void> => {
  const picked =
    kept.length === 1
      ? kept[0]
      : (await window.showQuickPick(kept.map((file) => ({ label: file.path, file })), { title: l10n.t('Compare with the New Version') }))?.file;

  if (picked) {
    const uri = toUri(folder, picked.path);

    await commands.executeCommand('vscode.diff', uri, toUri(folder, `${picked.path}${NEW_VERSION_SUFFIX}`), l10n.t('{0} ↔ new version', picked.path));
  }
};

export const setUpAgentKit = async ({ archives, log }: Services, extensionUri: Uri): Promise<void> => {
  await archives.whenReady();
  const source = await pickModFolder(archives.getSources());

  if (!source) {
    void window.showInformationMessage(l10n.t('Open a mod folder as a workspace folder to set up AI agents for it.'));
    return;
  }
  const folder = source.baseUri;
  const { manifest, sources } = await readKit(extensionUri);
  const record = parseKitRecord(await readText(toUri(folder, manifest.record)));
  const choices = await pickChoices(record?.choices);

  if (!choices?.length) {
    return;
  }
  const current = new Map<string, string>();

  for (const path of listKitPaths(manifest, choices)) {
    const text = await readText(toUri(folder, path));

    if (text !== undefined) {
      current.set(path, text);
    }
  }
  const { rules, skipped } = toDenyRules(archives.getInstallFolders(), folder.fsPath);
  const isGitRepository = await exists(Uri.joinPath(folder, '.git'));
  const plan = planAgentKit({ manifest, sources, choices, current, record, denyRules: rules, isGitRepository });

  await writePlan(folder, plan.files);
  await writePlan(folder, [{ path: manifest.record, outcome: 'updated', text: formatKitRecord(plan.record) }]);

  for (const file of plan.files) {
    log.info(`Agent kit: ${file.outcome} ${file.path}`);
  }
  for (const game of skipped) {
    log.warn(`Agent kit: no deny rule for ${game}, as the mod folder sits inside it`);
  }
  const kept = plan.files.filter((file) => file.text !== undefined && (file.outcome === 'kept' || file.outcome === 'unreadable'));
  const notes = [
    l10n.t('Set up AI agents for {0}: {1}.', source.label, countOutcomes(plan.files)),
    ...(choices.includes('claude') && !settings.agentServerEnabled.get()
      ? [l10n.t("Turn on bigFS's agent server (bigfs.agentServer.enabled) so Claude Code can reach bigFS.")]
      : []),
    ...(skipped.length ? [l10n.t('No deny rule for {0} game folders that hold the mod folder.', skipped.length)] : []),
  ];
  const compare = l10n.t('Compare');
  const details = l10n.t('Show Details');
  const answer = await window.showInformationMessage(notes.join(' '), ...(kept.length ? [compare] : []), details);

  if (answer === compare) {
    await compareKept(folder, kept);
  } else if (answer === details) {
    log.show(true);
  }
};
