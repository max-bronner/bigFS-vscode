import * as assert from 'assert';
import { rankPickedNames } from '../../webview/objectGraph/rankPickedNames';

suite('rankPickedNames', () => {
  test('the current name, then same faction and kind, then faction, then kind, then the rest', () => {
    assert.deepStrictEqual(
      rankPickedNames(
        ['ArnorAxe', 'GondorBow', 'MordorSword', 'GondorSwordUpgraded', 'GondorSword', 'ElvenBow'],
        'GondorSword',
        'GondorFighter',
      ),
      ['GondorSword', 'GondorSwordUpgraded', 'GondorBow', 'MordorSword', 'ArnorAxe', 'ElvenBow'],
    );
  });
});
