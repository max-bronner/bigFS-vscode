import * as assert from 'assert';
import { createFakeEditorWorkspace } from './fakeEditorWorkspace';
import type { FakeEditorWorkspace } from './fakeEditorWorkspace';
import { requireWithVscode } from './requireWithVscode';
import type { ObjectGraph } from '../../game/objects/objectGraph';
import { resolveDrawing } from '../../webview/objectGraph/resolveDrawing';
import type { HeldDrawing } from '../../webview/objectGraph/resolveDrawing';
import type { ObjectGraphMessage } from '../../webview/objectGraph/protocol';
import type { OverviewFacts } from '../../game/objects/objectFacts';

const UNIT = [
  'Object TestUnit',
  '  VoicePriority = 5',
  '  WeaponSet',
  '    Conditions = None',
  '    Weapon = PRIMARY TestSword',
  '  End',
  '  Body = ActiveBody ModuleTag_Body',
  '    MaxHealth = 100',
  '  End',
  'End',
  '',
].join('\n');

const LIBRARY = [
  'Weapon TestSword',
  '  AttackRange = 10',
  'End',
  'Weapon TestBow',
  '  AttackRange = 20',
  'End',
  '',
].join('\n');

type GraphMessage = { kind: 'graph'; revision: number; graph: ObjectGraph };

const readPageGraph = (posted: FakeEditorWorkspace['posted']) =>
  (posted as ObjectGraphMessage[]).reduce<HeldDrawing | undefined>((held, message) => {
    if (message.kind === 'graph' || message.kind === 'graphDelta') {
      const graph = resolveDrawing(held, message);

      assert.ok(graph, 'a drawing builds on the one the page holds');
      return { graph, revision: message.revision, layoutKey: message.layoutKey };
    }
    return message.kind === 'missing' ? undefined : held;
  }, undefined);

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const openEditor = async (
  workspace: FakeEditorWorkspace,
  gameLanguage = { ensure: async () => undefined, onDidChange: (_listener: () => void) => ({ dispose: () => undefined }) },
) => {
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
    {} as never,
    { findUri: async () => undefined } as never,
    gameLanguage as never,
  );
  return (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/unit.ini'), 0)) as GraphMessage;
};

