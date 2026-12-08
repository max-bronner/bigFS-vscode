import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { readTopBlocks } from '../../game/objects/cahSystem';
import { readObjectUnitProfile, toRetailFrames, toWholeFrames } from '../../game/objects/unitProfile';
import type { UnitProfileSources } from '../../game/objects/unitProfile';
import { loadSageIniSchema } from './loadSageIniSchema';

const OBJECT = [
  'Object TestArcher',
  '  WeaponSet',
  '    Conditions = PLAYER_UPGRADE',
  '    Weapon = PRIMARY TestUpgradedBow',
  '  End',
  '  WeaponSet',
  '    Conditions = None',
  '    Weapon = SECONDARY TestKnife',
  '    Weapon = PRIMARY TestBow',
  '  End',
  '  LocomotorSet',
  '    Locomotor = TestPanicLocomotor',
  '    Condition = SET_PANIC',
  '    Speed = 90',
  '  End',
  '  LocomotorSet',
  '    Locomotor = TestLocomotor',
  '    Condition = SET_NORMAL',
  '    Speed = TEST_SPEED',
  '  End',
  '  Geometry = BOX',
  '  GeometryMajorRadius = 30',
  '  GeometryMinorRadius = 40',
  'End',
];

const DEFINITIONS = [
  'Locomotor TestStill',
  '  TurnTime = 1000',
  'End',
  'Locomotor TestLocomotor',
  '  Surfaces = GROUND',
  '  TurnTime = 500',
  '  TurnThreshold = 30',
  '  CloseEnoughDist = 12',
  'End',
  'Weapon TestBow',
  '  AttackRange = #SUBTRACT( TEST_RANGE 50 )',
  '  PreAttackDelay = 1001',
  '  DelayBetweenShots = 5',
  '  FiringDuration = Min:250 Max:350',
  '  PreAttackType = PER_POSITION',
  '  ClipSize = 1',
  '  ClipReloadTime = Min:1450 Max:TEST_RELOAD',
  '  AcceptableAimDelta = 90',
  '  WeaponSpeed = 300',
  '  ScaleWeaponSpeed = Yes',
  '  FireFX = FX_TestBowFire',
  '  ProjectileNugget',
  '    ProjectileTemplateName = TestFireArrow',
  '    WarheadTemplateName = TestFireWarhead',
  '    RequiredUpgradeNames = Upgrade_TestFire',
  '  End',
  '  ProjectileNugget',
  '    ProjectileTemplateName = TestArrow',
  '    WarheadTemplateName = TestWarhead',
  '  End',
  'End',
  'Weapon TestWarhead',
  '  FireFX = FX_TestImpact',
  'End',
];

const ARROW = [
  'Object TestArrow',
  '  Behavior = BezierProjectileBehavior ModuleTag_Arc',
  '    FirstHeight = 9',
  '    FirstPercentIndent = 20%',
  '    SecondPercentIndent = 90%',
  '    GroundHitFX = FX_TestArrowLands',
  '  End',
  'End',
];

const createSources = (): UnitProfileSources => {
  const schema = loadSageIniSchema();
  const definitions = parseSageIni(DEFINITIONS, schema);

  return {
    readDefinition: async (keyword, name) =>
      readTopBlocks(definitions, keyword).find((block) => block.values[0]?.toLowerCase() === name.toLowerCase()),
    readObject: async (name) => (name === 'TestArrow' ? parseSageIni(ARROW, schema) : undefined),
    resolveMacro: (name) => ({ TEST_SPEED: '45', TEST_RANGE: '250', TEST_RELOAD: '#ADD( 2500 50 )' })[name],
  };
};

