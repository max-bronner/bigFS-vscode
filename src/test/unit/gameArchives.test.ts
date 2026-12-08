import * as assert from 'assert';
import { isGameArchive, isGameArchiveBelow } from '../../game/install/gameArchives';

suite('Game archives', () => {
  test("an install's retail archives came with the game, a mod's beside them did not", () => {
    assert.deepStrictEqual(
      ['INI.big', 'Textures3.big', 'apt/MainMenu.big', 'lang/EnglishAudio.big', '___mymod.big', 'apt/sub/x.big', 'mods/INI.big'].map(
        (path) => isGameArchive('rotwk', path),
      ),
      [true, true, true, true, false, false, false],
    );
  });

  test('the archives of apt and lang are matched by their retail names, in any language', () => {
    const retail = ['lang/English.big', 'lang/GermanAudio.big', 'lang/frenchpatch201.big', 'apt/libSnow.big'];
    const own = ['lang/MyLang.big', 'apt/MyMovie.big', 'lang/englishstrings202_v9.0.0.big', 'lang/englishpatch202.big'];

    assert.deepStrictEqual(retail.map((path) => isGameArchive('rotwk', path)), [true, true, true, true]);
    assert.deepStrictEqual(own.map((path) => isGameArchive('rotwk', path)), [false, false, false, false]);
  });

  test("each game's patches are its own", () => {
    assert.deepStrictEqual(
      ['_patch201.big', 'lang/englishpatch201.big', '_patch103.big', 'lang/englishpatch105.big', 'data2.big'].map(
        (path) => isGameArchive('rotwk', path),
      ),
      [true, true, false, false, true],
    );
    assert.deepStrictEqual(
      ['_patch101.big', '_patch103.big', 'lang/englishpatch102.big', 'apt/ScoreScreen.big', '_patch201.big', 'data2.big'].map(
        (path) => isGameArchive('bfme2', path),
      ),
      [true, true, true, true, false, false],
    );
  });

  test('below an install path of an unknown game, a name either game ships is protected', () => {
    const installs = ['C:/Games/BFME2'];

    assert.strictEqual(isGameArchiveBelow('C:/Games/BFME2/_patch201.big', installs, true), true);
    assert.strictEqual(isGameArchiveBelow('C:/Games/BFME2/_patch103.big', installs, true), true);
    assert.strictEqual(isGameArchiveBelow('C:/Games/BFME2/lang/MyLang.big', installs, true), false);
    assert.strictEqual(isGameArchiveBelow('C:/Games/BFME2/apt/MyMovie.big', installs, true), false);
  });

  test('a folder that is not an install has no game archives', () => {
    assert.strictEqual(isGameArchive('mod', 'INI.big'), false);
  });
});
