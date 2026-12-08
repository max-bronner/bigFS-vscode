import * as assert from 'assert';
import { readFileSync } from 'fs';
import path from 'path';
import { configureL10n, l10n } from '../../core/l10n';
import type { L10nBundle } from '../../core/l10n';
import { formatMissingAssetMessage, isMissingAssetMessage, parseSuggestedAssetNames } from '../../formats/ini/sageIniAssets';
import { formatMissingTextMessage, parseMissingTextLabel } from '../../game/text/gameTextLabels';

const ROOT = path.resolve(__dirname, '..', '..', '..');

const readJson = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path.join(ROOT, name), 'utf8')) as Record<string, unknown>;

const listPlaceholders = (text: string): string[] => (text.match(/\{\d+\}/g) ?? []).sort();

const getText = (value: unknown): string =>
  typeof value === 'string' ? value : (value as { message: string }).message;

const listMissing = (from: Record<string, unknown>, to: Record<string, unknown>): string[] =>
  Object.keys(from).filter((key) => !(key in to));

const listPlaceholderMismatches = (english: Record<string, unknown>, translated: Record<string, unknown>): string[] =>
  Object.keys(english).filter(
    (key) => key in translated && listPlaceholders(getText(english[key])).join() !== listPlaceholders(getText(translated[key])).join(),
  );

suite('l10n bundles', () => {
  const nls = readJson('package.nls.json');
  const nlsDe = readJson('package.nls.de.json');
  const bundle = readJson('l10n/bundle.l10n.json');
  const bundleDe = readJson('l10n/bundle.l10n.de.json');

  test('every %key% of package.json is in package.nls.json', () => {
    const manifest = readFileSync(path.join(ROOT, 'package.json'), 'utf8');
    const keys = [...manifest.matchAll(/"%([^"%]+)%"/g)].map((match) => match[1]);

    assert.ok(keys.length > 100);
    assert.deepStrictEqual(keys.filter((key) => !(key in nls)), []);
  });

  test('package.nls.de.json has exactly the keys of package.nls.json', () => {
    assert.deepStrictEqual(listMissing(nls, nlsDe), [], 'missing in German');
    assert.deepStrictEqual(listMissing(nlsDe, nls), [], 'German keys English lacks');
  });

  test('bundle.l10n.de.json has exactly the messages of bundle.l10n.json', () => {
    assert.deepStrictEqual(listMissing(bundle, bundleDe), [], 'missing in German');
    assert.deepStrictEqual(listMissing(bundleDe, bundle), [], 'German messages English lacks');
  });

  test('German messages keep the placeholders of the English', () => {
    assert.deepStrictEqual(listPlaceholderMismatches(bundle, bundleDe), []);
    assert.deepStrictEqual(listPlaceholderMismatches(nls, nlsDe), []);
  });

  test('l10n.t translates from the configured bundle and fills placeholders', () => {
    try {
      assert.strictEqual(l10n.t('{0} of {1}', 2, 'x'), '2 of x');
      configureL10n({ '{0} of {1}': '{1}: {0}', Kept: { message: 'Behalten' } });
      assert.strictEqual(l10n.t('{0} of {1}', 2, 'x'), 'x: 2');
      assert.strictEqual(l10n.t('Kept'), 'Behalten');
      assert.strictEqual(l10n.t('Missing {0}', 1), 'Missing 1');
    } finally {
      configureL10n(undefined);
    }
  });

  test('quick fixes recognise their diagnostics in German', () => {
    try {
      configureL10n(bundleDe as L10nBundle);
      const asset = formatMissingAssetMessage(
        { kind: 'texture', name: 'foo', line: 0, start: 0, end: 3, candidates: ['foo.tga', 'foo.dds'] },
        ['foa', 'fob'],
      );

      assert.ok(!asset.includes('has no'), asset);
      assert.ok(isMissingAssetMessage(asset));
      assert.deepStrictEqual(parseSuggestedAssetNames(asset), ['foa', 'fob']);
      assert.strictEqual(parseMissingTextLabel(formatMissingTextMessage('OBJECT:Foo')), 'OBJECT:Foo');
      assert.deepStrictEqual(l10n.match('{0} of {1}', l10n.t('{0} of {1}', 3, 7)), ['3', '7']);
    } finally {
      configureL10n(undefined);
    }
  });
});
