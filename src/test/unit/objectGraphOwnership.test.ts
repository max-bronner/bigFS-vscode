import * as assert from 'assert';
import { createFakeEditorWorkspace } from './fakeEditorWorkspace';
import type { FakeEditorWorkspace } from './fakeEditorWorkspace';
import { requireWithVscode } from './requireWithVscode';
import { listNodeRows } from '../../game/objects/objectGraph';
import type { GraphNode, GraphPort, ObjectGraph } from '../../game/objects/objectGraph';
import type { GraphOwnership } from '../../webview/objectGraph/protocol';

const UNIT = [
  'Object TestUnit',
  '  WeaponSet',
  '    Conditions = None',
  '    Weapon = PRIMARY TestSword',
  '  End',
  '  Body = ActiveBody ModuleTag_Body',
  '    MaxHealth = 100',
  '  End',
  'End',
  '',
].join('\r\n');

const GAME_WEAPONS = ['Weapon TestSword', '  AttackRange = 10', 'End', 'Weapon TestBow', '  AttackRange = 20', 'End', ''].join('\r\n');

const GAME = {
  '/game/data/ini/object/unit.ini': UNIT,
  '/game/data/ini/weapon.ini': GAME_WEAPONS,
};

type Drawing = { kind: string; revision: number; layoutKey: string; graph: ObjectGraph; ownership: GraphOwnership };

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const findNode = (drawing: Drawing, id: string): GraphNode | undefined => drawing.graph.nodes.find((node) => node.id === id);

const findPort = (drawing: Drawing, name: string): GraphPort =>
  drawing.graph.nodes.flatMap((node) => listNodeRows(node).flatMap((row) => row.ports)).find((port) => port.name === name)!;

