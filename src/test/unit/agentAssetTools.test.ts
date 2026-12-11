import * as assert from 'assert';
import { ASSET_CATALOGUE_VERSION, parseAssetCatalogue, writeAssetCatalogue } from '../../formats/asset/assetCatalogue';
import { decodePng } from '../../node/png';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import type { AgentToolContext } from '../../services/agentTools/agentTool';
import { runAgentTool } from '../../services/agentTools/runAgentTool';
import { buildMovie } from './aptMovieFixtures';
import { makeToken, makeUri, resetContents, written } from './agentToolFixtures';
import { createLooseModContext } from './looseModFixtures';
import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints, mesh, pivot } from './w3dSynth';

const tool = (name: string) => AGENT_TOOL_CATALOGUE.find((each) => each.name === name)!;

const MODEL = concatBytes(
  buildChunk(
    0x100,
    concatBytes(
      buildChunk(0x101, concatBytes(encodeUints(0), encodeName('UNIT_SKL', 16), encodeUints(3), encodeFloats(0, 0, 0))),
      buildChunk(0x102, concatBytes(pivot('ROOTTRANSFORM', 0xffffffff, [0, 0, 0]), pivot('ARM', 0, [0, 0, 10]), pivot('FIREPOINT01', 1, [0, 0, 2]))),
    ),
    true,
  ),
  mesh('BODY'),
  buildChunk(
    0x700,
    concatBytes(
      buildChunk(0x701, concatBytes(encodeUints(0, 1), encodeName('UNIT', 16), encodeName('UNIT_SKL', 16))),
      buildChunk(0x702, concatBytes(buildChunk(0x703, concatBytes(encodeUints(1), encodeFloats(0))), buildChunk(0x704, concatBytes(encodeUints(1), encodeName('UNIT.BODY', 32)))), true),
    ),
    true,
  ),
);

const buildTga = (): Buffer => {
  const header = Buffer.alloc(18);

  header[2] = 2;
  header.writeUInt16LE(4, 12);
  header.writeUInt16LE(2, 14);
  header[16] = 32;
  header[17] = 0x28;
  return Buffer.concat([header, ...Array.from({ length: 4 }, () => Buffer.from([0, 0, 255, 255])), ...Array.from({ length: 4 }, () => Buffer.from([255, 0, 0, 255]))]);
};

const INI = [
  'FXList FX_TestBlast',
  '  ParticleSystem',
  '    Name = TestSparks',
  '    Count = 2',
  '  End',
  '  Sound',
  '    Name = TestBlastSound',
  '  End',
  'End',
  '',
  'FXParticleSystem TestSparks',
  '  System',
  '    Priority = WEAPON_EXPLOSION',
  '    ParticleName = EXSpark.tga',
  '    Lifetime = 10 20',
  '    SystemLifetime = 5',
  '    BurstCount = 3',
  '  End',
  'End',
  '',
  'AudioEvent TestBlastSound',
  '  Sounds = testblast1 testblast2',
  '  Volume = 80',
  '  Type = world shrouded everyone',
  'End',
  '',
].join('\n');

const WND = [
  'FILE_VERSION = 2;',
  'STARTLAYOUTBLOCK',
  '  LAYOUTINIT = TestMenuInit;',
  'ENDLAYOUTBLOCK',
  'WINDOW',
  '  WINDOWTYPE = USER;',
  '  NAME = "TestMenu.wnd:Parent";',
  '  SYSTEMCALLBACK = "TestMenuSystem";',
  '  ENABLEDDRAWDATA = IMAGE: TestBackdrop, COLOR: 0 0 0 255, BORDERCOLOR: 0 0 0 0;',
  '  CHILD',
  '  WINDOW',
  '    WINDOWTYPE = PUSHBUTTON;',
  '    NAME = "TestMenu.wnd:ButtonOk";',
  '    TEXT = "GUI:TestOk";',
  '  END',
  '  ENDALLCHILDREN',
  'END',
].join('\n');

const describe = async (context: AgentToolContext, input: Record<string, unknown>) => runAgentTool(tool('bigfs_describeAsset'), input, context, makeToken());

