import * as assert from 'assert';
import { checkArchiveWins } from '../../game/install/checkArchiveWins';

suite('checkArchiveWins', () => {
  test('an archive the engine orders first wins the path, and one with nothing to beat wins too', () => {
    assert.deepStrictEqual(
      [
        checkArchiveWins({ layer: 0, archive: '__quickgame.big' }, { layer: 0, archive: 'ini.big' }),
        checkArchiveWins({ layer: 0, archive: '_mymod.big' }, { layer: 0, archive: 'ini.big' }),
        checkArchiveWins({ layer: 0, archive: 'mymod.big' }, undefined),
        checkArchiveWins({ layer: 0, archive: 'mymod.big' }, { layer: 0, archive: 'mymod.big' }),
      ],
      [{ wins: true }, { wins: true }, { wins: true }, { wins: true }],
    );
  });

  test("an archive sorting after the game's loses, with a name that would win", () => {
    assert.deepStrictEqual(
      [
        checkArchiveWins({ layer: 0, archive: 'mymod.big' }, { layer: 0, archive: 'ini.big' }),
        checkArchiveWins({ layer: 0, archive: '_mod.big' }, { layer: 0, archive: '__quickgame.big' }),
        checkArchiveWins({ layer: 0, archive: '!!mymod.big' }, { layer: 0, archive: 'ini.big' }),
        checkArchiveWins({ layer: 1, archive: 'mods/zz.big' }, { layer: 1, archive: 'mods/ini.big' }),
      ],
      [
        { wins: false, suggestion: '_mymod.big' },
        { wins: false, suggestion: '__mod.big' },
        { wins: false, suggestion: '_mymod.big' },
        { wins: false, suggestion: '_zz.big' },
      ],
    );
  });

  test('no name wins over a higher layer, a loose file of its own layer or an archive in a folder ordered first', () => {
    assert.deepStrictEqual(
      [
        checkArchiveWins({ layer: 1, archive: '!!mymod.big' }, { layer: 0, archive: 'ini.big' }),
        checkArchiveWins({ layer: 0, archive: '!!mymod.big' }, { layer: 0 }),
        checkArchiveWins({ layer: 0, archive: 'zz/mymod.big' }, { layer: 0, archive: 'ini.big' }),
      ],
      [{ wins: false }, { wins: false }, { wins: false }],
    );
  });
});