suite('Object graph editor', () => {
  test('handles the page messages one at a time, in the order they came', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);
    const before = workspace.posted.length;

    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'object', action: { kind: 'setField', line: 1, value: '7' } } });
    workspace.send({ kind: 'names', namespaces: ['Weapon'] });
    await settle();

    assert.deepStrictEqual(
      workspace.posted.slice(before).map((message) => message.kind).filter((kind) => kind !== 'applied').slice(0, 2),
      ['graphDelta', 'names'],
    );
    assert.match(workspace.getText('/unit.ini'), /VoicePriority = 7/);
  });

  test('says what an edit wrote, and on which line in a tooltip, before the drawing that shows it', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);
    const before = workspace.posted.length;

    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'setField', line: 1, value: '12' } } });
    await settle();

    assert.deepStrictEqual(
      workspace.posted.slice(before, before + 2).map((message) => (message.kind === 'applied' ? `${message.text} (${message.where})` : message.kind)),
      ['Changed Range to 12 (/library.ini, line 2)', 'graphDelta'],
    );
  });

  test('sends the page the graph without the block text its edits are checked against', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);

    assert.ok(!JSON.stringify(shown).includes('    MaxHealth = 100'));
    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'object', action: { kind: 'setField', line: 7, value: '250' } } });
    await settle();
    assert.match(workspace.getText('/unit.ini'), /^ {4}MaxHealth = 250$/m);
  });

  test('draws the graph once for an edit, not again when its change event follows', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);
    const before = workspace.posted.length;

    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'object', action: { kind: 'setField', line: 1, value: '7' } } });
    await new Promise((resolve) => setTimeout(resolve, 500));

    assert.deepStrictEqual(workspace.posted.slice(before).map((message) => message.kind), ['applied', 'graphDelta']);
  });

  test('reads a file the graph names once, and again only once it changed', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });

    await openEditor(workspace);
    await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/unit.ini'), 0);
    workspace.changeOnDisk('/library.ini', LIBRARY.replace('AttackRange = 10', 'AttackRange = 15'));

    const { graph } = (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/unit.ini'), 0)) as GraphMessage;

    assert.deepStrictEqual(
      [workspace.diskReads.filter((path) => path === '/library.ini').length, graph.nodes.find((node) => node.id === 'def:weapon:testsword')?.rows[0].value],
      [2, '15'],
    );
  });

  test('reads a file changed while the panel was closed again when it opens', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });

    await openEditor(workspace);
    workspace.closePanel();
    workspace.changeOnDisk('/library.ini', LIBRARY.replace('AttackRange = 10', 'AttackRange = 15'));

    const { graph } = (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/unit.ini'), 0)) as GraphMessage;

    assert.strictEqual(graph.nodes.find((node) => node.id === 'def:weapon:testsword')?.rows[0].value, '15');
  });

  test('reads the graph again when an archive changes', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });

    await openEditor(workspace);
    workspace.changeInArchive('/library.ini', LIBRARY.replace('AttackRange = 10', 'AttackRange = 15'));
    await new Promise((resolve) => setTimeout(resolve, 500));

    const graph = readPageGraph(workspace.posted)!.graph;

    assert.strictEqual(graph.nodes.find((node) => node.id === 'def:weapon:testsword')?.rows[0].value, '15');
  });

  test('reads the graph again for another file only once the index read it, without bringing the index level itself', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({
      '/unit.ini': UNIT.replace('TestSword', 'TestAxe'),
      '/library.ini': LIBRARY,
      '/axe.ini': '',
    });

    await openEditor(workspace);
    await workspace.vscode.workspace.openTextDocument(workspace.toUri('/axe.ini'));

    const [syncs, drawings] = [workspace.getSyncCount(), workspace.posted.length];

    workspace.setText('/axe.ini', '; typing\n');
    await new Promise((resolve) => setTimeout(resolve, 900));
    assert.deepStrictEqual([workspace.getSyncCount() - syncs, workspace.posted.length - drawings], [0, 0]);
  });

  test('draws a missing name once another file defines it', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({
      '/unit.ini': UNIT.replace('TestSword', 'TestAxe'),
      '/library.ini': LIBRARY,
      '/axe.ini': '',
    });

    await openEditor(workspace);
    await workspace.vscode.workspace.openTextDocument(workspace.toUri('/axe.ini'));
    workspace.setText('/axe.ini', 'Weapon TestAxe\n  AttackRange = 5\nEnd\n');
    workspace.reindex();
    await new Promise((resolve) => setTimeout(resolve, 900));

    const graph = readPageGraph(workspace.posted)!.graph;

    assert.deepStrictEqual(
      graph.nodes.filter((node) => node.title === 'TestAxe').map((node) => node.kind),
      ['definition'],
    );
  });

  test('draws a missing name once the index read a file created on disk, however long that took', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT.replace('TestSword', 'TestAxe'), '/library.ini': LIBRARY });

    await openEditor(workspace);
    workspace.createOnDisk('/axe.ini', 'Weapon TestAxe\n  AttackRange = 5\nEnd\n');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    workspace.reindex();
    await new Promise((resolve) => setTimeout(resolve, 500));

    const graph = readPageGraph(workspace.posted)!.graph;

    assert.deepStrictEqual(
      graph.nodes.filter((node) => node.title === 'TestAxe').map((node) => node.kind),
      ['definition'],
    );
  });

  test('reads the Overview again when a macro it shows changes in a file the graph does not draw', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({
      '/unit.ini': UNIT.replace('MaxHealth = 100', 'MaxHealth = TEST_HEALTH'),
      '/library.ini': LIBRARY,
      '/macros.ini': '#define TEST_HEALTH 100\n',
    });
    const readMacro = () =>
      (workspace.posted.filter((message) => message.facts).at(-1)?.facts as OverviewFacts | undefined)?.macros.test_health?.value;

    await openEditor(workspace);

    const shown = readMacro();

    workspace.changeOnDisk('/macros.ini', '#define TEST_HEALTH 250\n');
    workspace.reindex();
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepStrictEqual([shown, readMacro()], ['100', '250']);
  });

  test('writes a macro only while its #define holds the value the page showed, as typed and not yet read by the index', async () => {
    const workspace = createFakeEditorWorkspace({
      '/unit.ini': UNIT.replace('MaxHealth = 100', 'MaxHealth = TEST_HEALTH'),
      '/library.ini': LIBRARY,
      '/macros.ini': '; health\n#define TEST_HEALTH 100\n',
    });
    const shown = await openEditor(workspace);

    await workspace.vscode.workspace.openTextDocument(workspace.toUri('/macros.ini'));
    workspace.setText('/macros.ini', '; health\n; tougher\n#define TEST_HEALTH 150\n');
    workspace.send({ kind: 'macro', revision: shown.revision, name: 'TEST_HEALTH', value: '300', shownValue: '100' });
    await settle();

    const refused = workspace.getText('/macros.ini');
    const drawn = readPageGraph(workspace.posted)!.revision;

    workspace.send({ kind: 'macro', revision: drawn, name: 'TEST_HEALTH', value: '300', shownValue: '150' });
    await settle();
    assert.deepStrictEqual(
      [refused, workspace.getText('/macros.ini')],
      ['; health\n; tougher\n#define TEST_HEALTH 150\n', '; health\n; tougher\n#define TEST_HEALTH 300\n'],
    );
    assert.match(JSON.stringify(workspace.posted.filter((message) => message.kind === 'notice')), /TEST_HEALTH was changed to 150/);
  });

  test('says the object is gone when its file is deleted, without an error', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });

    await openEditor(workspace);
    workspace.deleteOnDisk('/unit.ini');
    await new Promise((resolve) => setTimeout(resolve, 500));

    assert.deepStrictEqual([workspace.posted.at(-1), workspace.errors], [{ kind: 'missing', name: 'TestUnit' }, []]);
  });

  test('keeps a layout the page sent for an object under that object, though another replaced it since', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY, '/other.ini': 'Object OtherUnit\nEnd\n' });
    const first = (await openEditor(workspace)) as GraphMessage & { layoutKey: string };
    const second = (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/other.ini'), 0)) as GraphMessage & { layoutKey: string };

    workspace.send({ kind: 'layout', layoutKey: first.layoutKey, layout: { positions: { object: { x: 5, y: 6 } } } });
    await settle();

    const layouts = workspace.context.workspaceState.get('bigfs.objectGraphLayouts') as Record<string, { positions: object }>;

    assert.deepStrictEqual(
      [layouts[first.layoutKey]?.positions, layouts[second.layoutKey]?.positions],
      [{ object: { x: 5, y: 6 } }, undefined],
    );
  });

  test('reads the graph again when the game language changes, though no file did', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const listeners: (() => void)[] = [];
    let reads = 0;

    await openEditor(workspace, {
      ensure: async () => {
        reads += 1;
        return undefined;
      },
      onDidChange: (listener) => {
        listeners.push(listener);
        return { dispose: () => undefined };
      },
    });

    const before = reads;

    listeners.forEach((listener) => listener());
    await new Promise((resolve) => setTimeout(resolve, 500));

    assert.strictEqual(reads - before, 1);
  });

  test('sends no drawing the page shows already, unless the page asks for one', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);
    const before = workspace.posted.length;

    workspace.changeInArchive('/library.ini', LIBRARY);
    await new Promise((resolve) => setTimeout(resolve, 500));

    const afterRepeat = workspace.posted.length;

    workspace.send({ kind: 'ready' });
    await settle();

    const resent = workspace.posted.slice(afterRepeat) as GraphMessage[];

    assert.deepStrictEqual(
      [afterRepeat - before, resent.map((message) => message.kind), resent[0]?.revision > shown.revision],
      [0, ['graph'], true],
    );
  });

  test('sends only what an edit changed, which rebuilds the graph a whole drawing has, and the whole graph to a page that asks again', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);
    const before = workspace.posted.length;

    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'object', action: { kind: 'setField', line: 7, value: '250' } } });
    await settle();

    const sent = workspace.posted.slice(before).filter((message) => message.kind !== 'applied') as ObjectGraphMessage[];
    const delta = sent[0].kind === 'graphDelta' ? sent[0].delta : undefined;
    const whole = (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/unit.ini'), 0)) as GraphMessage;
    const held = readPageGraph(workspace.posted)!;

    workspace.send({ kind: 'ready' });
    await settle();

    assert.deepStrictEqual(
      [
        sent.map((message) => message.kind),
        delta?.nodes.changed.map((node) => node.title),
        [delta?.nodes.added.length, delta?.nodes.removed.length, delta?.wires.changed.length],
        held.revision === whole.revision && JSON.stringify(held.graph) === JSON.stringify(whole.graph),
        workspace.posted.at(-1)?.kind,
      ],
      [['graphDelta'], ['ActiveBody'], [0, 0, 0], true, 'graph'],
    );
  });

  test('a page holding another drawing than a delta builds on rebuilds nothing from it', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);

    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'object', action: { kind: 'setField', line: 1, value: '7' } } });
    await settle();

    const delta = workspace.posted.at(-1) as Extract<ObjectGraphMessage, { kind: 'graphDelta' }>;
    const held = { graph: shown.graph, revision: shown.revision, layoutKey: delta.layoutKey };

    assert.deepStrictEqual(
      [
        resolveDrawing(held, delta) !== undefined,
        resolveDrawing({ ...held, revision: shown.revision - 1 }, delta),
        resolveDrawing({ ...held, layoutKey: 'another' }, delta),
        resolveDrawing(undefined, delta),
      ],
      [true, undefined, undefined, undefined],
    );
  });

  test('plans an edit on the drawing it was asked of when a newer one has been sent since', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const older = await openEditor(workspace);
    const newer = (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/unit.ini'), 0)) as GraphMessage;

    workspace.send({ kind: 'edit', revision: older.revision, action: { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'setField', line: 1, value: '12' } } });
    await settle();

    assert.notStrictEqual(older.revision, newer.revision);
    assert.match(workspace.getText('/library.ini'), /^Weapon TestSword\n {2}AttackRange = 12\n/);
  });

  test('refuses an edit of a definition in a read-only file', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });

    workspace.readOnly.add('/library.ini');

    const shown = await openEditor(workspace);

    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'setField', line: 1, value: '12' } } });
    await settle();

    assert.strictEqual(workspace.getText('/library.ini'), LIBRARY);
    assert.match(JSON.stringify(workspace.posted.filter((message) => message.kind === 'notice')), /library\.ini is read-only/);
    assert.deepStrictEqual(workspace.errors, [], 'a refusal is told on the status line, not as a toast');
  });

  test('draws a definition at the line its file holds now, not the line the index last read', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });

    await openEditor(workspace);
    await workspace.vscode.workspace.openTextDocument(workspace.toUri('/library.ini'));
    workspace.setText('/library.ini', `Weapon TestAxe\n  AttackRange = 5\nEnd\n${LIBRARY}`);

    const { graph } = (await workspace.runCommand('bigfs.editObjectGraph', workspace.toUri('/unit.ini'), 0)) as GraphMessage;
    const sword = graph.nodes.find((node) => node.id === 'def:weapon:testsword');

    assert.deepStrictEqual([sword?.place?.line, sword?.rows[0].value], [3, '10']);
  });

  test('tells the page when handling its edit failed, so the page stops waiting for a drawing', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);

    workspace.setDuringNextParse(() => {
      throw new Error('The parse broke');
    });
    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'object', action: { kind: 'setField', line: 1, value: '7' } } });
    await settle();

    assert.deepStrictEqual(workspace.posted.at(-1), { kind: 'notice', text: 'The parse broke' });
  });

  test('undoes in the text only while the file is as the graph left it, and says why not on the status line', async function () {
    this.timeout(5000);

    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const undone: string[] = [];

    workspace.vscode.commands.executeCommand = async (command: unknown) => {
      if (command === 'undo') {
        undone.push(workspace.getText('/unit.ini'));
        workspace.setText('/unit.ini', UNIT);
      }
      return undefined;
    };

    const shown = await openEditor(workspace);
    const edit = (revision: number) =>
      workspace.send({ kind: 'edit', revision, action: { kind: 'object', action: { kind: 'setField', line: 1, value: '7' } } });

    edit(shown.revision);
    await settle();
    workspace.send({ kind: 'undo' });
    await new Promise((resolve) => setTimeout(resolve, 500));
    edit(readPageGraph(workspace.posted)!.revision);
    await settle();
    workspace.setText('/unit.ini', `; typed\n${workspace.getText('/unit.ini')}`);
    workspace.send({ kind: 'undo' });
    await settle();

    assert.deepStrictEqual(
      [undone.length, workspace.getText('/unit.ini').startsWith('; typed\n'), workspace.posted.at(-1)],
      [1, true, { kind: 'notice', text: '/unit.ini changed since the graph wrote it: undo there in the text editor instead' }],
    );
  });

  test('refuses an edit when the document changed while it was planned', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    const shown = await openEditor(workspace);

    workspace.setDuringNextParse(() => workspace.setText('/unit.ini', `; typed\n${workspace.getText('/unit.ini')}`));
    workspace.send({ kind: 'edit', revision: shown.revision, action: { kind: 'object', action: { kind: 'setField', line: 1, value: '7' } } });
    await settle();

    assert.strictEqual(workspace.getText('/unit.ini'), `; typed\n${UNIT}`);
    assert.match(JSON.stringify(workspace.posted.filter((message) => message.kind === 'notice')), /changed since the graph was drawn/);
    assert.deepStrictEqual(workspace.errors, [], 'a stale edit is told on the status line, not as a toast');
  });

  test('runs a recipe once the index has read every archive, since it writes into the files the index finds', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    let markIndexed: () => void = () => undefined;
    const indexed = new Promise<void>((resolve) => {
      markIndexed = resolve;
    });

    workspace.index.whenReady = () => indexed;

    const shown = await openEditor(workspace);
    const before = workspace.posted.length;
    const listNotices = () => workspace.posted.slice(before).filter((message) => message.kind === 'notice');

    workspace.send({ kind: 'recipe', revision: shown.revision, recipe: 'ability', name: 'Blast' });
    await settle();
    assert.deepStrictEqual(listNotices(), [], 'the recipe waits for the index');

    markIndexed();
    await settle();
    assert.match(JSON.stringify(listNotices()), /names no command set/);
  });

  test('writes a new definition once the index has read every archive, since it goes into the file the index finds', async () => {
    const workspace = createFakeEditorWorkspace({ '/unit.ini': UNIT, '/library.ini': LIBRARY });
    let markIndexed: () => void = () => undefined;
    const indexed = new Promise<void>((resolve) => {
      markIndexed = resolve;
    });

    workspace.index.whenReady = () => indexed;

    const shown = await openEditor(workspace);
    const before = workspace.posted.length;
    const listReplies = () => workspace.posted.slice(before).filter((message) => message.kind === 'notice' || message.kind === 'applied');

    workspace.send({ kind: 'create', revision: shown.revision, keyword: 'Weapon', name: 'TestAxe' });
    await settle();
    assert.deepStrictEqual(listReplies(), [], 'the new definition waits for the index');

    markIndexed();
    await settle();
    assert.ok(listReplies().length, 'the new definition is written or refused once the index is ready');
  });
});