suite('Agent asset tools', () => {
  teardown(resetContents);

  test('describeAsset kind=model lists meshes, sub-objects, fire bones, textures with the missing marked, and the size at rest (key test)', async () => {
    const answer = await describe(createLooseModContext({ 'art/w3d/unit.w3d': MODEL }), { name: 'unit' });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /^Model art\/w3d\/unit\.w3d \[MyMod \(loose\)\], \d+ bytes$/m);
    assert.match(answer.text, /Holds: model, HLOD UNIT; skeleton UNIT_SKL in this file\./);
    assert.match(answer.text, /Size at rest: x 0\.\.1, y 0\.\.1, z 10\.\.10/);
    assert.match(answer.text, /Meshes \(1\):\n {2}UNIT\.BODY, 1 tris, texture Unit\.tga/);
    assert.match(answer.text, /Sub-objects.*\(1\):\n {2}UNIT\.BODY on ARM/);
    assert.match(answer.text, /Attach and fire bones of 3 bones.*\(1\):\n {2}FIREPOINT01 \[attach\/fire point\]/);
    assert.match(answer.text, /Textures .*\(1\):\n {2}Unit\.tga \(missing\)/);
    assert.ok(answer.text.length < 1200, `${answer.text.length}`);
  });

  test('describeAsset kind=texture gives size, format, alpha and levels, and the models drawing it', async () => {
    const asked: string[] = [];
    const answer = await describe(
      createLooseModContext({ 'art/textures/unit.tga': buildTga() }, {
        findTextureModels: async (name) => (asked.push(name), [{ file: 'unit.w3d', isTexture: true, isNormalMap: false, normalMaps: [] }]),
      }),
      { name: 'unit.tga' },
    );

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /4×2, TGA 32-bit, with alpha, 1 mip level\./);
    assert.match(answer.text, /Models drawing it .*\(1\):\n {2}unit\.w3d/);
    assert.deepStrictEqual(asked, ['unit.tga']);
  });

  test('describeAsset kind=effect follows the FX list to its particle system, its texture marked missing, and names its sound', async () => {
    const answer = await describe(createLooseModContext({ 'data/ini/fx.ini': INI }), { name: 'FX_TestBlast' });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /Effect FX_TestBlast: 2 definitions read\. Sounds are named, never played\./);
    assert.match(answer.text, /ParticleSystem TestSparks ×2/);
    assert.match(answer.text, /Sound TestBlastSound/);
    assert.match(answer.text, /FXParticleSystem TestSparks .*\n {2}\w+ \w+, texture EXSpark\.tga \(missing\)/);
    assert.match(answer.text, /particles live 10-20 frames; the system lives 5 frames; bursts of 3/);
  });

  test('describeAsset kind=audio lists every file the event can play, found or missing, and plays nothing', async () => {
    const answer = await describe(createLooseModContext({ 'data/ini/fx.ini': INI, 'data/audio/sounds/testblast1.wav': Buffer.from('RIFF') }), { name: 'TestBlastSound' });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /AudioEvent TestBlastSound .*Not played/);
    assert.match(answer.text, /Fields: Volume = 80; Type = world shrouded everyone/);
    assert.match(answer.text, /testblast1 → data\/audio\/sounds\/testblast1\.wav \[MyMod \(loose\)\]/);
    assert.match(answer.text, /testblast2 → missing/);
  });

  test('describeAsset kind=wnd gives the window tree, text labels, callbacks and images', async () => {
    const answer = await describe(createLooseModContext({ 'window/menus/testmenu.wnd': WND }), { name: 'testmenu.wnd' });

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /Layout: FILE_VERSION = 2; LAYOUTINIT = TestMenuInit/);
    assert.match(answer.text, /Windows .*\(2\):\n {2}USER TestMenu\.wnd:Parent\n {4}PUSHBUTTON TestMenu\.wnd:ButtonOk text GUI:TestOk/);
    assert.match(answer.text, /Text labels .*\(1\):\n {2}GUI:TestOk/);
    assert.match(answer.text, /Callbacks \(1\):\n {2}TestMenuSystem/);
    assert.match(answer.text, /Images .*\(1\):\n {2}TestBackdrop/);
  });

  test('describeAsset kind=apt names what an edit addresses: placements by depth, edit texts by id, labels, exports and textures', async () => {
    const { apt, constFile } = buildMovie();
    const answer = await describe(
      createLooseModContext({ 'data/apt/testmovie.apt': Buffer.from(apt), 'data/apt/testmovie.const': Buffer.from(constFile), 'data/apt/testmovie.dat': '2=0 0 16 16\n' }),
      { name: 'data/apt/testmovie.apt' },
    );

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /Screen 1024×768, 1 root frames, 5 characters/);
    assert.match(answer.text, /Root frame labels \(1\):\n {2}_start \(frame 0\)/);
    assert.match(answer.text, /Root placements .*\(1\):\n {2}depth 2: #3 sprite \(frame 0\)/);
    assert.match(answer.text, /Exports .*\(1\):\n {2}Label = #4 editText/);
    assert.match(answer.text, /Edit texts .*\(1\):\n {2}#4 text "Hello" var "_parent\.label"/);
    assert.match(answer.text, /Textures its \.dat names \(1\):\n {2}data\/apt\/art\/textures\/apt_testmovie_2\.tga \(missing\)/);
  });

  test('describeAsset pages its lists and says how many are left', async () => {
    const answer = await describe(createLooseModContext({ 'window/menus/testmenu.wnd': WND }), { name: 'testmenu.wnd', limit: 1 });

    assert.match(answer.text, /Windows .*\(2\):\n {2}USER TestMenu\.wnd:Parent\n… 1 more not shown \(2 in all\)/);
  });

  test('describeAsset refuses a name that is neither a definition nor a file', async () => {
    const answer = await describe(createLooseModContext({}), { name: 'NoSuchThing' });

    assert.strictEqual(answer.isError, true);
    assert.match(answer.text, /"NoSuchThing" is no FXList, particle system or audio definition/);
  });

  test('renderPreview refuses while bigfs.agent.previewImages is off, and sends no picture', async () => {
    const answer = await runAgentTool(tool('bigfs_renderPreview'), { name: 'unit.tga' }, createLooseModContext({ 'art/textures/unit.tga': buildTga() }), makeToken());

    assert.strictEqual(answer.isError, true);
    assert.match(answer.text, /Preview images are off.*bigfs\.agent\.previewImages/);
    assert.strictEqual(answer.images, undefined);
  });

  test('renderPreview answers with a PNG of the texture when the setting is on (key test)', async () => {
    const answer = await runAgentTool(
      tool('bigfs_renderPreview'),
      { name: 'unit' },
      createLooseModContext({ 'art/textures/unit.tga': buildTga() }, { isPreviewImagesOn: () => true }),
      makeToken(),
    );

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /Texture art\/textures\/unit\.tga .*: 4×2, drawn at 4×2/);
    assert.strictEqual(answer.images?.length, 1);
    assert.strictEqual(answer.images[0].mimeType, 'image/png');

    const image = decodePng(answer.images[0].data);

    assert.deepStrictEqual([image.width, image.height], [4, 2]);
    assert.deepStrictEqual([...image.pixels.subarray(0, 4)], [255, 0, 0, 255]);
    assert.deepStrictEqual([...image.pixels.subarray(16, 20)], [0, 0, 255, 255]);
  });
});

