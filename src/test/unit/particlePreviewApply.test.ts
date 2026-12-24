import * as assert from 'assert';
import { createFakeEditorWorkspace } from './fakeEditorWorkspace';
import type { FakeModLayers } from './fakeEditorWorkspace';
import { requireWithVscode } from './requireWithVscode';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import { findNumericFields } from '../../formats/particles/particleValueEdits';
import type { NumericField } from '../../formats/particles/particleValueEdits';

const SYSTEM = [
  'FXParticleSystem Mist',
  '  System',
  '    Lifetime = 20 30',
  '    Size = 4 6',
  '  End',
  '  Color = DefaultColor',
  '    Color1 = R:255 G:0 B:0 0',
  '    Color2 = R:0 G:0 B:255 30',
  '  End',
  'End',
  '',
].join('\n');

const GAME_FILE = '/game/data/ini/fxparticlesystem.ini';
const MOD_FILE = '/mod/data/ini/fxparticlesystem.ini';

interface Preview {
  receive(message: Record<string, unknown>): Promise<void>;
  settled(): Promise<void>;
  readonly lastScene: { values: Record<string, number>; keys: string[]; fields: NumericField[] } | undefined;
}

const findField = (keyword: string, part: string) =>
  findNumericFields(findParticleDefinitions(SYSTEM)[0]).find((field) => field.keyword === keyword && field.part === part)!;

const openPreview = async (files: Record<string, string>, path: string, layers?: FakeModLayers) => {
  const workspace = createFakeEditorWorkspace(files, undefined, layers);
  const commands: unknown[][] = [];
  const answers: (string | undefined)[] = [];

  workspace.index.whenReady = async () => undefined;
  workspace.vscode.commands.executeCommand = async (...args: unknown[]) => {
    commands.push(args);
    return undefined;
  };
  workspace.vscode.window.showInformationMessage = (async (_message: string, ...rest: unknown[]) => {
    const answer = answers.shift();

    return rest.some((item) => item === answer) ? answer : undefined;
  }) as never;

  /* eslint-disable @typescript-eslint/no-require-imports */
  const { registerParticlePreview } = requireWithVscode(
    workspace.vscode,
    () => require('../../features/particles/particlePreview') as typeof import('../../features/particles/particlePreview'),
  );
  /* eslint-enable @typescript-eslint/no-require-imports */
  const { createWriteTargetStore } = requireWithVscode(
    workspace.vscode,
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    () => require('../../services/archives/writeTargets') as typeof import('../../services/archives/writeTargets'),
  );
  const memento = { get: () => undefined, update: () => Promise.resolve(), keys: () => [] };

  registerParticlePreview(
    { ...workspace.context, globalState: memento } as never,
    [],
    {
      archives: workspace.archives,
      gameView: workspace.gameView,
      index: workspace.index,
      documents: workspace.documents,
      targets: createWriteTargetStore(workspace.context.workspaceState as never),
    } as never,
    undefined,
  );

  const preview = (await workspace.runCommand('bigfs.previewParticles', workspace.toUri(path), 'Mist')) as Preview;

  await preview.settled();

  const send = async (message: Record<string, unknown>) => {
    await preview.receive(message);
    await preview.settled();
  };

  return { workspace, preview, send, commands, answers };
};

