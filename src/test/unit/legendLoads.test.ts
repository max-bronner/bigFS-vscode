import * as assert from 'assert';
import { findLoadingFolder, readLegendLoads } from '../../game/install/legendLoads';

const LEGEND = [
  'LoadSubsystem TheWeaponStore',
  '  Loader = INI',
  '  InitFile = Data\\INI\\Weapon.ini',
  '  IncludePathCinematics = Data\\INI\\Object\\Cinematic\\',
  'End',
  'LoadSubsystem TheThingFactory',
  '  InitFile = Data\\INI\\Default\\Object.ini',
  '  InitPath = Data\\INI\\Object',
  '  ExcludePath = Data\\INI\\Object\\Cinematic\\CinematicWeapon.ini ; loaded with the weapons',
  '  ;InitPath = Data\\INI\\Object\\Debug',
  'End',
  'LoadSubsystem TheTestStore',
  '  InitPath Data/INI/Test',
  'End',
].join('\r\n');

suite('legendLoads', () => {
  test('reads every file, folder and exclusion the legend loads', () => {
    const loads = readLegendLoads(LEGEND);

    assert.deepStrictEqual(
      [[...loads.initFiles], loads.initPaths, loads.excludePaths],
      [['data/ini/weapon.ini', 'data/ini/default/object.ini'], ['data/ini/object', 'data/ini/test'], ['data/ini/object/cinematic/cinematicweapon.ini']],
    );
  });

  test('finds the folder a file loads with, none for a file loaded by name, an include or an exclusion', () => {
    const loads = readLegendLoads(LEGEND);

    assert.deepStrictEqual(
      [
        'data/ini/object/men/unit.ini',
        'Data/INI/Test/a.ini',
        'data/ini/weapon.ini',
        'data/ini/object/men/unit.inc',
        'data/ini/object/cinematic/cinematicweapon.ini',
      ].map((path) => findLoadingFolder(path, loads)),
      ['data/ini/object', 'data/ini/test', undefined, undefined, undefined],
    );
  });
});
