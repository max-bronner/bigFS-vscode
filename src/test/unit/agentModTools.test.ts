import * as assert from 'assert';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import type { AgentToolContext } from '../../services/agentTools/agentTool';
import type { PackageCall } from '../../services/agentTools/createAssetToolServices';
import { runAgentTool } from '../../services/agentTools/runAgentTool';
import { FILES, createFixtureContext, makeToken, mod, resetContents, written } from './agentToolFixtures';
import type { ContextOptions } from './agentToolFixtures';

const tool = (name: string) => AGENT_TOOL_CATALOGUE.find((each) => each.name === name)!;
const answer = (name: string, input: unknown, context: AgentToolContext = createFixtureContext()) => runAgentTool(tool(name), input, context, makeToken());
const text = (key: string) => Buffer.from(written.get(key) ?? []).toString('latin1');
const changeIdOf = (result: string) => Number(/^Change (\d+): bigfs_revertChange id=\d+ takes it back\.$/m.exec(result)?.[1]);

const MOD_TABLE = 'file:/games/mymod/data/lotr.str';
const ROTWK_TABLE = FILES.find((file) => file.entryPath === 'data/lotr.str' && file.source.id === 'rotwk')!.text!;

const createContextWithoutModTable = (options: ContextOptions = {}): AgentToolContext => {
  const context = createFixtureContext(options);

  written.delete(MOD_TABLE);
  return {
    ...context,
    getGameRoot: async (from) => {
      const root = await context.getGameRoot(from);
      const table = root.children?.get('data')?.children?.get('lotr.str');

      if (table?.winner?.ref.kind === 'loose') {
        [table.winner, ...table.shadowed!] = table.shadowed!;
      }
      return root;
    },
  };
};