suite('Unit profile', () => {
  test('reads the normal locomotor set: its speed through a macro, a full turn in its turn time', async () => {
    const profile = await readObjectUnitProfile(parseSageIni(OBJECT, loadSageIniSchema()), createSources());

    assert.strictEqual(profile.locomotion?.speed, 45);
    assert.ok(Math.abs(profile.locomotion!.turnRate - (2 * Math.PI) / 0.6) < 1e-9);
    assert.strictEqual(profile.radius, 50);
    assert.ok(Math.abs(profile.locomotion!.turnThreshold - Math.PI / 6) < 1e-9);
    assert.strictEqual(profile.locomotion!.arrivalDistance, 12);
  });

  test('a negative speed stands still and keeps the turn; an unwritten threshold and distance take the defaults', async () => {
    const object = ['Object TestStatue', '  LocomotorSet', '    Locomotor = TestStill', '    Condition = SET_NORMAL', '    Speed = -5', '  End', 'End'];
    const { locomotion } = await readObjectUnitProfile(parseSageIni(object, loadSageIniSchema()), createSources());

    assert.strictEqual(locomotion?.speed, 0);
    assert.ok(Math.abs(locomotion.turnRate - 2 * Math.PI) < 1e-9);
    assert.ok(Math.abs(locomotion.turnThreshold - (15 * Math.PI) / 180) < 1e-9);
    assert.strictEqual(locomotion.arrivalDistance, 1);
  });

  test('reads the unconditioned set primary weapon, its timing in seconds and the projectile no upgrade is needed for', async () => {
    const { weapon } = await readObjectUnitProfile(parseSageIni(OBJECT, loadSageIniSchema()), createSources());

    assert.strictEqual(weapon?.name, 'TestBow');
    assert.strictEqual(weapon.slot, 0);
    assert.strictEqual(weapon.range, 200);
    assert.strictEqual(weapon.preAttackDelay, 1.2, '1001 ms rounds up to six 200 ms frames');
    assert.strictEqual(weapon.delayBetweenShots, 0.2, '5 ms is one whole frame');
    assert.strictEqual(weapon.firingDuration, 0.4, 'each end rounds up before the middle is taken');
    assert.strictEqual(weapon.preAttackType, 'PER_POSITION');
    assert.ok(Math.abs(weapon.clipReloadTime - 1.8) < 1e-9);
    assert.strictEqual(weapon.aimDelta, Math.PI / 2);
    assert.strictEqual(weapon.scalesWeaponSpeed, true);
    assert.strictEqual(weapon.fireFx, 'FX_TestBowFire');
    assert.strictEqual(weapon.projectile?.template, 'TestArrow');
    assert.strictEqual(weapon.projectile.detonationFx, 'FX_TestImpact');
    assert.strictEqual(weapon.projectile.groundHitFx, 'FX_TestArrowLands');
    assert.strictEqual(weapon.projectile.arc.firstHeight, 9);
    assert.strictEqual(weapon.projectile.arc.firstPercentIndent, 0.2);
    assert.strictEqual(weapon.projectile.arc.secondHeight, 0);
  });

  test('durations round up to whole retail frames, none staying none', () => {
    assert.deepStrictEqual([0, -50, 1, 200, 201, 1000].map(toRetailFrames), [0, 0, 1, 1, 2, 5]);
  });

  test('turn times round up to whole retail frames, at least one', () => {
    assert.ok(Math.abs(toWholeFrames(500) - 0.6) < 1e-9);
    assert.strictEqual(toWholeFrames(1), 0.2);
  });

  test('sources that throw and macros that name each other leave what could be read', async () => {
    const sources: UnitProfileSources = {
      ...createSources(),
      readObject: () => {
        throw new Error('unreadable');
      },
      resolveMacro: (name) => {
        if (name === 'TEST_RANGE') {
          throw new Error('unreadable');
        }
        return ({ TEST_SPEED: 'TEST_LOOP', TEST_LOOP: 'TEST_SPEED', TEST_RELOAD: '#ADD( TEST_RELOAD 1 )' })[name];
      },
    };
    const definitions = createSources();

    sources.readDefinition = (keyword, name) => (/warhead/i.test(name) ? Promise.reject(new Error('unreadable')) : definitions.readDefinition(keyword, name));

    const profile = await readObjectUnitProfile(parseSageIni(OBJECT, loadSageIniSchema()), sources);

    assert.strictEqual(profile.locomotion, undefined, 'a speed whose macros loop is no speed');
    assert.strictEqual(profile.weapon?.name, 'TestBow');
    assert.strictEqual(profile.weapon.range, 0);
    assert.strictEqual(profile.weapon.projectile?.template, 'TestArrow');
    assert.strictEqual(profile.weapon.projectile.detonationFx, undefined);
    assert.strictEqual(profile.weapon.projectile.arc.secondPercentIndent, 1);
  });

  test('an object with no locomotor or weapon has neither', async () => {
    const profile = await readObjectUnitProfile(parseSageIni(['Object TestRock', 'End'], loadSageIniSchema()), createSources());

    assert.strictEqual(profile.locomotion, undefined);
    assert.strictEqual(profile.weapon, undefined);
  });
});
