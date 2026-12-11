import { Uri, commands, l10n, window, workspace } from 'vscode';
import type { CancellationToken, Disposable, TextDocumentContentProvider } from 'vscode';
import type { AgentTool, AgentToolContext, PlannedChanges } from '../../services/agentTools/agentTool';

const PLANNED_SCHEME = 'bigfs-agent-change';

const MAX_DIFFS = 10;

const MAX_LISTED = 15;

type PlannedFile = PlannedChanges['files'][number];

export type ConfirmAgentWrite = (tool: AgentTool, plan: PlannedChanges, token: CancellationToken) => Promise<boolean>;

const formatPlan = (tool: AgentTool, plan: PlannedChanges): string => {
  const files = plan.files.slice(0, MAX_LISTED).map(({ path, change }) => `${change === 'create' ? l10n.t('create') : l10n.t('change')}  ${path}`);
  const more = plan.files.length > MAX_LISTED ? [l10n.t('… and {0} more', plan.files.length - MAX_LISTED)] : [];

  return [
    l10n.t('An agent outside VS Code asks to run {0}. Files it will touch ({1}):', tool.displayName, plan.files.length),
    ...files,
    ...more,
    ...(plan.notes?.length ? ['', ...plan.notes] : []),
  ].join('\n');
};

export const createWriteConfirmation = (context: Pick<AgentToolContext, 'parseAddress'>): [ConfirmAgentWrite, Disposable] => {
  const texts = new Map<string, string>();
  const provider: TextDocumentContentProvider = {
    provideTextDocumentContent: (uri) => texts.get(uri.toString()) ?? '',
  };
  let opened = 0;

  const showDiffs = async (files: readonly PlannedFile[]) => {
    for (const file of files.slice(0, MAX_DIFFS)) {
      const name = file.path.split(/[\\/]/).pop() ?? file.path;

      opened += 1;

      const after = Uri.from({ scheme: PLANNED_SCHEME, path: `/${opened}/${name}` });
      const before =
        file.before !== undefined
          ? Uri.from({ scheme: PLANNED_SCHEME, path: `/${opened}/before/${name}` })
          : (file.change === 'change' && context.parseAddress(file.path)) || Uri.from({ scheme: PLANNED_SCHEME, path: `/${opened}/empty/${name}` });

      if (file.before !== undefined) {
        texts.set(before.toString(), file.before);
      }
      texts.set(after.toString(), file.after ?? '');
      await commands.executeCommand('vscode.diff', before, after, l10n.t('{0} (planned by an agent)', name), { preview: false });
    }
  };

  const confirm: ConfirmAgentWrite = async (tool, plan, token) => {
    const allow = l10n.t('Allow');
    const review = l10n.t('Review Changes');
    const reviewable = (plan.files as readonly PlannedFile[]).filter((file) => typeof file.after === 'string');
    const answer = await window.showWarningMessage(
      plan.title,
      { modal: true, detail: formatPlan(tool, plan) },
      ...(reviewable.length ? [allow, review] : [allow]),
    );

    if (answer === review) {
      await showDiffs(reviewable);

      const again = await window.showWarningMessage(l10n.t('Allow the agent to make this change? {0}', plan.title), allow, l10n.t('Deny'));

      return again === allow && !token.isCancellationRequested;
    }
    return answer === allow && !token.isCancellationRequested;
  };

  return [confirm, workspace.registerTextDocumentContentProvider(PLANNED_SCHEME, provider)];
};