suite('Particle preview: changes until applied', () => {
  test("a changed row's ↺ puts back that row alone, and Reset all forgets every value and key", async () => {
    const { preview, send } = await openPreview({ '/mod/fx.ini': SYSTEM }, '/mod/fx.ini');
    const lifetime = findField('Lifetime', 'min');
    const size = findField('Size', 'max');

    await send({ kind: 'set', id: lifetime.id, value: 25 });
    await send({ kind: 'set', id: size.id, value: 9 });
    await send({ kind: 'resetValues', ids: [lifetime.id] });

    assert.deepStrictEqual(preview.lastScene!.values, { [size.id]: 9 });

    await send({ kind: 'keys', keyKind: 'Color', keys: [{ rgb: [255, 0, 0], frame: 0 }, { rgb: [0, 255, 0], frame: 10 }, { rgb: [0, 0, 255], frame: 30 }] });

    assert.deepStrictEqual(preview.lastScene!.keys, ['Color']);
    assert.strictEqual(preview.lastScene!.fields.filter((field) => /^color\d$/i.test(field.keyword) && field.part === 'frame').length, 3);

    await send({ kind: 'reset' });

    assert.deepStrictEqual(preview.lastScene!.values, {});
    assert.deepStrictEqual(preview.lastScene!.keys, []);
  });

  test('keys added stay previewed, the file untouched, until Apply writes them with the values in one edit', async () => {
    const { workspace, send } = await openPreview({ '/mod/fx.ini': SYSTEM }, '/mod/fx.ini');

    await send({ kind: 'keys', keyKind: 'Color', keys: [{ rgb: [255, 0, 0], frame: 0 }, { rgb: [0, 255, 0], frame: 10 }, { rgb: [0, 0, 255], frame: 30 }] });
    await send({ kind: 'set', id: findField('Lifetime', 'max').id, value: 40 });

    assert.strictEqual(workspace.getText('/mod/fx.ini'), SYSTEM);

    await send({ kind: 'apply' });

    assert.strictEqual(
      workspace.getText('/mod/fx.ini'),
      SYSTEM.replace('Lifetime = 20 30', 'Lifetime = 20 40').replace('    Color2 = R:0 G:0 B:255 30', '    Color2 = R:0 G:255 B:0 10\n    Color3 = R:0 G:0 B:255 30'),
    );
  });

  test("Apply on a system in a game file writes the mod's own version of the file with the change, and the preview reads that version after", async () => {
    const { workspace, preview, send } = await openPreview({ [GAME_FILE]: SYSTEM }, GAME_FILE, { mod: '/mod', game: '/game' });
    const lifetime = findField('Lifetime', 'max');

    await send({ kind: 'set', id: lifetime.id, value: 40 });
    await send({ kind: 'apply' });

    assert.strictEqual(workspace.getText(GAME_FILE), SYSTEM);
    assert.strictEqual(workspace.getText(MOD_FILE).replace(/\r\n/g, '\n').trimEnd(), SYSTEM.replace('Lifetime = 20 30', 'Lifetime = 20 40').trimEnd());

    await send({ kind: 'set', id: lifetime.id, value: 50 });

    assert.strictEqual(preview.lastScene!.fields.find((field) => field.id === lifetime.id)!.value, 40);

    await send({ kind: 'apply' });

    assert.match(workspace.getText(MOD_FILE), /Lifetime = 20 50/);
    assert.strictEqual(workspace.getText(GAME_FILE), SYSTEM);
  });

  test('undo steps through the changes, also back past a save, until the block changes elsewhere', async () => {
    const { workspace, preview, send } = await openPreview({ '/mod/fx.ini': SYSTEM }, '/mod/fx.ini');
    const lifetime = findField('Lifetime', 'max');
    const size = findField('Size', 'max');

    await send({ kind: 'set', id: lifetime.id, value: 40 });
    await send({ kind: 'set', id: size.id, value: 9 });
    await send({ kind: 'reset' });
    await send({ kind: 'undo' });

    assert.deepStrictEqual(preview.lastScene!.values, { [lifetime.id]: 40, [size.id]: 9 });

    await send({ kind: 'apply' });
    await send({ kind: 'undo' });

    assert.deepStrictEqual(preview.lastScene!.values, { [lifetime.id]: 40 });
    assert.strictEqual(preview.lastScene!.fields.find((field) => field.id === size.id)!.value, 6);
    assert.match(workspace.getText('/mod/fx.ini'), /Size = 4 9/);

    await send({ kind: 'apply' });

    assert.match(workspace.getText('/mod/fx.ini'), /Lifetime = 20 40\r?\n\s+Size = 4 6/);
  });

  test('a block from before a save is not written over one changed elsewhere since', async () => {
    const { workspace, send } = await openPreview({ '/mod/fx.ini': SYSTEM }, '/mod/fx.ini');

    await send({ kind: 'set', id: findField('Lifetime', 'max').id, value: 40 });
    await send({ kind: 'apply' });
    await send({ kind: 'undo' });

    const typed = workspace.getText('/mod/fx.ini').replace('Size = 4 6', 'Size = 5 6');

    workspace.setText('/mod/fx.ini', typed);
    await send({ kind: 'apply' });

    assert.strictEqual(workspace.getText('/mod/fx.ini'), typed);
    assert.ok(workspace.posted.some((message) => message.kind === 'notice' && /nothing was written/.test(String(message.message))));
  });

  test('Open in FX Editor with changes asks: Apply writes them first, the other opens and keeps them, dismissing opens nothing', async () => {
    const { workspace, preview, send, commands, answers } = await openPreview({ '/mod/fx.ini': SYSTEM }, '/mod/fx.ini');
    const lifetime = findField('Lifetime', 'max');
    const opened = () => commands.filter(([id]) => id === 'bigfs.editFx').length;

    await send({ kind: 'set', id: lifetime.id, value: 40 });
    await send({ kind: 'openInFxEditor' });

    assert.strictEqual(opened(), 0);

    answers.push('Open without them');
    await send({ kind: 'openInFxEditor' });

    assert.strictEqual(opened(), 1);
    assert.deepStrictEqual(preview.lastScene!.values, { [lifetime.id]: 40 });
    assert.strictEqual(workspace.getText('/mod/fx.ini'), SYSTEM);

    answers.push('Save and open');
    await send({ kind: 'openInFxEditor' });

    assert.strictEqual(opened(), 2);
    assert.deepStrictEqual(preview.lastScene!.values, {});
    assert.match(workspace.getText('/mod/fx.ini'), /Lifetime = 20 40/);
  });

  test("Apply on a game file the mod has its own version of writes into that version when it reads the same, and refuses when it reads otherwise", async () => {
    const lifetime = findField('Lifetime', 'max');
    const same = await openPreview({ [GAME_FILE]: SYSTEM, [MOD_FILE]: SYSTEM }, GAME_FILE, { mod: '/mod', game: '/game' });

    await same.send({ kind: 'set', id: lifetime.id, value: 40 });
    await same.send({ kind: 'apply' });

    assert.strictEqual(same.workspace.getText(MOD_FILE), SYSTEM.replace('Lifetime = 20 30', 'Lifetime = 20 40'));
    assert.strictEqual(same.workspace.getText(GAME_FILE), SYSTEM);

    const changed = SYSTEM.replace('Size = 4 6', 'Size = 8 8');
    const other = await openPreview({ [GAME_FILE]: SYSTEM, [MOD_FILE]: changed }, GAME_FILE, { mod: '/mod', game: '/game' });

    await other.send({ kind: 'set', id: lifetime.id, value: 40 });
    await other.send({ kind: 'apply' });

    assert.strictEqual(other.workspace.getText(MOD_FILE), changed);
    assert.ok(other.workspace.posted.some((message) => message.kind === 'notice' && /writes Mist otherwise/.test(String(message.message))));
    assert.deepStrictEqual(other.preview.lastScene!.values, { [lifetime.id]: 40 });
  });

  test('a variant goes after the system in a file bigFS writes, into the mod for a game file, and is refused for a flat system in a game file', async () => {
    const size = findField('Size', 'max');
    const beside = await openPreview({ '/mod/fx.ini': SYSTEM }, '/mod/fx.ini');

    await beside.send({ kind: 'set', id: size.id, value: 9 });
    await beside.send({ kind: 'variant', name: 'MistBig' });

    assert.match(beside.workspace.getText('/mod/fx.ini'), /^FXParticleSystem Mist\n[\s\S]*Size = 4 6\n[\s\S]*\nEnd\n\nFXParticleSystem MistBig\n[\s\S]*Size = 4 9\n/);
    assert.deepStrictEqual(beside.preview.lastScene!.values, {});

    const game = await openPreview({ [GAME_FILE]: SYSTEM }, GAME_FILE, { mod: '/mod', game: '/game' });

    await game.send({ kind: 'set', id: size.id, value: 9 });
    await game.send({ kind: 'variant', name: 'MistBig' });

    assert.strictEqual(game.workspace.getText(GAME_FILE), SYSTEM);
    assert.match(game.workspace.getText(MOD_FILE), /FXParticleSystem MistBig\r?\n[\s\S]*Size = 4 9/);

    const FLAT = 'ParticleSystem Mist\n  Lifetime = 20 30\nEnd\n';
    const flat = await openPreview({ '/game/data/ini/particlesystem.ini': FLAT }, '/game/data/ini/particlesystem.ini', { mod: '/mod', game: '/game' });
    const flatLifetime = findNumericFields(findParticleDefinitions(FLAT)[0])[0];

    await flat.send({ kind: 'set', id: flatLifetime.id, value: 5 });
    await flat.send({ kind: 'variant', name: 'MistBig' });

    assert.deepStrictEqual(flat.workspace.createdFiles, []);
    assert.ok(flat.workspace.posted.some((message) => message.kind === 'notice' && /flat form/.test(String(message.message))));
  });

  test('a file changed while Apply plans its edit is not written, and the values stay previewed', async () => {
    const { workspace, preview, send } = await openPreview({ '/mod/fx.ini': SYSTEM }, '/mod/fx.ini');
    const lifetime = findField('Lifetime', 'max');
    const typed = SYSTEM.replace('Size = 4 6', 'Size = 5 6');

    await send({ kind: 'set', id: lifetime.id, value: 40 });
    workspace.setDuringNextParse(() => workspace.setText('/mod/fx.ini', typed));
    await send({ kind: 'apply' });

    assert.strictEqual(workspace.getText('/mod/fx.ini'), typed);
    assert.ok(workspace.posted.some((message) => message.kind === 'notice' && /nothing was written/.test(String(message.message))));
    assert.deepStrictEqual(preview.lastScene!.values, { [lifetime.id]: 40 });
  });
});
