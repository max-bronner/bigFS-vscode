import * as assert from 'assert';
import { findUnloadedFiles } from '../../game/install/findUnloadedFiles';
import { isLoadedByLegend, readSubsystemLegend } from '../../game/install/subsystemLegend';

const LEGEND = [
  'LoadSubsystem TheWeaponStore',
  '  Loader = INI',
  '  InitFile = Data\\INI\\Weapon.ini ',
  '  InitFile = Data\\INI\\Object\\Cinematic\\CinematicWeapon.ini',
  '  InitFileDebug = Data\\INI\\WeaponDebug.ini',
  'End',
  '; LoadSubsystem Commented',
  'LoadSubsystem TheThingFactory',
  '  InitFile   Data\\INI\\Default\\Object.ini',
  '  InitPath = Data\\INI\\Object',
  '  ExcludePath = Data\\INI\\Object\\Cinematic\\CinematicWeapon.ini ; loaded by the weapon store',
  '  IncludePathCinematics = Data\\INI\\Object\\Cinematic\\',
  '  initfile = Data\\INI\\WrongCase.ini',
  'End',
].join('\r\n');

suite('Subsystem legend', () => {
  const legend = readSubsystemLegend(LEGEND);

  test('reads each LoadSubsystem block, debug and cinematic lines left out', () => {
    assert.deepStrictEqual(legend, [
      {
        name: 'TheWeaponStore',
        initFiles: ['data/ini/weapon.ini', 'data/ini/object/cinematic/cinematicweapon.ini'],
        initPaths: [],
        excludePaths: [],
      },
      {
        name: 'TheThingFactory',
        initFiles: ['data/ini/default/object.ini'],
        initPaths: ['data/ini/object'],
        excludePaths: ['data/ini/object/cinematic/cinematicweapon.ini'],
      },
    ]);
  });

  test('an InitPath loads every .ini below it outside its ExcludePaths, never an .inc', () => {
    const isLoaded = (gamePath: string) => isLoadedByLegend(gamePath, legend);

    assert.strictEqual(isLoaded('data/ini/weapon.ini'), true);
    assert.strictEqual(isLoaded('data/ini/object/goodfaction/units/gondor.ini'), true);
    assert.strictEqual(isLoaded('data/ini/object/cinematic/cinematicweapon.ini'), true, 'an InitFile of another entry');
    assert.strictEqual(isLoaded('data/ini/object/includes/arrows.inc'), false);
    assert.strictEqual(isLoaded('data/ini/weapon2.ini'), false);
    assert.strictEqual(isLoaded('data/ini/weapondebug.ini'), false);
    assert.strictEqual(isLoaded('data/ini/objectextra.ini'), false, 'beside the folder, not in it');
  });

  test('every InitPath of an entry loads its folder', () => {
    const [entry] = readSubsystemLegend(
      'LoadSubsystem TheThingFactory\n  InitPath = Data\\INI\\Object\n  InitPath = Data\\INI\\MoreObjects\nEnd\n',
    );

    assert.deepStrictEqual(entry.initPaths, ['data/ini/object', 'data/ini/moreobjects']);
    assert.strictEqual(isLoadedByLegend('data/ini/object/a.ini', [entry]), true);
    assert.strictEqual(isLoadedByLegend('data/ini/moreobjects/b.ini', [entry]), true);
  });

  test('only the known unloaded .ini files and the .inc files nothing loaded includes are unloaded', () => {
    const includes = new Map<string, string[]>([
      ['data/ini/weapon.ini', []],
      ['data/ini/commandset.ini', ['data/ini/commandsetextra.inc']],
      ['data/ini/commandsetextra.inc', []],
      ['data/ini/mappedimages/aptimages/new.ini', []],
      ['data/ini/anynewfile.ini', []],
      ['maps/map mp a/map.ini', []],
      ['maps/map mp a/stray.inc', []],
      ['data/ini/default/subsystemlegend.ini', []],
      ['data/ini/optionregistry.ini', ['data/ini/options.inc']],
      ['data/ini/options.inc', []],
      ['data/ini/default/locomotor.ini', []],
      ['data/ini/stray.inc', []],
    ]);

    assert.deepStrictEqual(
      [...findUnloadedFiles(includes, legend)],
      ['data/ini/optionregistry.ini', 'data/ini/options.inc', 'data/ini/default/locomotor.ini', 'data/ini/stray.inc'],
    );
  });

  test('a legend that names a known unloaded file loads it', () => {
    const naming = readSubsystemLegend('LoadSubsystem TheLocomotorStore\n  InitFile = Data\\INI\\Default\\Locomotor.ini\nEnd\n');

    assert.deepStrictEqual([...findUnloadedFiles(new Map([['data/ini/default/locomotor.ini', []]]), naming)], []);
  });
});
