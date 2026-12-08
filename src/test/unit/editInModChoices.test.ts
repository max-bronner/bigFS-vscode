import * as assert from 'assert';
import type { GraphNode } from '../../game/objects/objectGraph';
import { listEditInModChoices } from '../../webview/objectGraph/editInModChoices';

const sword = {
  id: 'def:weapon:gondorsword',
  kind: 'definition',
  title: 'GondorSword',
  place: { uri: 'bigfs:/rotwk/ini.big/data/ini/weapon.ini', line: 12, kind: 'archive', path: 'rotwk/ini.big/data/ini/weapon.ini', isReadOnly: true },
} as GraphNode;

suite('Edit in mod choices', () => {
  test('offers exactly the block in a copy of its file and the whole file, each an own version of the file', () => {
    const choices = listEditInModChoices(sword, 7, '!!quickgame.big');

    assert.deepStrictEqual(
      choices.map(({ label, message }) => ({ label, message })),
      [
        { label: 'Edit this block in a copy of its file', message: { kind: 'own', revision: 7, node: 'def:weapon:gondorsword' } },
        { label: 'Make a copy of the whole file', message: { kind: 'own', revision: 7, node: 'def:weapon:gondorsword', whole: true } },
      ],
    );
  });

  test('names no path in the choices, and the place written into only in their tooltips', () => {
    const choices = listEditInModChoices(sword, 7, '!!quickgame.big');

    assert.ok(choices.every(({ label }) => !label.includes('weapon.ini') && !label.includes('/')));
    assert.ok(choices.every(({ title }) => title.includes('!!quickgame.big')));
    assert.ok(listEditInModChoices(sword, 7, undefined).every(({ title }) => title.includes('into the mod')));
  });
});