const openOnGameObject = async (files: Record<string, string>) => {
  const workspace = createFakeEditorWorkspace({ ...GAME, ...files }, undefined, { mod: '/mod', game: '/game' });

  workspace.index.whenReady = async () => undefined;
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { registerObjectGraphEditor } = requireWithVscode(
    workspace.vscode,
    () => require('../../features/objectGraph/objectGraphEditor') as typeof import('../../features/objectGraph/objectGraphEditor'),
  );
  /* eslint-enable @typescript-eslint/no-require-imports */

  registerObjectGraphEditor(
    workspace.context as never,
    { language: 'sage-ini' },
    workspace.documents as never,
    workspace.index as never,
    workspace.archives as never,
    workspace.gameView as never,
    { findUri: async () => undefined } as never,
    { ensure: async () => undefined, onDidChange: () => ({ dispose: () => undefined }) } as never,
  );

  const shown = (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/game/data/ini/object/unit.ini'), 0)) as Drawing;

  return { workspace, shown };
};

const ask = async (workspace: FakeEditorWorkspace, message: unknown): Promise<Drawing> => {
  await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/game/data/ini/object/unit.ini'), 0, message);
  await settle();
  return (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/game/data/ini/object/unit.ini'), 0)) as Drawing;
};

suite('Object graph ownership', () => {
  test("draws a definition the mod overrides from the mod's file, on a graph opened on the game's object", async () => {
    const { shown } = await openOnGameObject({ '/mod/data/ini/weapon.ini': GAME_WEAPONS.replace('AttackRange = 10', 'AttackRange = 99') });

    assert.deepStrictEqual(
      [findNode(shown, 'def:weapon:testsword')?.place?.uri, findNode(shown, 'def:weapon:testsword')?.place?.isReadOnly],
      ['file:///mod/data/ini/weapon.ini', false],
    );
  });

  test('says the object is in the game\'s files and which mod its own version goes into', async () => {
    const { shown } = await openOnGameObject({ '/mod/readme.txt': '' });

    assert.deepStrictEqual(shown.ownership, { canWrite: false, mod: 'mod', ownPath: 'data/ini/object/unit.ini' });
    assert.strictEqual(findNode(shown, 'object')?.place?.isReadOnly, true);
  });

  test("opens on the mod's own copy of the object's file, same layout, when the game the mod sees loads it", async () => {
    const { shown } = await openOnGameObject({ '/mod/data/ini/object/unit.ini': UNIT.replace('MaxHealth = 100', 'MaxHealth = 300') });

    assert.deepStrictEqual(
      [findNode(shown, 'object')?.place?.uri, findNode(shown, 'object')?.place?.isReadOnly, shown.ownership.canWrite, shown.layoutKey],
      ['file:///mod/data/ini/object/unit.ini', false, true, 'data/ini/object/unit.ini#testunit'],
    );
  });

  test("makes the object's whole file the mod's own and draws the mod's copy, writable", async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/readme.txt': '' });
    workspace.send({ kind: 'own', revision: shown.revision, node: 'object' });
    await settle();

    const after = (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/game/data/ini/object/unit.ini'), 0)) as Drawing;

    assert.deepStrictEqual(workspace.createdFiles, ['/mod/data/ini/object/unit.ini']);
    assert.strictEqual(workspace.getText('/mod/data/ini/object/unit.ini'), UNIT);
    assert.deepStrictEqual(
      [findNode(after, 'object')?.place?.uri, findNode(after, 'object')?.place?.isReadOnly, after.layoutKey],
      ['file:///mod/data/ini/object/unit.ini', false, shown.layoutKey],
    );
    assert.strictEqual(workspace.questions.length, 1);
  });

  test("goes back to the game's object once the own version of its file is deleted by the graph's Undo", async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/readme.txt': '' });

    workspace.send({ kind: 'own', revision: shown.revision, node: 'object' });
    await settle();
    workspace.send({ kind: 'undo' });
    await settle();

    const drawn = workspace.posted.filter((message) => message.kind === 'graph' || message.kind === 'graphDelta' || message.kind === 'missing').at(-1);

    assert.strictEqual(workspace.getText('/mod/data/ini/object/unit.ini'), undefined);
    assert.notStrictEqual(drawn?.kind, 'missing');
  });

  test("makes a module's file the mod's own as the object's", async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/readme.txt': '' });
    const module = shown.graph.nodes.find((node) => node.kind === 'module')!;
    const after = await ask(workspace, { kind: 'own', revision: shown.revision, node: module.id });

    assert.strictEqual(findNode(after, module.id)?.place?.isReadOnly, false);
  });

  test("changes a definition for everything that names it in the mod's own copy of its whole file", async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/readme.txt': '' });
    const after = await ask(workspace, { kind: 'copy', revision: shown.revision, node: 'def:weapon:testsword', mode: 'override' });

    assert.strictEqual(workspace.getText('/mod/data/ini/weapon.ini'), GAME_WEAPONS);
    assert.deepStrictEqual(
      [findNode(after, 'def:weapon:testsword')?.place?.uri, findNode(after, 'def:weapon:testsword')?.place?.isReadOnly],
      ['file:///mod/data/ini/weapon.ini', false],
    );
  });

  test("rewires a copy from the game's object in the mod's own version of the object's file", async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/data/ini/weapon.ini': GAME_WEAPONS });
    const port = findPort(shown, 'TestSword');
    const after = await ask(workspace, { kind: 'copy', revision: shown.revision, node: 'def:weapon:testsword', mode: 'copy', port: port.id, name: 'Mod_TestSword' });

    assert.strictEqual(workspace.getText('/mod/data/ini/object/unit.ini'), UNIT.replace('PRIMARY TestSword', 'PRIMARY Mod_TestSword'));
    assert.match(workspace.getText('/mod/data/ini/weapon.ini'), /^Weapon Mod_TestSword\r?\n {2}AttackRange = 10\r?\nEnd/m);
    assert.strictEqual(workspace.getText('/game/data/ini/object/unit.ini'), UNIT);
    assert.deepStrictEqual(
      [findNode(after, 'object')?.place?.uri, findNode(after, 'def:weapon:mod_testsword')?.place?.isReadOnly],
      ['file:///mod/data/ini/object/unit.ini', false],
    );
  });

  test('copies a definition the graph does not draw, picked by name, and pins it', async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/data/ini/weapon.ini': GAME_WEAPONS });
    const after = await ask(workspace, { kind: 'copy', revision: shown.revision, source: { namespace: 'Weapon', name: 'TestBow' }, mode: 'copy', name: 'Mod_TestBow' });

    assert.match(workspace.getText('/mod/data/ini/weapon.ini'), /^Weapon Mod_TestBow\r?\n {2}AttackRange = 20\r?\nEnd/m);
    assert.strictEqual(findNode(after, 'def:weapon:mod_testbow')?.isPinned, true);
  });

  test('writes a new definition from its template where the game loads its kind, pinned, and unpins it', async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/readme.txt': '' });
    const created = await ask(workspace, { kind: 'create', revision: shown.revision, keyword: 'weapon', name: 'Mod_NewWeapon' });

    assert.match(workspace.getText('/mod/data/ini/weapon.ini'), /^Weapon TestBow\r?\n {2}AttackRange = 20\r?\nEnd\r?\n\r?\nWeapon Mod_NewWeapon\r?\n {2}AttackRange = /m);
    assert.strictEqual(findNode(created, 'def:weapon:mod_newweapon')?.isPinned, true);

    const unpinned = await ask(workspace, { kind: 'pin', layoutKey: created.layoutKey, pinned: [] });

    assert.strictEqual(findNode(unpinned, 'def:weapon:mod_newweapon'), undefined);
  });

  test('wires a new definition to the port asked, owning the file the port is in', async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/readme.txt': '' });
    const port = findPort(shown, 'TestSword');
    const after = await ask(workspace, { kind: 'create', revision: shown.revision, keyword: 'Weapon', name: 'Mod_NewWeapon', port: port.id });

    assert.match(workspace.getText('/mod/data/ini/object/unit.ini'), /Weapon = PRIMARY Mod_NewWeapon/);
    assert.ok(after.graph.wires.some((wire) => wire.to === 'def:weapon:mod_newweapon'));
  });

  test('pastes a definition into the file the game loads most of its kind from, not the first file that defines one', async () => {
    const { workspace, shown } = await openOnGameObject({ '/game/maps/aaa/map.ini': ['Weapon AAA_MapWeapon', '  AttackRange = 5', 'End', ''].join('\r\n') });
    const text = ['Weapon Mod_Pasted', '  AttackRange = 30', 'End'].join('\r\n');

    await ask(workspace, { kind: 'paste', revision: shown.revision, text, name: 'Mod_Pasted' });

    assert.deepStrictEqual(workspace.createdFiles, ['/mod/data/ini/weapon.ini']);
    assert.match(workspace.getText('/mod/data/ini/weapon.ini'), /^Weapon Mod_Pasted\r?\n {2}AttackRange = 30\r?\nEnd/m);
  });

  test("Edit in mod's two choices copy the whole file, the first opening the block there and the second singling out none", async () => {
    const block = await openOnGameObject({ '/mod/readme.txt': '' });
    const body = block.shown.graph.nodes.find((node) => node.kind === 'module' && node.moduleTag === 'ModuleTag_Body')!;

    await ask(block.workspace, { kind: 'own', revision: block.shown.revision, node: body.id });

    const whole = await openOnGameObject({ '/mod/readme.txt': '' });

    await ask(whole.workspace, { kind: 'own', revision: whole.shown.revision, node: body.id, whole: true });

    const applied = [block, whole].map(({ workspace }) => workspace.posted.filter((message) => message.kind === 'applied').at(-1));

    assert.deepStrictEqual(
      [block.workspace.getText('/mod/data/ini/object/unit.ini'), whole.workspace.getText('/mod/data/ini/object/unit.ini')],
      [UNIT, UNIT],
    );
    assert.deepStrictEqual(
      applied.map((message) => [message?.node, message?.line]),
      [
        [body.id, 5],
        [undefined, 0],
      ],
    );
  });

  test('a new definition under a name the game defines is refused, saying where, and nothing is written', async () => {
    const { workspace, shown } = await openOnGameObject({ '/mod/readme.txt': '' });

    const refused = await ask(workspace, { kind: 'create', revision: shown.revision, keyword: 'Weapon', name: 'TestBow' });

    await ask(workspace, { kind: 'paste', revision: refused.revision, text: ['Weapon TestSword', '  AttackRange = 30', 'End'].join('\r\n'), name: 'TestSword' });

    assert.deepStrictEqual(workspace.createdFiles, []);
    assert.deepStrictEqual(
      workspace.posted.filter((message) => message.kind === 'notice').map((message) => message.text),
      ['TestBow already exists in weapon.ini (game)', 'TestSword already exists in weapon.ini (game)'],
    );
  });

  test("sends a definition's first lines for a picker's preview", async () => {
    const { workspace } = await openOnGameObject({ '/mod/readme.txt': '' });

    workspace.send({ kind: 'definitionText', namespace: 'Weapon', name: 'TestBow' });
    await settle();
    assert.deepStrictEqual(
      workspace.posted.filter((message) => message.kind === 'definitionText').at(-1),
      { kind: 'definitionText', namespace: 'Weapon', name: 'TestBow', lines: ['Weapon TestBow', '  AttackRange = 20', 'End'], path: '/game/data/ini/weapon.ini' },
    );
  });
});
