import * as assert from 'assert';
import { orderPaletteEntries, rankPaletteEntry } from '../../webview/shared/plane/palette';

const rank = (label: string, query: string, detail = '') => rankPaletteEntry({ label, detail }, query);

suite('Plane palette', () => {
  test('a whole word matched ranks above a word that only starts with the search', () => {
    const labels = ['Health and damage', 'Heal over time', 'Self heal', 'Unhealthy', 'Spawns'];
    const ranked = labels
      .filter((label) => rank(label, 'heal') !== undefined)
      .sort((a, b) => rank(a, 'heal')! - rank(b, 'heal')!);

    assert.deepStrictEqual(ranked, ['Heal over time', 'Self heal', 'Health and damage', 'Unhealthy']);
  });

  test('the detail matches last, and an empty search matches everything alike', () => {
    assert.deepStrictEqual([rank('Play effects', 'fxlist', 'FXListDie'), rank('Anything', ''), rank('Anything', 'zzz')], [4, 0, undefined]);
  });

  test('a search lists each group once, the group with the best match first', () => {
    const entries = [
      { group: 'Combat', label: 'Fires a weapon', detail: 'FireWeaponUpdate' },
      { group: 'Abilities', label: 'Weapon switch', detail: 'WeaponSetUpgrade' },
      { group: 'Combat', label: 'Weaponless', detail: '' },
      { group: 'Look', label: 'Draws the model', detail: 'W3DModelDraw' },
      { group: 'Abilities', label: 'Uses weapons', detail: '' },
    ];
    const ordered = orderPaletteEntries(entries, 'weapon');
    const groups = ordered.map((entry) => entry.group).filter((group, at, all) => group !== all[at - 1]);

    assert.deepStrictEqual(
      ordered.map((entry) => entry.label),
      ['Weapon switch', 'Uses weapons', 'Fires a weapon', 'Weaponless'],
    );
    assert.deepStrictEqual(groups, ['Abilities', 'Combat']);
    assert.deepStrictEqual(orderPaletteEntries(entries, '').map((entry) => entry.group), ['Combat', 'Combat', 'Abilities', 'Abilities', 'Look']);
  });
});
