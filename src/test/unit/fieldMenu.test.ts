import * as assert from 'assert';
import { toValuePlaceholder } from '../../webview/objectGraph/fieldMenu';

suite('Add field popover', () => {
  test('the value field asks for what the field takes, in words', () => {
    assert.deepStrictEqual(
      ['names a Weapon', 'names an Armor or Weapon', 'Yes or No; the engine does not read it', 'a number', 'the engine does not read it', ''].map(
        toValuePlaceholder,
      ),
      ['a Weapon name', 'an Armor or Weapon name', 'Yes or No', 'a number', 'value', 'value'],
    );
  });
});
