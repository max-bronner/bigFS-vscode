import * as assert from 'assert';
import { parseMap } from '../../formats/map/mapFile';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { sendWaterAssets } from '../../features/map/terrainAssets';
import { isWaterOnlyChange, listWaterLook } from '../../features/map/waterSync';
import { addMapWaterChoices, isWaterAssetName, listWaterChoices } from '../../game/terrain/waterAssetChoices';
import { createLiveEdits, type LiveField } from '../../webview/map/createLiveEdits';
import { buildStandingWaterPayload, buildTerrainMap } from './mapSynth';

const build = (samples = [0, 0, 0, 0]) =>
  parseMap(
    buildTerrainMap(2, 2, samples, [{ name: 'StandingWaterAreas', version: 2, payload: buildStandingWaterPayload([{ name: 'Lake', height: 40, points: [[0, 0], [9, 0], [0, 9]] }]) }]),
  );

suite('Water inspector choices', () => {
  test('offers the shipped names and then the load order\'s water art, each once, under the names a map writes', () => {
    const choices = listWaterChoices(['twskyenv.dds', 'skyenvmine.dds', 'waterbump_mine.tga', 'watermybump.dds', 'wtr_mine.w3d', 'wtrsky_cave.w3d', 'guarcher.dds']);

    assert.deepStrictEqual(
      choices.skyTexture.filter((name) => name.toLowerCase() === 'twskyenv.tga'),
      ['twskyenv.tga'],
    );
    assert.strictEqual(choices.skyTexture.filter((name) => name.toLowerCase() === 'skyenv.tga').length, 1);
    assert.ok(choices.skyTexture.includes('skyenvmine.tga'));
    assert.ok(choices.bumpTexture.includes('watermybump.tga'));
    assert.ok(choices.fxShader.includes('wtr_mine.w3d'));
    assert.ok(!choices.fxShader.includes('wtrsky_cave.w3d'));
    assert.ok(!Object.values(choices).flat().includes('guarcher.tga'));
    assert.deepStrictEqual(choices.minimumWaterLod, ['Low', 'Medium', 'High', 'UltraHigh']);
  });

  test('keeps a file that is some field\'s water art and leaves other files out', () => {
    assert.ok(isWaterAssetName('noise0001.dds'));
    assert.ok(!isWaterAssetName('guarcher.dds'));
  });

  test('offers what another body of the map already names', () => {
    const choices = addMapWaterChoices(listWaterChoices(), [{ skyTexture: 'MySkin.tga' }, { skyTexture: 'skyenv.TGA' }]);

    assert.strictEqual(choices.skyTexture[choices.skyTexture.length - 1], 'MySkin.tga');
    assert.strictEqual(choices.skyTexture.filter((name) => name.toLowerCase() === 'skyenv.tga').length, 1);
  });
});

suite('Water inspector live edits', () => {
  const createField = (sent: unknown[], shown: unknown[], value: unknown = 1, key = 'alpha'): LiveField => ({
    id: 'river:0',
    key,
    read: () => value,
    show: (next) => shown.push(next),
    send: (next) => sent.push(next),
  });

  test('shows every value typed and keeps one edit once the field is left', () => {
    const [sent, shown]: unknown[][] = [[], []];
    const edits = createLiveEdits();
    const field = createField(sent, shown);

    edits.preview(field, 0);
    edits.preview(field, 0.5);
    assert.deepStrictEqual(sent, []);
    assert.deepStrictEqual(shown, [0, 0.5]);
    edits.keep('river:0', 'alpha');
    edits.keep('river:0', 'alpha');
    edits.flush();
    assert.deepStrictEqual(sent, [0.5]);
  });

  test('keeps nothing for a value typed back or given up', () => {
    const [sent, shown]: unknown[][] = [[], []];
    const edits = createLiveEdits();
    const field = createField(sent, shown);

    edits.preview(field, 2);
    edits.preview(field, 1);
    edits.flush();
    edits.preview(field, 3);
    assert.deepStrictEqual(edits.revert('river:0', 'alpha'), { value: 1 });
    edits.flush();
    assert.deepStrictEqual(sent, []);
    assert.strictEqual(shown[shown.length - 1], 1);
  });

  test('keeps a value once another field or another body takes over, not while its own body stays', () => {
    const [sent, shown]: unknown[][] = [[], []];
    const edits = createLiveEdits();

    edits.preview(createField(sent, shown), 0.5);
    edits.flush('river:0');
    assert.deepStrictEqual(sent, []);
    edits.preview(createField(sent, shown, 3, 'height'), 4);
    assert.deepStrictEqual(sent, [0.5]);
    edits.flush('water:0');
    assert.deepStrictEqual(sent, [0.5, 4]);
  });
});

suite('Water edits sent to the page', () => {
  test('a change to a water field alone is told from a change to anything else', () => {
    const before = build();
    const set = applyMapEdit(before, { kind: 'waterSet', target: 'lake', index: 0, fields: { uvScrollSpeed: 0.5 } });
    const added = applyMapEdit(before, { kind: 'waterAdd', target: 'lake', fields: { points: [[0, 0], [5, 0], [0, 5]] } });
    const reshaped = build([0, 0, 0, 9]);

    assert.strictEqual(isWaterOnlyChange(before, set), true);
    assert.strictEqual(isWaterOnlyChange(before, added), false);
    assert.strictEqual(isWaterOnlyChange(before, reshaped), false);
  });

  test('a new look reads only the textures the page was not sent', async () => {
    const before = build();
    const after = applyMapEdit(before, { kind: 'waterSet', target: 'lake', index: 0, fields: { skyTexture: 'MySkin.tga' } });
    const read: string[] = [];
    const sources = {
      readTerrainBlock: async () => undefined,
      readFile: async (path: string) => {
        read.push(path.toLowerCase());
        return undefined;
      },
    };

    await sendWaterAssets(after, sources, () => undefined, new Set(listWaterLook(before)));
    assert.ok(read.some((path) => path.includes('myskin')));
    assert.ok(!read.some((path) => path.includes(before.standingWater![0].bumpTexture.toLowerCase().replace('.tga', ''))));
  });
});
