import * as assert from 'assert';
import type { CancellationToken } from 'vscode';
import type { AgentTool, PlannedChanges } from '../../services/agentTools/agentTool';
import { requireWithVscode } from './requireWithVscode';

const toUri = ({ scheme, path }: { scheme: string; path: string }) => ({ scheme, path, toString: () => `${scheme}:${path}` });

const createVscode = () => {
  const answers = ['Review Changes', 'Allow'];
  const diffs: { before: string; after: string }[] = [];
  let provider: { provideTextDocumentContent(uri: unknown): string } | undefined;
  const vscode = {
    Uri: { from: toUri },
    window: { showWarningMessage: async () => answers.shift() },
    commands: {
      executeCommand: async (command: string, before: { toString(): string }, after: { toString(): string }) => {
        if (command === 'vscode.diff') {
          diffs.push({ before: provider!.provideTextDocumentContent(before), after: provider!.provideTextDocumentContent(after) });
        }
      },
    },
    workspace: {
      registerTextDocumentContentProvider: (_scheme: string, given: typeof provider) => {
        provider = given;
        return { dispose: () => undefined };
      },
    },
  };

  return { vscode, diffs };
};

suite('Agent server write confirmation', () => {
  test('Review Changes shows a created copy against the file it copies, not an empty one (key test)', async () => {
    const { vscode, diffs } = createVscode();
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { createWriteConfirmation } = requireWithVscode(vscode, () => require('../../features/agentTools/confirmAgentWrite') as typeof import('../../features/agentTools/confirmAgentWrite'));
    /* eslint-enable @typescript-eslint/no-require-imports */
    const [confirm] = createWriteConfirmation({ parseAddress: () => undefined });
    const plan: PlannedChanges = {
      title: 'Edit INI in MyMod',
      files: [{ path: '/mod/data/ini/weapon.ini', change: 'create', before: 'Weapon Spear\n  AttackRange = 20\nEnd\n', after: 'Weapon Spear\n  AttackRange = 30\nEnd\n' }],
    };
    const allowed = await confirm({ displayName: 'Edit INI' } as AgentTool, plan, { isCancellationRequested: false } as CancellationToken);

    assert.strictEqual(allowed, true);
    assert.deepStrictEqual(diffs, [{ before: 'Weapon Spear\n  AttackRange = 20\nEnd\n', after: 'Weapon Spear\n  AttackRange = 30\nEnd\n' }]);
  });
});
