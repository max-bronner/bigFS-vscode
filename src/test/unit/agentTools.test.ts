import * as assert from 'assert';
import type { CancellationToken } from 'vscode';
import { validateJsonInput } from '../../core/validateJsonInput';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import type { AgentToolContext, NewObjectCall } from '../../services/agentTools/agentTool';
import { formatToolResult, MAX_RESULT_LENGTH } from '../../services/agentTools/formatToolResult';
import { runAgentTool } from '../../services/agentTools/runAgentTool';
import { CANCELLED, INDEX_BUILDING, INDEX_WAIT_MS, formatIndexWait, waitForIndex } from '../../services/agentTools/waitForIndex';
import { FILES, createFixtureContext, fileStateWrites, makeToken, makeUri, mod, resetContents, written } from './agentToolFixtures';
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

  test('the guides list the kit skills, a topic reads its skill without frontmatter, and an old topic its successor', async () => {
    const list = await call('bigfs_getGuide', {});
    const skill = await call('bigfs_getGuide', { topic: 'bigfs-modding' });

    assert.match(list, /^- new-unit: Add a new unit, hero or building [^\n]*\.$/m);
    assert.strictEqual(list.split('\n').length, 12);
    assert.match(skill, /^# Modding BFME with bigFS/);
    assert.strictEqual(await call('bigfs_getGuide', { topic: 'data-structure' }), skill);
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

    assert.deepStrictEqual(planned.files.map(({ path, change }) => ({ path, change })), [{ path: '/games/mymod/data/ini/object/guard.ini', change: 'create' }]);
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

suite('Agent tools: checked, revertable INI writes', () => {
  teardown(resetContents);

  const MOD_PIKEMAN = 'file:/games/mymod/data/ini/object/pikeman.ini';
  const MOD_WARG = 'file:/games/mymod/data/ini/object/warg.ini';
  const text = (key: string) => Buffer.from(written.get(key) ?? []).toString('latin1');
  const answer = (name: string, input: unknown, options: ContextOptions = {}) =>
    runAgentTool(tool(name), input, createFixtureContext(options), makeToken());
  const changeIdOf = (result: string) => Number(/^Change (\d+): bigfs_revertChange id=\d+ takes it back\.$/m.exec(result)?.[1]);

  test('a write answers with its change id and the check of the files it wrote, new problems only', async () => {
    const result = await call('bigfs_editIni', {
      edits: [
        { action: 'setFields', name: 'Pikeman', path: 'Body', fields: { MaxHealth: '300', Bogus: '1' } },
        { action: 'setFields', name: 'Pikeman', path: 'WeaponSet', fields: { Weapon: 'PRIMARY NoSuchSpear' } },
      ],
    });

    assert.match(result, /^Edited MyMod: 2 edits in 1 file \(Ctrl\+Z in the editor undoes it\):\n {2}change \/games\/mymod\/data\/ini\/object\/pikeman\.ini$/m);
    assert.strictEqual(changeIdOf(result), 1);
    assert.match(result, /^Check of the files written \(1 INI file checked\): 2 new problems, 1 to fix now:$/m);
    assert.match(result, /^ {2}data\/ini\/object\/pikeman\.ini:5:22 {2}unresolved {2}No Weapon named 'NoSuchSpear'/m);
    assert.match(result, /^ {2}data\/ini\/object\/pikeman\.ini:9:5 {2}warning {2}'Bogus' is not a block or field/m);
    assert.match(result, /^ {2}1 problem the files held before is not listed\.$/m);
    assert.doesNotMatch(result, /missing string/);
  });

  test('a copy is checked against the file it copies, so the game\'s own problems are not the agent\'s', async () => {
    const result = await call('bigfs_copyToMod', { paths: ['data/ini/object/warg.ini'] });

    assert.match(result, /^Change 1: /m);
    assert.match(result, /^Check of the files written \(1 INI file checked\): no new problems\.\n {2}1 problem the files held before is not listed\.$/m);
    assert.doesNotMatch(result, /run bigfs_checkIni/);
  });

  test('a dry run carries the change\'s text: the plan holds each file before and after, the answer its diff', async () => {
    const input = { edits: [{ action: 'setFields', name: 'Pikeman', path: 'Body', fields: { MaxHealth: '300' } }] };
    const planned = await tool('bigfs_editIni').planChanges!(input, createFixtureContext(), makeToken());
    const dryRun = await call('bigfs_editIni', { ...input, dryRun: true });

    assert.strictEqual(planned.files.length, 1);
    assert.strictEqual(planned.files[0].change, 'change');
    assert.match(planned.files[0].before!, /^ {4}MaxHealth = 150$/m);
    assert.match(planned.files[0].after!, /^ {4}MaxHealth = 300$/m);
    assert.match(dryRun, /^ {2}change \/games\/mymod\/data\/ini\/object\/pikeman\.ini\n {4}@@ -6,5 \+6,5 @@\n {7}End\n {7}Body = ActiveBody ModuleTag_Body\n {4}- {4}MaxHealth = 150\n {4}\+ {4}MaxHealth = 300\n {7}End\n {5}End\n/m);
    assert.strictEqual(text(MOD_PIKEMAN), FILES.find((file) => file.source === mod && file.entryPath.endsWith('pikeman.ini'))!.text);
  });

  test('a definition the game loads from its archive is copied into the mod first and edited there; the archive is never written', async () => {
    const archived = 'bigfs:/rotwk/INI.big/data/ini/object/warg.ini';
    const before = text(archived);
    const result = await call('bigfs_editIni', { edits: [{ action: 'setFields', name: 'Warg', fields: { BuildCost: '50' } }] });

    assert.match(result, /create \/games\/mymod\/data\/ini\/object\/warg\.ini/);
    assert.match(result, /copied from ROTWK › INI\.big into MyMod first, where it replaces the game's copy/);
    assert.strictEqual(text(archived), before);
    assert.strictEqual(text(MOD_WARG), 'Object Warg\n  DisplayName = OBJECT:Warg\n  BuildCost = 50\n  Body = ActiveBody ModuleTag_Body\n    MaxHealth = 80\n  End\nEnd\n');
    assert.deepStrictEqual(fileStateWrites.map(({ label, writes }) => [label, writes.map(({ uri }) => uri.toString())]), [['Edit INI in MyMod: Warg', [MOD_WARG]]]);

    const intoInstall = await answer('bigfs_editIni', { edits: [{ action: 'setFields', name: 'Warg', fields: { BuildCost: '50' } }], target: 'ROTWK' });

    assert.strictEqual(intoInstall.isError, true);
    assert.match(intoInstall.text, /No place to write is called "ROTWK"/);
  });

  test('fields are set, a block added and a field removed in one call, in the mod\'s own file', async () => {
    await call('bigfs_editIni', {
      edits: [
        { action: 'setFields', name: 'Pikeman', kind: 'Object', path: 'Body', fields: { MaxHealth: '300' } },
        { action: 'addBlock', name: 'Pikeman', text: 'Behavior = AutoHealBehavior ModuleTag_Heal\n  HealingAmount = 2\nEnd' },
        { action: 'removeFields', name: 'Pikeman', remove: ['DisplayName'] },
        { action: 'addDefinition', file: 'data/ini/object/pikeman.ini', text: 'Weapon GuardSpear\n  AttackRange = 25\nEnd' },
      ],
    });

    assert.strictEqual(
      text(MOD_PIKEMAN),
      [
        'Object Pikeman',
        '  WeaponSet',
        '    Conditions = None',
        '    Weapon = PRIMARY PikeSpear',
        '  End',
        '  Body = ActiveBody ModuleTag_Body',
        '    MaxHealth = 300',
        '  End',
        '  Behavior = AutoHealBehavior ModuleTag_Heal',
        '    HealingAmount = 2',
        '  End',
        'End',
        '',
        'Weapon GuardSpear',
        '  AttackRange = 25',
        'End',
        '',
      ].join('\n'),
    );
  });

  test('an edit that does not apply refuses the whole call and says why, writing nothing', async () => {
    const refused = await answer('bigfs_editIni', {
      edits: [
        { action: 'setFields', name: 'Pikeman', fields: { BuildCost: '10' } },
        { action: 'setFields', name: 'Pikeman', path: 'Draw', fields: { X: '1' } },
      ],
    });

    assert.strictEqual(refused.isError, true);
    assert.match(refused.text, /^Nothing written: Edit 2 \(setFields Pikeman > Draw: X = 1\): No block "Draw" inside Object Pikeman\. Its blocks: WeaponSet; Body ActiveBody ModuleTag_Body\.$/);
    assert.match((await answer('bigfs_editIni', { edits: [{ action: 'setFields', name: 'Nobody', fields: { X: '1' } }] })).text, /No definition named "Nobody"/);
    assert.match(
      (await answer('bigfs_editIni', { edits: [{ action: 'addDefinition', file: 'data/ini/new.ini', text: 'Weapon W\nEnd' }] })).text,
      /the game reads new INI files only below data\/ini\/object\//,
    );
    assert.strictEqual(fileStateWrites.length, 0);
  });

  test('a revert deletes what a copy created and restores what an edit changed, and is a change of its own', async () => {
    const copied = await call('bigfs_copyToMod', { paths: ['data/ini/weapon.ini'] });
    const edited = await call('bigfs_editIni', { edits: [{ action: 'setFields', name: 'Pikeman', path: 'Body', fields: { MaxHealth: '300' } }] });
    const original = FILES.find((file) => file.source === mod && file.entryPath.endsWith('pikeman.ini'))!.text;

    assert.ok(written.has('file:/games/mymod/data/ini/weapon.ini'));
    assert.match(await call('bigfs_revertChange', { id: changeIdOf(copied), dryRun: true }), /delete \/games\/mymod\/data\/ini\/weapon\.ini/);

    const reverted = await call('bigfs_revertChange', { id: changeIdOf(copied) });

    assert.match(reverted, /^Reverted change 1, "Copy data\/ini\/weapon\.ini into MyMod":\n {2}delete \/games\/mymod\/data\/ini\/weapon\.ini/);
    assert.strictEqual(changeIdOf(reverted), 3);
    assert.ok(!written.has('file:/games/mymod/data/ini/weapon.ini'));
    assert.match((await answer('bigfs_revertChange', { id: 1 })).text, /was reverted already, by change 3/);

    await call('bigfs_revertChange', { id: changeIdOf(edited) });
    assert.strictEqual(text(MOD_PIKEMAN), original);

    await call('bigfs_revertChange', { id: 4 });
    assert.match(text(MOD_PIKEMAN), /MaxHealth = 300/);
  });

  test('a revert refuses a file changed since unless forced, and an unknown id lists the changes kept', async () => {
    const edited = await call('bigfs_editIni', { edits: [{ action: 'setFields', name: 'Pikeman', path: 'Body', fields: { MaxHealth: '300' } }] });

    written.set(MOD_PIKEMAN, Buffer.from(text(MOD_PIKEMAN).replace('300', '310'), 'latin1'));

    const refused = await answer('bigfs_revertChange', { id: changeIdOf(edited) });

    assert.strictEqual(refused.isError, true);
    assert.match(refused.text, /pikeman\.ini was changed since change 1; reverting would lose that\. force=true reverts anyway/);
    assert.match(await call('bigfs_revertChange', { id: changeIdOf(edited), force: true }), /Reverted change 1/);
    assert.match(text(MOD_PIKEMAN), /MaxHealth = 150/);
    assert.match((await answer('bigfs_revertChange', { id: 99 })).text, /^Nothing reverted: No change 99\. Changes kept this session, the newest first: 2 "Revert change 1"; 1 "Edit INI in MyMod: Pikeman" \(reverted by 2\)\.$/);
  });

  test('a new unit is created and changed in one call: a module it inherits is copied into the ChildObject first', async () => {
    const guard = 'file:/games/mymod/data/ini/object/guard.ini';
    const runNewObject = async (given: NewObjectCall) => {
      if (!given.dryRun) {
        written.set(guard, Buffer.from(`ChildObject ${given.name} ${given.source}\n  DisplayName = OBJECT:${given.name}\nEnd\n`, 'latin1'));
      }
      return { left: [], files: [{ uri: makeUri('file', '/games/mymod/data/ini/object/guard.ini'), change: 'create' as const }] };
    };
    const input = {
      source: 'Pikeman',
      name: 'Guard',
      mode: 'inherit',
      text: 'Guard',
      changes: [
        { action: 'setFields', fields: { BuildCost: '450' } },
        { action: 'setFields', path: 'Body', fields: { MaxHealth: '300' } },
      ],
    };

    assert.match(await call('bigfs_newObject', { ...input, dryRun: true }, { runNewObject }), /Then changes Guard: setFields: BuildCost = 450; setFields Body: MaxHealth = 300\./);

    const result = await call('bigfs_newObject', input, { runNewObject });

    assert.match(result, /Changes applied: setFields: BuildCost = 450; setFields Body: MaxHealth = 300\./);
    assert.match(result, /^Change 1: /m);
    assert.strictEqual(
      text(guard),
      ['ChildObject Guard Pikeman', '  DisplayName = OBJECT:Guard', '  BuildCost = 450', '  Body = ActiveBody ModuleTag_Body  ; Pikeman', '    MaxHealth = 300', '  End', 'End', ''].join('\n'),
    );
    assert.match(result, /guard\.ini:2:17 {2}missing string {2}No string OBJECT:Guard/);
  });

  test('a change that names no block of the source is refused before anything is written', async () => {
    const calls: NewObjectCall[] = [];
    const runNewObject = async (given: NewObjectCall) => {
      calls.push(given);
      return { left: [], files: [] };
    };
    const refused = await answer('bigfs_newObject', { source: 'Pikeman', name: 'Guard', mode: 'copy', text: 'Guard', changes: [{ action: 'removeBlock', path: 'Draw' }] }, { runNewObject });

    assert.strictEqual(refused.isError, true);
    assert.match(refused.text, /Change 1 \(removeBlock Draw\): No block "Draw" inside Object Pikeman.*\(tried on Pikeman as the game composes it\)/);
    assert.strictEqual(calls.length, 0);
  });
});

suite('Agent tools: whole-mod check and batch reads', () => {
  test('a mod check gives a verdict, then a broken reference before a missing string, paged', async () => {
    const result = await call('bigfs_checkMod', {});

    assert.match(result, /^Mod files: 3 files the game loads from MyMod \(2 INI files, 0 maps\)\.$/m);
    assert.match(result, /^Verdict: blocked\. 1 finding would stop the mod loading or break what it adds: fix those first\.$/m);
    assert.match(result, /^ {2}data\/ini\/object\/elite\.ini:6:22 {2}unresolved {2}No Weapon named 'MissingSpear'/m);
    assert.match(result, /^ {2}data\/ini\/object\/pikeman\.ini:2:17 {2}missing string {2}No string OBJECT:Pikeman/m);
    assert.ok(result.indexOf('unresolved') < result.indexOf('missing string'));

    const paged = await call('bigfs_checkMod', { limit: 1, offset: 1 });

    assert.match(paged, /^Findings 2-2 of 3, what stops loading first:\n {2}data\/ini\/object\/elite\.ini:3:3 {2}warning/m);
    assert.match(paged, /^… 1 more not shown \(3 in all\)\. Call again with offset=2\.$/m);
  });

  test('names reads several definitions in one call and fields keeps only what is asked, with the blocks it sits in', async () => {
    const result = await call('bigfs_readDefinition', { names: ['Pikeman', 'Command_TrainPikeman'], fields: ['MaxHealth', 'TextLabel'], folder: 'ROTWK' });

    assert.strictEqual(result.match(/^Folder ROTWK/gm)?.length, 1);
    assert.match(result, /--- file content \(data\), lines 1-10 ---\n 1 \| Object Pikeman\n 7 \| {3}Body = ActiveBody ModuleTag_Body\n 8 \| {5}MaxHealth = 120\n--- end ---/);
    assert.match(result, /--- file content \(data\), lines 12-16 ---\n12 \| CommandButton Command_TrainPikeman\n15 \| {3}TextLabel = CONTROLBAR:TrainPikeman\n--- end ---/);
    assert.doesNotMatch(result, /DisplayName|Weapon/);
    assert.match(await call('bigfs_readDefinition', { name: 'Pikeman', fields: ['ArmorSet'] }), /None of ArmorSet is written in it/);

    const found = await call('bigfs_findDefinition', { names: ['Pikeman', 'Warg'] });

    assert.match(found, /Object Pikeman: 3 copies[\s\S]*\n\nObject Warg: 1 copy/);
    assert.match((await runAgentTool(tool('bigfs_findDefinition'), {}, createFixtureContext(), makeToken())).text, /Give name, or names/);
  });

  test('a check takes several paths in one call', async () => {
    const result = await call('bigfs_checkIni', { paths: ['data/ini/object/elite.ini', 'data/ini/object/pikeman.ini'] });

    assert.match(result, /elite\.ini:3:3 {2}warning[\s\S]*\n\ndata\/ini\/object\/pikeman\.ini {2}\[MyMod \(loose\)\][^\n]*\nNo problems found\./);
  });

  test('waiting for the index is reported as progress', async () => {
    const reported: string[] = [];
    let ready: () => void = () => undefined;
    const waiting = runAgentTool(
      tool('bigfs_findDefinition'),
      { name: 'Pikeman' },
      createFixtureContext({ isIndexReady: () => false, whenIndexReady: () => new Promise<void>((resolve) => (ready = resolve)), reportProgress: (line) => reported.push(line) }),
      makeToken(),
    );

    await new Promise((resolve) => setImmediate(resolve));
    assert.deepStrictEqual(reported, [formatIndexWait(INDEX_WAIT_MS)]);
    ready();
    assert.match((await waiting).text, /Object Pikeman: 3 copies/);
  });
});
