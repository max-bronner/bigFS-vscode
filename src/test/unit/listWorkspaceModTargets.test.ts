import * as assert from 'assert';
import { requireWithVscode } from './requireWithVscode';

interface FakeSource {
  id: string;
  kind: 'mod' | 'bfme2';
  base: boolean;
  external: boolean;
  baseUri: { scheme: string; fsPath: string };
}

const source = (id: string, fsPath: string, overrides: Partial<FakeSource> = {}): FakeSource => ({
  id,
  kind: 'mod',
  base: false,
  external: false,
  baseUri: { scheme: 'file', fsPath },
  ...overrides,
});

const sources: FakeSource[] = [
  source('mod', '/work/Edain'),
  source('outside', '/elsewhere/Other', { external: true }),
  source('remote', '/remote/Mod', { baseUri: { scheme: 'vscode-remote', fsPath: '/remote/Mod' } }),
  source('game', '/games/BFME2', { kind: 'bfme2', base: true }),
];
const archivesOf: Record<string, string[]> = {
  mod: ['/work/Edain/edain.big', '/work/Edain/maps.big'],
  outside: ['/elsewhere/Other/other.big'],
  remote: [],
  game: ['/games/BFME2/!mymod.big', '/games/BFME2/INI.big'],
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { listWorkspaceModTargets } = requireWithVscode({ Uri: { file: (fsPath: string) => ({ fsPath }) } }, () =>
  require('../../services/archives/listWorkspaceModTargets') as typeof import('../../services/archives/listWorkspaceModTargets'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const archives = {
  getSources: () => sources,
  getArchivesOf: (id: string) => (archivesOf[id] ?? []).map((archivePath) => ({ archivePath })),
  isReadOnlyUri: (uri: { fsPath: string }) => /maps\.big$/i.test(uri.fsPath),
};

suite('Workspace mod targets', () => {
  test('the targets are the workspace\'s mod folders, then the archives of its own sources, never a base game source, a folder outside the workspace, a remote one or an archive the game ships', () => {
    const targets = listWorkspaceModTargets(archives as never);

    assert.deepStrictEqual(targets, [
      { kind: 'folder', fsPath: '/work/Edain' },
      { kind: 'archive', fsPath: '/work/Edain/edain.big' },
      { kind: 'archive', fsPath: '/elsewhere/Other/other.big' },
    ]);
  });

  test('the target used last comes first, once however it is cased, and is dropped when it is an archive the game ships', () => {
    const own = listWorkspaceModTargets(archives as never, { kind: 'archive', fsPath: '/WORK/edain/Edain.big' });

    assert.deepStrictEqual(own[0], { kind: 'archive', fsPath: '/WORK/edain/Edain.big' });
    assert.strictEqual(own.length, 3);
    assert.ok(!listWorkspaceModTargets(archives as never, { kind: 'archive', fsPath: '/work/Edain/maps.big' }).some((target) => /maps\.big$/.test(target.fsPath)));
  });
});
