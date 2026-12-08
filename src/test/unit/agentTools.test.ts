import * as assert from 'assert';
import type { CancellationToken } from 'vscode';
import { validateJsonInput } from '../../core/validateJsonInput';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import type { AgentToolContext, NewObjectCall } from '../../services/agentTools/agentTool';
import { formatToolResult, MAX_RESULT_LENGTH } from '../../services/agentTools/formatToolResult';
import { runAgentTool } from '../../services/agentTools/runAgentTool';
import { CANCELLED, INDEX_BUILDING, waitForIndex } from '../../services/agentTools/waitForIndex';
import { createFixtureContext, makeToken, makeUri, resetContents, written } from './agentToolFixtures';
import type { ContextOptions } from './agentToolFixtures';

const tool = (name: string) => {
  const found = AGENT_TOOL_CATALOGUE.find((each) => each.name === name);

  assert.ok(found, name);
  return found;
};

const call = async (name: string, input: unknown, options: ContextOptions = {}, token = makeToken()) =>
  (await runAgentTool(tool(name), input, createFixtureContext(options), token)).text;

suite('Agent tools: input and result shaping', () => {
  test('an input is checked against the schema, every problem named', async () => {
    const answer = await runAgentTool(
      tool('bigfs_listDefinitions'),
      { limit: 500, colour: 'red' },
      createFixtureContext(),
      makeToken(),
    );

    assert.strictEqual(answer.isError, true);
    assert.match(answer.text, /"kind" is required/);
    assert.match(answer.text, /"limit" must be at most 200/);
    assert.match(answer.text, /"colour" is not an input of this tool/);
  });

  test('an enum, an integer and an empty string are refused with their reason', () => {
    const schema = tool('bigfs_newObject').inputSchema;

    assert.deepStrictEqual(
      validateJsonInput(schema, { source: 'A', name: '', mode: 'clone', text: 'x' }),
      ['"name" must not be empty', '"mode" must be one of "inherit", "copy", not "clone"'],
    );
    assert.deepStrictEqual(validateJsonInput(tool('bigfs_readGameFile').inputSchema, { path: 'a', startLine: 1.5 }), [
      '"startLine" must be a whole number, not 1.5',
    ]);
  });

  test('a result over the cap is cut at a line end and says how much is left and how to narrow', () => {
    const text = Array.from({ length: 5000 }, (_, at) => `line ${at} ${'x'.repeat(20)}`).join('\n');
    const cut = formatToolResult(text, { narrowHint: 'Narrow it.' });
    const budgeted = formatToolResult(text, { narrowHint: 'Narrow it.', tokenBudget: 1000 });

    assert.ok(cut.length <= MAX_RESULT_LENGTH, `${cut.length}`);
    assert.match(cut.split('\n').at(-1)!, /^… cut here: \d+ more lines not shown\. Narrow it\.$/);
    assert.ok(budgeted.length <= 3000, `${budgeted.length}`);
    assert.strictEqual(formatToolResult('short', { narrowHint: '' }), 'short');
  });

  test('a tool that throws answers with the error as text', async () => {
    const context = { ...createFixtureContext(), getSchema: () => Promise.reject(new Error('schema unreadable')) };
    const answer = await runAgentTool(tool('bigfs_describeSchema'), {}, context as AgentToolContext, makeToken());

    assert.deepStrictEqual(answer, { text: 'bigfs_describeSchema failed: schema unreadable', isError: true });
  });

  test('the index still building is answered after the wait, and a cancellation ends the wait', async () => {
    const building = { isIndexReady: () => false, whenIndexReady: () => new Promise<void>(() => undefined) };
    const token = makeToken();

    await assert.rejects(waitForIndex(building, token, 10), { message: INDEX_BUILDING });

    const waiting = waitForIndex(building, token, 60_000);

    token.cancel();
    await assert.rejects(waiting, { message: CANCELLED });
    await waitForIndex({ isIndexReady: () => false, whenIndexReady: async () => undefined }, makeToken(), 10);
  });

  test('a cancelled call answers that it was cancelled, as an error', async () => {
    assert.deepStrictEqual(await runAgentTool(tool('bigfs_findDefinition'), { name: 'Pikeman' }, createFixtureContext(), makeToken(true)), {
      text: CANCELLED,
      isError: true,
    });
  });

  test('a refusal is an error answer whose text says how to call again', async () => {
    const answer = await runAgentTool(tool('bigfs_findDefinition'), { name: 'Pikeman', folder: 'Nope' }, createFixtureContext(), makeToken());

    assert.strictEqual(answer.isError, true);
    assert.match(answer.text, /^No folder is called "Nope"\. The folders are: MyMod, ROTWK, BFME II\.$/);
  });

  test('an array input is checked item by item, with its count', () => {
    const schema = tool('bigfs_copyToMod').inputSchema;

    assert.deepStrictEqual(validateJsonInput(schema, { paths: [] }), ['"paths" must hold at least 1 item']);
    assert.deepStrictEqual(validateJsonInput(schema, { paths: ['a', 3] }), ['"paths[1]" must be a string, not 3']);
    assert.deepStrictEqual(validateJsonInput(schema, { paths: 'a' }), ['"paths" must be an array']);
  });
});

