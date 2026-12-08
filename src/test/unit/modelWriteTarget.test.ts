import * as assert from 'assert';
import path from 'path';
import type { ModelWriteTarget } from '../../game/modelExchange/planModelWrites';
import type { Archive } from '../../services/archives/archive';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { ArchiveSource } from '../../services/archives/archiveSource';
import type { VirtualNode } from '../../services/archives/virtualNode';
import type { Memento, Uri } from 'vscode';
import { requireWithVscode } from './requireWithVscode';

type FakeUri = { scheme: 'file'; fsPath: string; path: string };

const toUri = (fsPath: string): FakeUri => ({ scheme: 'file', fsPath, path: fsPath.replace(/\\/g, '/') });
let offered: { label: string; target?: ModelWriteTarget }[] = [];

const fakeVscode = {
  Uri: { file: toUri },
  FileSystemError: { NoPermissions: (message: unknown) => new Error(String(message)) },
  window: {
    showQuickPick: async (items: { label: string; target?: ModelWriteTarget }[]) => {
      offered = items;
      return undefined;
    },
  },
  workspace: { workspaceFolders: [] },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { picker, policies, plans } = requireWithVscode(fakeVscode, () => ({
  picker: require('../../features/modelBridge/pickModelWriteTarget') as typeof import('../../features/modelBridge/pickModelWriteTarget'),
  policies: require('../../services/archives/archivePolicy') as typeof import('../../services/archives/archivePolicy'),
  plans: require('../../game/modelExchange/planModelWrites') as typeof import('../../game/modelExchange/planModelWrites'),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const INSTALL = path.join('C:', 'Games', 'ROTWK');
const ARCHIVES = ['!!quickgame.big', 'Maps.big', 'W3D.big'];

const createArchives = (): ArchiveModel => {
  const source = { id: 'rotwk', label: 'ROTWK', kind: 'rotwk', base: true, external: true, baseUri: toUri(INSTALL) } as unknown as ArchiveSource;
  const policy = policies.createArchivePolicy(() => [source]);
  const archives = ARCHIVES.map(
    (name) => ({ name, sourceId: 'rotwk', pathInSource: name, archivePath: path.join(INSTALL, name) }) as unknown as Archive,
  );

  return {
    getArchiveRoots: () => archives.map((archive) => ({ archive }) as unknown as VirtualNode),
    getArchiveByPath: (archivePath: string) => archives.find((archive) => archive.archivePath === archivePath),
    isReadOnly: policy.isArchiveReadOnly,
    isReadOnlyUri: (uri: Uri) => policy.isFileReadOnly(uri),
  } as unknown as ArchiveModel;
};

const createState = (last?: ModelWriteTarget): Memento =>
  ({ get: () => last, update: async () => undefined, keys: () => [] }) as unknown as Memento;

suite('Where an edited model is written', () => {
  setup(() => {
    offered = [];
  });

  test('a mod archive inside a game install is offered and takes the write, the game\'s own archives there are not', async () => {
    const archives = createArchives();

    await picker.pickModelWriteTarget(archives, createState());

    const targets = offered.flatMap((item) => (item.target?.kind === 'archive' ? [path.basename(item.target.archive)] : []));

    assert.deepStrictEqual(targets, ['!!quickgame.big']);
    for (const name of ARCHIVES) {
      const archive = archives.getArchiveByPath(path.join(INSTALL, name))!;
      const plan = plans.planModelWrites(
        { kind: 'archive', archive: archive.archivePath, isReadOnly: archives.isReadOnly(archive) },
        ['art/w3d/gu/guarcher_skn.w3d'],
      );

      assert.strictEqual('writes' in plan, name === '!!quickgame.big', name);
      if ('refusal' in plan) {
        assert.ok(plan.refusal.includes(archive.archivePath), plan.refusal);
      }
    }
  });

  test('a target picked last time is offered again only while it still takes the write', async () => {
    const archives = createArchives();

    await picker.pickModelWriteTarget(archives, createState({ kind: 'archive', archive: path.join(INSTALL, 'W3D.big'), isReadOnly: false }));
    assert.ok(!offered.some((item) => item.label.includes('W3D.big')));

    await picker.pickModelWriteTarget(archives, createState({ kind: 'archive', archive: path.join(INSTALL, '!!quickgame.big'), isReadOnly: false }));
    assert.ok(offered[0].label.includes('!!quickgame.big'), offered[0].label);
  });
});
