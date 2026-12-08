import path from 'path';
import type { Uri } from 'vscode';
import { orderLayers } from '../../game/install/installLayers';
import type { ArchiveSource } from '../archives/archiveSource';
import { AgentToolError } from './agentTool';
import type { AgentToolContext, AgentWriteTarget } from './agentTool';

export interface ToolFolder {
  source: ArchiveSource;
  from: Uri;
  stack: readonly ArchiveSource[];
  header: string;
}

export const formatStack = (stack: readonly ArchiveSource[]): string =>
  stack.map((source) => source.label).join(' > ');

const toInputKey = (text: string): string => text.trim().toLowerCase().replace(/[\\/]+$/, '');

export const resolveToolFolder = (context: Pick<AgentToolContext, 'getSources' | 'getStack'>, folder?: string): ToolFolder => {
  const sources = context.getSources();

  if (!sources.length) {
    throw new AgentToolError('No folder is open: open a mod folder or a game install as a workspace folder first.');
  }

  const wanted = folder && toInputKey(folder);
  const source = wanted
    ? sources.find(
        ({ label, id, baseUri }) => label.toLowerCase() === wanted || id.toLowerCase() === wanted || toInputKey(baseUri.fsPath) === wanted,
      )
    : (orderLayers(sources.filter((each) => !each.external))[0] ?? orderLayers(sources)[0]);

  if (!source) {
    throw new AgentToolError(`No folder is called "${folder}". The folders are: ${sources.map(({ label }) => label).join(', ')}.`);
  }

  const stack = context.getStack(source.baseUri);

  return {
    source,
    from: source.baseUri,
    stack,
    header: `Folder ${source.label}, load order ${formatStack(stack)} (first wins)`,
  };
};

export const FOLDER_INPUT = {
  type: 'string',
  description:
    'Workspace folder whose load order answers, by the name the explorer shows (or its path). Default: the highest layer, normally the mod.',
  maxLength: 1000,
} as const;

export const TARGET_INPUT = {
  type: 'string',
  description:
    'Where to write: a mod folder or a mod archive, by the name bigfs_writeTargets lists (or its path). Default: the place kept for the workspace, else the first mod folder.',
  maxLength: 1000,
} as const;

export const DRY_RUN_INPUT = {
  type: 'boolean',
  description: 'true plans the change and returns every file it would create or change, writing nothing. Use it first, then call again without it.',
} as const;

export const resolveToolTarget = (context: Pick<AgentToolContext, 'listWriteTargets'>, target?: string): AgentWriteTarget => {
  const targets = context.listWriteTargets();

  if (!targets.length) {
    throw new AgentToolError(
      'There is no place to write: open a mod folder as a workspace folder, or put a mod archive (.big) in a folder bigFS shows. Game installs and the archives a game ships are never written.',
    );
  }

  const wanted = target && toInputKey(target);
  const found = wanted
    ? targets.find(
        ({ label, fsPath }) =>
          label.toLowerCase() === wanted || path.basename(fsPath).toLowerCase() === wanted || toInputKey(fsPath) === wanted,
      )
    : (targets.find(({ isKept }) => isKept) ?? targets.find(({ kind }) => kind === 'folder') ?? targets[0]);

  if (!found) {
    throw new AgentToolError(
      `No place to write is called "${target}". The places are: ${targets.map(({ label }) => label).join(', ')}. Game installs and the archives a game ships are never written.`,
    );
  }
  return found;
};
