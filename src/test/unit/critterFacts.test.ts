import * as assert from 'assert';
import { readCritterTemplate, readCritterTemplates } from '../../features/map/critterFacts';
import { DEFAULT_ANIMAL_WANDER } from '../../game/objects/animalWander';

const MACROS: Record<string, string> = { TEST_CRITTER_KINDOF: 'INERT SALT_LICK', TEST_RANGE: '75' };
const findMacro = (name: string) => MACROS[name];

const WALKER = [
  'Object TestGrazer',
  '  KindOf = CAN_SEE_THROUGH_STRUCTURE',
  '  Behavior = AnimalAIUpdate ModuleTagWander',
  '    FleeRange = TEST_RANGE ; how close enemies come',
  '    WanderPercentage = 7 ;percentage of the time',
  '    MaxWanderDistance = 60 ;40 ; a value kept from before',
  '    UpdateTimer = 10000 ; temp disable  12',
  '  End',
  '  LocomotorSet',
  '    Locomotor = TestWalkLocomotor',
  '    Condition = SET_NORMAL',
  '    Speed = 20',
  '  End',
  '  LocomotorSet',
  '    Locomotor = TestRunLocomotor',
  '    Condition = SET_PANIC',
  '    Speed = 45',
  '  End',
  '  GeometryMajorRadius = 6',
  'End',
];

suite('Critter facts', () => {
  test('reads an AnimalAIUpdate as written, comments and macros read through, the rest at their defaults', () => {
    const critter = readCritterTemplate('TestGrazer', WALKER, findMacro);

    assert.deepStrictEqual(critter, {
      template: 'TestGrazer',
      radius: 6,
      wander: {
        ...DEFAULT_ANIMAL_WANDER,
        fleeRange: 75,
        wanderPercentage: 7,
        maxWanderDistance: 60,
        updateTimer: 10000,
      },
      panicSpeed: 45,
    });
  });

  test('a macro in KindOf naming SALT_LICK makes a salt lick, and an emitter keeps every FX list and its rest', () => {
    const lick = readCritterTemplate('TestLick', ['Object TestLick', '  KindOf = TEST_CRITTER_KINDOF', 'End'], findMacro);

    assert.deepStrictEqual(lick, { template: 'TestLick', radius: 0, isSaltLick: true });

    const emitter = readCritterTemplate(
      'TestEmitter',
      [
        'Object TestEmitter',
        '  Behavior = CritterEmitterUpdate ModuleTag_Test',
        '    FX = FX_TestBirdsA',
        '    FX = FX_TestBirdsB None',
        '    ReloadTime = 20000',
        '  End',
        '  GeometryMajorRadius = 30',
        'End',
      ],
      findMacro,
    );

    assert.deepStrictEqual(emitter, {
      template: 'TestEmitter',
      radius: 30,
      emitter: { fx: ['FX_TestBirdsA', 'FX_TestBirdsB'], reloadSeconds: 20 },
    });
  });

  test('a template that neither wanders, emits nor attracts does not live', async () => {
    assert.strictEqual(readCritterTemplate('TestRock', ['Object TestRock', '  KindOf = IMMOBILE', 'End'], findMacro), undefined);

    const read = await readCritterTemplates(['TestGrazer', 'TestRock', '*Waypoints/Waypoint', 'TestMissing', 'TestGrazer'], {
      readObject: async (name) => (name === 'TestGrazer' ? WALKER : name === 'TestRock' ? ['Object TestRock', 'End'] : undefined),
      findMacro,
    });

    assert.deepStrictEqual(read.map((critter) => critter.template), ['TestGrazer']);
  });
});
