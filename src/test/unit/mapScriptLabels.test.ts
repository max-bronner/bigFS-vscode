import * as assert from 'assert';
import { buildCallCatalogue } from '../../game/mapScripts/callCatalogue';

suite('Map script call labels', () => {
  test('no label says a noun twice in a row', () => {
    const doubled = buildCallCatalogue({}).filter(({ label }) => /(^|\s)(\p{L}+) \2(\s|$)/iu.test(label));

    assert.deepStrictEqual(doubled.map(({ name, label }) => `${name}: ${label}`), []);
  });
});