suite('Agent asset tools: asset.dat', () => {
  teardown(resetContents);

  const CATALOGUE = writeAssetCatalogue({
    version: ASSET_CATALOGUE_VERSION,
    records: [{ name: 'unit.w3d', timestamp: { low: 0, high: 0 }, entries: [] }],
    dependencies: [],
  });
  const catalogueUri = makeUri('file', '/games/rotwk/asset.dat');

  const createCatalogueContext = (): AgentToolContext => {
    const context = createLooseModContext(
      { 'art/w3d/un/unit.w3d': MODEL, 'art/compiledtextures/ne/newunit.dds': Buffer.from('DDS ') },
      { findCatalogue: async (source) => (source.id === 'rotwk' ? catalogueUri : undefined), readFileTime: async () => Date.UTC(2026, 0, 1) },
    );

    return {
      ...context,
      snapshotFile: async (uri) => (uri.toString() === catalogueUri.toString() ? { bytes: CATALOGUE } : context.snapshotFile(uri)),
    };
  };

  test('check finds the mod\'s texture the catalogue lacks and its model listed stale (key test)', async () => {
    const result = await runAgentTool(tool('bigfs_assetCatalogue'), { action: 'check' }, createCatalogueContext(), makeToken());

    assert.strictEqual(result.isError, false, result.text);
    assert.match(result.text, /asset\.dat answering for the mod: \/games\/rotwk\/asset\.dat \(1 records, the base game's\)\./);
    assert.match(result.text, /1 missing, 1 stale, 0 listed in vain\./);
    assert.match(result.text, /Missing .*\(1\):\n {2}art\/compiledtextures\/ne\/newunit\.dds {2}newunit\.tga/);
    assert.match(result.text, /Stale.*\(1\):\n {2}art\/w3d\/un\/unit\.w3d {2}unit\.w3d/);
    assert.strictEqual(tool('bigfs_assetCatalogue').isReadingCall!({ action: 'check' }), true);
  });

  test('sync writes the mod folder\'s asset.dat from the base game\'s with both fixed, journaled', async () => {
    const context = createCatalogueContext();
    const dry = await runAgentTool(tool('bigfs_assetCatalogue'), { action: 'sync', dryRun: true }, context, makeToken());

    assert.match(dry.text, /create \/games\/mymod\/asset\.dat/);
    assert.match(dry.text, /1 added, 1 written again, 0 removed, starting from \/games\/rotwk\/asset\.dat\./);
    assert.ok(!written.has('file:/games/mymod/asset.dat'));

    const result = await runAgentTool(tool('bigfs_assetCatalogue'), { action: 'sync' }, context, makeToken());

    assert.strictEqual(result.isError, false, result.text);
    assert.match(result.text, /^Change 1: bigfs_revertChange/m);

    const synced = parseAssetCatalogue(written.get('file:/games/mymod/asset.dat')!);

    assert.deepStrictEqual(synced.records.map(({ name }) => name), ['newunit.tga', 'unit.w3d']);
    assert.ok(synced.records.find(({ name }) => name === 'unit.w3d')!.entries.length > 0);
  });
});
