import { l10n } from '../../core/l10n';
import type { FileStateWrite } from '../../platform/writeFileStates';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentChange, AgentToolContext, PlannedChanges, PlannedFile, TouchedFile } from './agentTool';
import { hashFileState, recordChange } from './changeJournal';
import { formatChange, formatDryRun } from './formatToolResult';
import { DRY_RUN_INPUT } from './resolveToolFolder';
import { CANCELLED } from './waitForIndex';

const LISTED_CHANGES = 10;

interface RevertInput {
  id: number;
  force?: boolean;
  dryRun?: boolean;
}

interface RevertPlan extends PlannedChanges {
  writes?: FileStateWrite[];
  touched?: TouchedFile[];
  change?: AgentChange;
}

const listChanges = (context: AgentToolContext): string => {
  const changes = context.journal.list().slice(0, LISTED_CHANGES);

  return changes.length
    ? `Changes kept this session, the newest first: ${changes.map(({ id, title, revertedBy }) => `${id} "${title}"${revertedBy ? ` (reverted by ${revertedBy})` : ''}`).join('; ')}.`
    : 'No agent change was recorded this session.';
};

const planRevert = async (context: AgentToolContext, { id, force }: RevertInput): Promise<RevertPlan> => {
  const change = context.journal.get(id);
  const title = l10n.t('Revert change {0}', id);

  if (!change) {
    return { title, files: [], refusal: `No change ${id}. ${listChanges(context)}` };
  }
  if (change.revertedBy) {
    return { title, files: [], refusal: `Change ${id} was reverted already, by change ${change.revertedBy}; revert that one to bring it back.` };
  }

  const files: PlannedFile[] = [];
  const writes: FileStateWrite[] = [];
  const touched: TouchedFile[] = [];
  const edited: string[] = [];
  const unknown: string[] = [];

  for (const file of change.files) {
    const now = await context.snapshotFile(file.uri);
    const path = context.describeFile(file.uri).address;

    if (hashFileState(now) !== file.afterHash) {
      edited.push(path);
    }
    if (file.isBeforeUnknown) {
      unknown.push(path);
      continue;
    }
    if (!file.before) {
      files.push({ path, change: 'delete', uri: file.uri, before: now && 'text' in now ? now.text : undefined });
      writes.push({ uri: file.uri, state: undefined });
      touched.push({ uri: file.uri, change: 'delete' });
      continue;
    }

    const restore: PlannedFile['change'] = now ? 'change' : 'create';

    files.push({
      path,
      change: restore,
      uri: file.uri,
      before: now && 'text' in now ? now.text : undefined,
      after: 'text' in file.before ? file.before.text : undefined,
    });
    writes.push({ uri: file.uri, state: file.before });
    touched.push({ uri: file.uri, change: restore });
  }
  if (edited.length && !force) {
    return {
      title,
      files: [],
      refusal: `${edited.join(', ')} ${edited.length === 1 ? 'was' : 'were'} changed since change ${id}; reverting would lose that. force=true reverts anyway; editor undo (Ctrl+Z) takes back the newest edits one by one.`,
    };
  }
  if (!writes.length) {
    return { title, files: [], refusal: `Change ${id} cannot be reverted: what ${unknown.join(', ')} held before was not recorded.` };
  }
  return {
    title,
    files,
    notes: [
      `Takes back "${change.title}" (${change.tool}).`,
      ...(unknown.length ? [`Left as it is, as what it held before was not recorded: ${unknown.join(', ')}.`] : []),
    ],
    writes,
    touched,
    change,
  };
};

const revertChange = defineAgentTool<RevertInput>({
  name: 'bigfs_revertChange',
  displayName: 'Revert Agent Change',
  toolReferenceName: 'bigfsRevertChange',
  userDescription: 'Takes back a change an agent tool made this session, by the id its answer named. Asks first.',
  modelDescription:
    'Takes back a change a writing bigfs tool made this session, by the change id its answer ended with: every file it created is deleted, every file it changed gets its old text back. ' +
    'Refused when a file was changed since, unless force=true. The revert is a change of its own, with its own id, so it can be taken back too. ' +
    'dryRun=true lists the files and the diff, writing nothing; a real run asks the user first. An unknown id answers with the changes kept.',
  tags: ['bigfs', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'integer', description: 'The change id a writing tool\'s answer named.', minimum: 1 },
      force: { type: 'boolean', description: 'Revert though a file was changed since, losing that change.' },
      dryRun: DRY_RUN_INPUT,
    },
    required: ['id'],
    additionalProperties: false,
  },
  isReadOnly: false,
  isDestructive: true,
  narrowHint: '',
  describeInvocation: ({ id, dryRun }) => (dryRun ? l10n.t('Planning to revert change {0}', id) : l10n.t('Reverting change {0}', id)),
  planChanges: (input, context) => planRevert(context, input),
  run: async (input, context, token) => {
    const plan = await planRevert(context, input);

    if (input.dryRun) {
      return formatDryRun(plan);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }
    if (!plan.writes || !plan.touched || !plan.change) {
      throw new AgentToolError(`Nothing reverted: ${plan.refusal}`);
    }

    const { writes, touched, change } = plan;
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_revertChange' }, plan.files, async () =>
      (await context.writeFileStates(writes, plan.title)) ? touched : undefined,
    );

    if (!recorded) {
      throw new AgentToolError('Nothing reverted: the editor refused the change.');
    }
    context.journal.markReverted(change.id, recorded.changeId);
    return {
      text: [`Reverted change ${change.id}, "${change.title}":`, ...plan.files.map((file) => `  ${formatChange(file)}`), ...(plan.notes ?? []).slice(1)].join('\n'),
      files: recorded.files,
      changeId: recorded.changeId,
    };
  },
});

export const REVERT_TOOLS = [revertChange];