suite('Agent tools: definitions', () => {
  test('the winner is the mod\'s copy, then ROTWK\'s and BFME II\'s, each marked with the file that replaces it', async () => {
    const text = await call('bigfs_findDefinition', { name: 'pikeman' });
    const lines = text.split('\n');

    assert.strictEqual(lines[0], 'Folder MyMod, load order MyMod > ROTWK > BFME II (first wins)');
    assert.strictEqual(lines[1], 'Object Pikeman: 3 copies, the first wins');
    assert.match(lines[2], /^winner {4}Object Pikeman {2}data\/ini\/object\/pikeman\.ini:1 {2}\[MyMod \(loose\)\]/);
    assert.doesNotMatch(lines[2], /replaced by/);
    assert.match(lines[3], /^replaced {2}.*\[ROTWK › INI\.big\].*\(file replaced by data\/ini\/object\/pikeman\.ini \[MyMod \(loose\)\]\)$/);
    assert.match(lines[4], /^replaced {2}.*\[BFME II › INI\.big\].*\(file replaced by data\/ini\/object\/pikeman\.ini \[MyMod \(loose\)\]\)$/);
  });

  test('a name only a replaced file defines is not in the load order, and its copy is named', async () => {
    const text = await call('bigfs_findDefinition', { name: 'Barracks' });

    assert.match(text, /No definition named "Barracks" in this load order\.\nOnly copies the game ignores define it \(1\):\n {2}Object Barracks .*\[ROTWK › INI\.big\].*\(file replaced by data\/ini\/object\/pikeman\.ini \[MyMod \(loose\)\]\)/);
    assert.match(await call('bigfs_readDefinition', { name: 'Barracks' }), /No definition named "Barracks"/);
    assert.match(await call('bigfs_findDefinition', { name: 'Barracks', folder: 'ROTWK' }), /^winner {4}Object Barracks/m);
  });

  test('a BFME II folder answers with BFME II\'s copy only, never ROTWK\'s', async () => {
    const text = await call('bigfs_findDefinition', { name: 'Pikeman', folder: 'BFME II' });

    assert.match(text, /1 copy/);
    assert.doesNotMatch(text, /ROTWK ›|MyMod/);
    assert.match(await call('bigfs_findDefinition', { name: 'Warg', folder: 'bfme2' }), /No definition named "Warg"/);
    assert.match(await call('bigfs_readGameFile', { path: 'data/ini/object/pikeman.ini', folder: 'BFME II' }), /MaxHealth = 100/);
    assert.match(await call('bigfs_lookupString', { query: 'OBJECT:Pikeman', folder: 'BFME II' }), /"Pikeman of the old game"/);
  });

  test('an unknown folder or name says what there is', async () => {
    assert.match(await call('bigfs_findDefinition', { name: 'Pikeman', folder: 'Nope' }), /The folders are: MyMod, ROTWK, BFME II/);
    assert.match(await call('bigfs_findDefinition', { name: 'Pikemen', kind: 'Object' }), /Near names: Pikeman/);
  });

  test('a list stops at its limit and says how many more there are', async () => {
    const text = await call('bigfs_listDefinitions', { kind: 'Object', limit: 2 });

    assert.deepStrictEqual(text.split('\n').slice(1), [
      'Object: 3 names, the first 2 below',
      'ElitePikeman',
      'Pikeman',
      '… 1 more not shown (3 in all). Give a filter, or a higher limit (at most 200).',
    ]);
    assert.match(await call('bigfs_listDefinitions', { kind: 'Object', folder: 'BFME II' }), /^Object: 1 names\nPikeman$/m);
  });

  test('a definition is read from the winning copy with line numbers and its shadowed copies', async () => {
    const text = await call('bigfs_readDefinition', { name: 'Pikeman' });

    assert.match(text, /--- file content \(data\), lines 1-10 ---/);
    assert.match(text, / 8 \| {5}MaxHealth = 150/);
    assert.match(text, /Shadowed copies the game ignores \(2\):\n {2}Object Pikeman .*\[ROTWK › INI\.big\].*\(file replaced by data\/ini\/object\/pikeman\.ini \[MyMod \(loose\)\]\)\n {2}Object Pikeman .*\[BFME II › INI\.big\]/);
  });

  test('effective composes a ChildObject with the parent the folder loads', async () => {
    const text = await call('bigfs_readDefinition', { name: 'ElitePikeman', effective: true });

    assert.match(text, /composed from Pikeman > ElitePikeman/);
    assert.match(text, /MaxHealth = 150/);
    assert.match(text, /Weapon = PRIMARY MissingSpear/);
  });

  test('the uses of a name come with the field and the line as written', async () => {
    const text = await call('bigfs_findReferences', { name: 'Pikeman' });

    assert.match(text, /2 uses of "Pikeman" as Object, 1 in a file the game ignores \(marked\)/);
    assert.match(text, /data\/ini\/object\/elite\.ini:1 {2}\[MyMod \(loose\)\] {2}ChildObject {2}\| ChildObject ElitePikeman Pikeman/);
    assert.match(
      text,
      /data\/ini\/object\/pikeman\.ini:14 {2}\[ROTWK › INI\.big\] {2}\(file replaced by data\/ini\/object\/pikeman\.ini \[MyMod \(loose\)\]\) {2}Object {2}\| Object = Pikeman/,
    );
    assert.match(await call('bigfs_findReferences', { name: 'Command_TrainPikeman' }), /1 = Command_TrainPikeman/);
  });
});

