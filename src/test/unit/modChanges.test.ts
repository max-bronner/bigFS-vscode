import * as assert from 'assert';
import { countLineChanges } from '../../core/countLineChanges';
import { buildGameTree, orderInstallFiles } from '../../game/install/gameView';
import type { GameFile, InstallFiles } from '../../game/install/gameView';
import { listModChanges } from '../../game/install/listModChanges';
import { createRetailLooseFileTest } from '../../game/install/retailLooseFiles';

interface TestRef {
  name: string;
  isRetail: boolean;
}

const file = (entryPath: string, name: string, isRetail = false): GameFile<TestRef> => ({
  entryPath,
  ref: { name, isRetail },
  origin: name,
});

const INSTALLS: InstallFiles<TestRef>[] = [
  {
    loose: [
      file('data/ini/object.ini', 'mod object.ini'),
      file('data/ini/new.ini', 'mod new.ini'),
      file('art/textures/same.dds', 'mod same.dds'),
    ],
    archives: [],
  },
  {
    loose: [
      file('data/cursors/beacon.cur', 'rotwk cursor', true),
      file('data/ini/gamedata.ini', 'loose gamedata.ini'),
    ],
    archives: [
      {
        pathInInstall: 'INI.big',
        files: [
          file('data/ini/object.ini', 'rotwk object.ini', true),
          file('data/ini/weapon.ini', 'rotwk weapon.ini', true),
          file('data/ini/armor.ini', 'rotwk armor.ini', true),
          file('art/textures/same.dds', 'rotwk same.dds', true),
        ],
      },
      { pathInInstall: '____TestMod.big', files: [file('data/ini/weapon.ini', 'first weapon.ini')] },
      { pathInInstall: 'zz_late.big', files: [file('data/ini/armor.ini', 'late armor.ini')] },
    ],
  },
  {
    loose: [],
    archives: [
      {
        pathInInstall: 'INI.big',
        files: [
          file('data/ini/gamedata.ini', 'bfme2 gamedata.ini', true),
          file('data/ini/object.ini', 'bfme2 object.ini', true),
        ],
      },
    ],
  },
];

suite('Mod changes against retail', () => {
  const changes = listModChanges(buildGameTree(orderInstallFiles(INSTALLS)), ({ ref }) => ref.isRetail);
  const summary = changes.map(({ kind, copy, retail, loaded }) => [
    kind,
    copy.ref.name,
    retail?.ref.name ?? null,
    loaded?.ref.name ?? null,
  ]);

  test('every copy that is not retail\'s is listed against the copy retail loads at its path', () => {
    assert.deepStrictEqual(
      [...summary].sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
      [
        ['replaced', 'first weapon.ini', 'rotwk weapon.ini', null],
        ['unloaded', 'late armor.ini', 'rotwk armor.ini', 'rotwk armor.ini'],
        ['replaced', 'loose gamedata.ini', 'bfme2 gamedata.ini', null],
        ['added', 'mod new.ini', null, null],
        ['replaced', 'mod object.ini', 'rotwk object.ini', null],
        ['replaced', 'mod same.dds', 'rotwk same.dds', null],
      ],
    );
  });

  test('a retail copy under the mod\'s is compared, never listed, and the highest layer\'s retail copy is the original', () => {
    assert.ok(!changes.some(({ copy }) => copy.ref.isRetail));
    assert.strictEqual(changes.find(({ copy }) => copy.ref.name === 'mod object.ini')?.retail?.ref.name, 'rotwk object.ini');
  });

  test('two mod copies of one path: the loser is not loaded, beaten by the winner', () => {
    const doubled = listModChanges(
      buildGameTree(
        orderInstallFiles<TestRef>([
          { loose: [file('data/ini/a.ini', 'folder a.ini')], archives: [] },
          {
            loose: [],
            archives: [
              { pathInInstall: '!mod.big', files: [file('data/ini/a.ini', 'archive a.ini')] },
              { pathInInstall: 'INI.big', files: [file('data/ini/a.ini', 'retail a.ini', true)] },
            ],
          },
        ]),
      ),
      ({ ref }) => ref.isRetail,
    );

    assert.deepStrictEqual(
      doubled.map(({ kind, copy, loaded }) => [kind, copy.ref.name, loaded?.ref.name ?? null]),
      [
        ['replaced', 'folder a.ini', null],
        ['unloaded', 'archive a.ini', 'folder a.ini'],
      ],
    );
  });
});

suite('Retail loose files', () => {
  test('a file the install\'s filelist.txt lists is retail\'s, in any casing or separator', () => {
    const isRetail = createRetailLooseFileTest('0,0,cache.dat\r\n1,1,Support\\*.*\r\n1,1,data\\cursors\\Beacon.cur\r\n1,1,asset.dat\r\n');

    assert.deepStrictEqual(
      ['data/cursors/beacon.cur', 'DATA\\CURSORS\\BEACON.CUR', 'asset.dat', 'data/cursors/new.cur', 'data/ini/gamedata.ini', 'support/x.txt'].map(isRetail),
      [true, true, true, false, false, false],
    );
  });

  test('without a list, the catalogue and the cursors and movies are retail\'s', () => {
    const isRetail = createRetailLooseFileTest(undefined);

    assert.deepStrictEqual(
      ['data/cursors/beacon.cur', 'data/movies/intro.vp6', 'asset.dat', 'data/ini/gamedata.ini', 'maps/a/a.map'].map(isRetail),
      [true, true, true, false, false],
    );
  });
});

suite('Line changes', () => {
  test('lines added and removed are counted as a line diff shows them', () => {
    assert.deepStrictEqual(countLineChanges('a\nb\nc\nd\n', 'a\nx\nc\nd\ne\n'), { added: 2, removed: 1 });
    assert.deepStrictEqual(countLineChanges('', 'a\nb'), { added: 2, removed: 0 });
    assert.deepStrictEqual(countLineChanges('a\nb\nc', 'a\nc'), { added: 0, removed: 1 });
    assert.deepStrictEqual(countLineChanges('a\nb\nc', 'c\nb\na'), { added: 2, removed: 2 });
  });

  test('line endings and a final newline change nothing', () => {
    assert.deepStrictEqual(countLineChanges('a\r\nb\r\n', 'a\nb'), { added: 0, removed: 0 });
  });

  test('lines only one side holds are counted exactly however many there are', () => {
    const before = Array.from({ length: 20000 }, (_, at) => `old ${at}`);
    const after = Array.from({ length: 20000 }, (_, at) => `new ${at}`);

    before[15000] = 'shared';
    after[10] = 'shared';

    assert.deepStrictEqual(countLineChanges(before.join('\n'), after.join('\n')), { added: 19999, removed: 19999 });
  });

  test('texts that differ past the budget get the least counts a diff could find, marked as an estimate', () => {
    const lines = Array.from({ length: 6000 }, (_, at) => `line ${at}`);
    const counted = countLineChanges(lines.join('\n'), [...lines].reverse().join('\n'));

    assert.strictEqual(counted.isEstimate, true);
    assert.strictEqual(counted.added, counted.removed);
    assert.ok(counted.added > 0 && counted.added <= 5999, `${counted.added}`);
  });
});
