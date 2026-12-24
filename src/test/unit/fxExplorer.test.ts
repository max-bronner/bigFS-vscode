import * as assert from 'assert';
import { listCatalogueEffects, mergeCatalogueEntries, readCatalogueEntries } from '../../game/fx/listCatalogueEffects';
import { createEffectMap, listExplorerRows, listPathsBelow } from '../../webview/fxEditor/listExplorerRows';

const TEXT = [
  'FXList TestA',
  '  FXListAtBonePos',
  '    FX = TestB',
  '  End',
  'End',
  'FXList TestB',
  '  FXListAtBonePos',
  '    FX = TestA',
  '  End',
  '  ParticleSystem',
  '    Name = TestFire',
  '  End',
  '  ParticleSystem',
  '    Name = TestFire',
  '  End',
  'End',
  'FXParticleSystem TestFire',
  'End',
].join('\n');

suite('FX explorer', () => {
  const effects = listCatalogueEffects([TEXT]);
  const byKey = createEffectMap(effects);
  const roots = effects.filter((effect) => effect.name === 'TestA');
  const describe = (open: Set<string>) => listExplorerRows(roots, byKey, open).map((row) => `${'  '.repeat(row.depth)}${row.name}${row.isLoop ? ' (loop)' : ''}`);

  test('lists what an effect names once each', () => {
    assert.deepStrictEqual(effects.find((each) => each.name === 'TestB')!.uses.map((each) => each.name), ['TestA', 'TestFire']);
  });

  test('nests what is open and stops at a loop', () => {
    assert.deepStrictEqual(describe(new Set()), ['TestA']);
    assert.deepStrictEqual(describe(new Set(listPathsBelow('fxList testa', byKey))), ['TestA', '  TestB', '    TestA (loop)', '    TestFire']);
  });

  test('of two definitions of one name the winning file counts, a block-form system over a flat one in any file', () => {
    const flat = readCatalogueEntries(['ParticleSystem TestFire', '  SlaveSystemName = Flat', 'End', 'FXList TestB', 'End'].join('\n'));
    const block = readCatalogueEntries(['FXParticleSystem TestFire', 'End'].join('\n'));
    const merged = mergeCatalogueEntries([flat, block, readCatalogueEntries(TEXT)]);

    assert.deepStrictEqual(merged.find((each) => each.name === 'TestFire')?.uses, []);
    assert.deepStrictEqual(merged.find((each) => each.name === 'TestB')?.uses, [], 'the first file\'s TestB wins over the third\'s');
  });
});