suite('Agent tools: grammar, checks, files and text', () => {
  test('a module is described with its fields, engine types and values from the real schema', async () => {
    const text = await call('bigfs_describeSchema', { module: 'AutoHealBehavior' });

    assert.match(text, /^Inside Object > Behavior = AutoHealBehavior/m);
    assert.match(text, /^ {2}HealingDelay: Real$/m);
    assert.match(text, /^ {2}KindOf: BitFlags \[\d+ values: .*, … \d+ more \(ask with field="KindOf"\)\]$/m);
    assert.match(text, /names and types only, not meanings/);
  });

  test('the grammar answers file scope, a slot, a field and a wrong path', async () => {
    assert.match(await call('bigfs_describeSchema', {}), /keywords may open a definition at file scope[^\n]*\n.*\bObject\b.*\bWeapon\b/);
    assert.match(await call('bigfs_describeSchema', { slot: 'Body' }), /Body takes \d+ module types.*ActiveBody/);
    assert.match(await call('bigfs_describeSchema', { block: 'Object', field: 'KindOf' }), /KindOf is legal inside Object\.\nKindOf: BitFlags/);
    assert.match(await call('bigfs_describeSchema', { block: 'Object > Bogus' }), /Bogus does not open a block inside Object/);
  });

  test('a check reports grammar problems and unresolved names in the file\'s load order', async () => {
    const text = await call('bigfs_checkIni', { path: 'data/ini/object/elite.ini' });

    assert.match(text, /elite\.ini:3:3 {2}warning {2}'Bogus' is not a block or field/);
    assert.match(text, /elite\.ini:6:22 {2}info {2}No Weapon named 'MissingSpear'/);
    assert.match(await call('bigfs_checkIni', { path: '/games/mymod/data/ini/object/pikeman.ini' }), /No problems found\./);
  });

  test('a game file is read from the winner, named with every copy; a binary one is refused', async () => {
    const text = await call('bigfs_readGameFile', { path: 'DATA\\INI\\Object\\Pikeman.ini', startLine: 7, lineCount: 2 });

    assert.match(text, /The copy the game loads: data\/ini\/object\/pikeman\.ini {2}\[MyMod \(loose\)\]/);
    assert.match(text, /Other copies, ignored by the game \(2\):/);
    assert.match(text, /lines 7-8 of 11 ---\n7 \| {3}Body = ActiveBody ModuleTag_Body\n8 \| {5}MaxHealth = 150\n--- end ---\n3 more lines: call again with startLine=9\./);
    assert.match(await call('bigfs_readGameFile', { path: 'art/textures/pikeman.dds' }), /This is a DDS texture, a binary file/);
  });

  test('game files list with their winner, and archive entries by archive', async () => {
    const text = await call('bigfs_listGameFiles', { path: 'data/ini', limit: 1 });

    assert.match(text, /4 files match data\/ini/);
    assert.match(text, /data\/ini\/object\/pikeman\.ini {2}\[MyMod \(loose\)\] {2}\(shadows 2\)/);
    assert.match(text, /… 3 more not shown \(4 in all\)/);
    assert.match(await call('bigfs_listGameFiles', { path: '*.dds', archive: 'textures' }), /ROTWK › Textures\.big: 1 entry matching \*\.dds\n {2}art\/textures\/pikeman\.dds/);
  });

  test('a label answers its record, and words search labels and text', async () => {
    assert.match(await call('bigfs_lookupString', { query: 'object:elitepikeman' }), /OBJECT:ElitePikeman = "Elite Pikeman"\n {2}written in data\/lotr\.str:1 {2}\[MyMod \(loose\)\]/);
    assert.match(
      await call('bigfs_lookupString', { query: 'train' }),
      /No label is "train", and no record the game loads contains it\.\nOnly in replaced copies the game ignores \(1\):\n {2}CONTROLBAR:TrainPikeman = "Train Pikemen" {2}data\/lotr\.str:5 \[ROTWK › INI\.big\] {2}\(file replaced by data\/lotr\.str \[MyMod \(loose\)\]\)/,
    );
    assert.match(await call('bigfs_lookupString', { query: 'train', folder: 'ROTWK' }), /1 records contain it[^\n]*\nCONTROLBAR:TrainPikeman = "Train Pikemen"/);
  });

  test('the workspace lists each folder with its load order', async () => {
    const text = await call('bigfs_describeWorkspace', {});

    assert.match(text, /- MyMod: mod for rotwk \(the default folder of every tool\)\n {2}path: \/games\/mymod\n {2}load order: MyMod > ROTWK > BFME II/);
    assert.match(text, /load order: BFME II$/m);
    assert.match(text, /INI index: ready/);
    assert.match(await call('bigfs_describeWorkspace', {}, { isIndexReady: () => false }), /INI index: still building/);
  });

  test('the guides list, and a topic reads its guide', async () => {
    assert.match(await call('bigfs_getGuide', {}), /- new-unit-or-hero: /);
    assert.match(await call('bigfs_getGuide', { topic: 'data-structure' }), /^# How BFME game data is put together/);
  });
});

suite('Agent tools that write', () => {
  teardown(resetContents);

  const plan = (name: string, input: Record<string, unknown>, options: ContextOptions = {}) =>
    tool(name).planChanges!(input, createFixtureContext(options), makeToken() as CancellationToken);
  const answer = (name: string, input: unknown, options: ContextOptions = {}) =>
    runAgentTool(tool(name), input, createFixtureContext(options), makeToken());

  test('a copy to the mod plans the file it creates, writes nothing on a dry run, copies the winner and never replaces', async () => {
    const planned = await plan('bigfs_copyToMod', { paths: ['data/ini/weapon.ini'] });

    assert.deepStrictEqual(planned.files, [{ path: '/games/mymod/data/ini/weapon.ini', change: 'create' }]);
    assert.match(await call('bigfs_copyToMod', { paths: ['data/ini/weapon.ini'], dryRun: true }), /^Dry run of .*nothing was written\.[\s\S]*create \/games\/mymod\/data\/ini\/weapon\.ini/);
    assert.ok(!written.has('file:/games/mymod/data/ini/weapon.ini'));
    assert.match(await call('bigfs_copyToMod', { paths: ['data/ini/weapon.ini'] }), /Copied 1 file into MyMod[\s\S]*\/games\/mymod\/data\/ini\/weapon\.ini/);
    assert.match(Buffer.from(written.get('file:/games/mymod/data/ini/weapon.ini')!).toString(), /Weapon PikeSpear/);

    const again = await answer('bigfs_copyToMod', { paths: ['data/ini/weapon.ini'] });

    assert.strictEqual(again.isError, true);
    assert.match(again.text, /^Nothing copied: MyMod holds data\/ini\/weapon\.ini already, and the tools never replace a file/);
  });

  test('a copy refuses a place that is no write target, a missing path and a file the mod holds already', async () => {
    const intoInstall = await answer('bigfs_copyToMod', { paths: ['data/ini/weapon.ini'], target: 'ROTWK' });

    assert.strictEqual(intoInstall.isError, true);
    assert.match(intoInstall.text, /No place to write is called "ROTWK"\. The places are: MyMod\. Game installs and the archives a game ships are never written/);
    assert.match((await plan('bigfs_copyToMod', { paths: ['data/ini/nothing.ini'] })).refusal!, /No file or folder data\/ini\/nothing\.ini/);
    assert.match((await plan('bigfs_copyToMod', { paths: ['data/ini/object/pikeman.ini'] })).refusal!, /Every file is in MyMod already/);
  });

  test('the write targets list the mod folder, and keep marks the default', async () => {
    assert.match(await call('bigfs_writeTargets', {}), /- MyMod: mod folder of MyMod\n {2}path: \/games\/mymod[\s\S]*None is kept/);
    assert.match(await call('bigfs_writeTargets', { keep: 'mymod' }), /- MyMod: mod folder of MyMod \(kept: the default target\)/);
    assert.strictEqual((await answer('bigfs_writeTargets', { keep: 'BFME II' })).isError, true);
  });

  test('a new object is planned through the wizard\'s dry run, then written, and refuses a name in use', async () => {
    const calls: NewObjectCall[] = [];
    const runNewObject = async (given: NewObjectCall) => {
      calls.push(given);
      return {
        left: ['add Command_TrainGuard to BarracksCommandSet'],
        files: [{ uri: makeUri('file', '/games/mymod/data/ini/object/guard.ini'), change: 'create' as const }],
      };
    };
    const input = { source: 'Pikeman', name: 'Guard', mode: 'inherit', text: 'Guard', commandSet: 'BarracksCommandSet' };
    const planned = await plan('bigfs_newObject', input, { runNewObject });

    assert.deepStrictEqual(planned.files, [{ path: '/games/mymod/data/ini/object/guard.ini', change: 'create' }]);
    assert.deepStrictEqual(planned.notes, ['Left to do by hand: add Command_TrainGuard to BarracksCommandSet']);
    assert.strictEqual(calls[0].dryRun, true);
    assert.strictEqual(calls[0].folder, '/games/mymod');
    assert.match(await call('bigfs_newObject', { ...input, dryRun: true }, { runNewObject }), /^Dry run of "Create Guard from Pikeman"/);
    assert.strictEqual(calls.at(-1)!.dryRun, true);

    const result = await call('bigfs_newObject', input, { runNewObject });

    assert.match(result, /Created Guard from Pikeman/);
    assert.match(result, /create \/games\/mymod\/data\/ini\/object\/guard\.ini/);
    assert.strictEqual(calls.at(-1)!.dryRun, false);
    assert.match((await plan('bigfs_newObject', { ...input, name: 'ElitePikeman' }, { runNewObject })).refusal!, /exists already/);
    assert.match((await plan('bigfs_newObject', { ...input, name: 'Two words' }, { runNewObject })).refusal!, /not one word/);
  });
});