suite('Agent tools: setStrings', () => {
  teardown(resetContents);

  test('changes a label in the mod\'s own table and adds a new one, read back, and is reverted by its change id (key test)', async () => {
    const result = await answer('bigfs_setStrings', { strings: { 'OBJECT:ElitePikeman': 'Elite Pikemen', 'OBJECT:Captain': 'Captain\nof the guard' } });

    assert.strictEqual(result.isError, false, result.text);
    assert.match(result.text, /^Set 2 labels in MyMod \(Ctrl\+Z in the editor undoes it\):\n {2}change \/games\/mymod\/data\/lotr\.str$/m);
    assert.match(result.text, /\(every language\): 1 added, 1 changed\./);
    assert.match(result.text, /every label gives the text written/);
    assert.strictEqual(text(MOD_TABLE), 'OBJECT:ElitePikeman\n"Elite Pikemen"\nEND\n\nOBJECT:Captain\n"Captain\\nof the guard"\nEND\n');

    const reverted = await answer('bigfs_revertChange', { id: changeIdOf(result.text) });

    assert.strictEqual(reverted.isError, false, reverted.text);
    assert.strictEqual(text(MOD_TABLE), 'OBJECT:ElitePikeman\n"Elite Pikeman"\nEND\n');
  });

  test('a dry run shows the diff and writes nothing', async () => {
    const result = await answer('bigfs_setStrings', { strings: { 'OBJECT:ElitePikeman': 'Elite Pikemen' }, dryRun: true });

    assert.match(result.text, /change \/games\/mymod\/data\/lotr\.str/);
    assert.match(result.text, / {4}-"Elite Pikeman"\n {4}\+"Elite Pikemen"/);
    assert.strictEqual(text(MOD_TABLE), 'OBJECT:ElitePikeman\n"Elite Pikeman"\nEND\n');
  });

  test('copies the whole table the game loads into the mod first when the mod holds none, then edits it (key test)', async () => {
    const context = createContextWithoutModTable();
    const plan = await tool('bigfs_setStrings').planChanges!({ strings: { 'OBJECT:Pikeman': 'Spearman' } }, context, makeToken());

    assert.strictEqual(plan.refusal, undefined);
    assert.deepStrictEqual(
      plan.files.map(({ path, change, before }) => [path, change, before]),
      [['/games/mymod/data/lotr.str', 'create', ROTWK_TABLE]],
    );
    assert.match(plan.notes!.join('\n'), /data\/lotr\.str is copied whole from ROTWK › INI\.big into MyMod first, where it replaces the game's table in every language, then edited\./);

    const result = await answer('bigfs_setStrings', { strings: { 'OBJECT:Pikeman': 'Spearman' } }, context);

    assert.strictEqual(result.isError, false, result.text);
    assert.match(result.text, /create \/games\/mymod\/data\/lotr\.str/);
    assert.strictEqual(text(MOD_TABLE), ROTWK_TABLE.replace('"Pikeman"', '"Spearman"'));

    await answer('bigfs_revertChange', { id: changeIdOf(result.text) }, context);
    assert.ok(!written.has(MOD_TABLE));
  });

  test('refuses a label with a space, a .csf table and a character the game\'s encoding lacks', async () => {
    assert.match((await answer('bigfs_setStrings', { strings: { 'OBJECT:Two words': 'x' } })).text, /not a label/);
    assert.match((await answer('bigfs_setStrings', { strings: { 'OBJECT:A': 'x' }, file: 'data/lotr.csf' })).text, /\.csf holds no in-game text/);
    assert.match((await answer('bigfs_setStrings', { strings: { 'OBJECT:A': 'Ω' } })).text, /Windows-1252, which lacks "Ω"/);
  });
});

suite('Agent tools: package', () => {
  teardown(resetContents);

  test('plan lists what the archive overrides, adds and its size, and what a late-sorting name lets the game keep (key test)', async () => {
    const plan = await answer('bigfs_package', { action: 'plan' });

    assert.strictEqual(plan.isError, false, plan.text);
    assert.match(plan.text, /^Package plan for MyMod: 3 files, \d+ bytes, into __mymod\.big\. Delivered gameFolder/m);
    assert.match(plan.text, /Override the game .*\(2\):\n {2}data\/ini\/object\/pikeman\.ini {2}over INI\.big, INI\.big\n {2}data\/lotr\.str {2}over INI\.big, INI\.big/);
    assert.match(plan.text, /New to the game \(1\):\n {2}data\/ini\/object\/elite\.ini/);

    const late = await answer('bigfs_package', { action: 'plan', archive: 'zzz.big' });

    assert.match(late.text, /Ignored by the game.*\(2\):\n {2}data\/ini\/object\/pikeman\.ini {2}kept by INI\.big/);
  });

  test('compare sorts the mod\'s files into changed and new against the base game', async () => {
    const compared = await answer('bigfs_package', { action: 'compare' });

    assert.strictEqual(compared.isError, false, compared.text);
    assert.match(compared.text, /MyMod against the base game \(ROTWK > BFME II\): 2 changed \(\+\d+ -\d+ lines\), 0 the same, 1 new, 0 never loaded\./);
    assert.match(compared.text, /Changed .*\(2\):\n {2}data\/ini\/object\/pikeman\.ini {2}in MyMod \(loose\) over ROTWK › INI\.big {2}\+\d+ -\d+/);
  });

  test('write packs through Package Mod into a new archive beside the mod folder, journaled; a plan or compare asks nothing', async () => {
    const calls: PackageCall[] = [];
    const context = createFixtureContext({ assets: { packageMod: async (call) => (calls.push(call), { packed: 3 }) } });
    const dry = await answer('bigfs_package', { action: 'write', dryRun: true }, context);

    assert.match(dry.text, /create \/games\/__mymod\.big/);
    assert.strictEqual(calls.length, 0);

    const result = await answer('bigfs_package', { action: 'write' }, context);

    assert.strictEqual(result.isError, false, result.text);
    assert.match(result.text, /^Packed 3 files of MyMod into \/games\/__mymod\.big\./m);
    assert.match(result.text, /^Change 1: bigfs_revertChange/m);
    assert.deepStrictEqual(calls.map(({ folder, name, delivery, archive }) => [folder.fsPath, name, delivery, archive.fsPath]), [[mod.baseUri.fsPath, '__mymod.big', 'gameFolder', '/games/__mymod.big']]);
    assert.strictEqual(tool('bigfs_package').isReadingCall!({ action: 'plan' }), true);
    assert.strictEqual(tool('bigfs_package').isReadingCall!({ action: 'write' }), false);
  });

  test('write refuses a game install, the mod folder itself and an archive already there', async () => {
    const refusal = async (input: Record<string, unknown>, options: ContextOptions = {}) =>
      (await tool('bigfs_package').planChanges!({ action: 'write', ...input }, createFixtureContext(options), makeToken())).refusal;

    assert.match((await refusal({ output: '/games/rotwk/data' }))!, /lies in a game install/);
    assert.match((await refusal({ output: '/games/mymod/out' }))!, /lies in the mod folder/);
    assert.match((await refusal({}, { assets: { readFileSize: async () => 10 } }))!, /exists already and is never replaced/);
  });
});
