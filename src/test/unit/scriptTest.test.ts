import * as assert from 'node:assert';
import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import { createTestOverrides, toSignature } from '../../game/scriptTest/testOverrides';
import { createTestRun, isFullySimulated, type TestOptions, type TestRecord } from '../../game/scriptTest/testRun';
import { createTestWorld, findUnit, isInPolygon, type TestSource } from '../../game/scriptTest/testWorld';

const call = (name: string, ...parameters: (string | number)[]): MapScriptCall => ({ name, parameters: parameters.map(String) });

type Script = Extract<MapScriptNode, { kind: 'script' }>;

const script = (name: string, parts: Partial<Script> & { when?: MapScriptCall[]; then?: MapScriptCall[] } = {}): Script => {
  const { when, then, ...rest } = parts;

  return {
    kind: 'script',
    name,
    comment: '',
    active: true,
    activeAt: 0,
    oneShot: false,
    difficulties: ['easy', 'normal', 'hard'],
    subroutine: false,
    conditions: [when ?? [call('CONDITION_TRUE')]],
    actions: then ?? [],
    actionsFalse: [],
    ...rest,
  };
};

const folder = (name: string, children: MapScriptNode[], parts: { active?: boolean; subroutine?: boolean } = {}): MapScriptNode => ({
  kind: 'group',
  name,
  active: parts.active ?? true,
  activeAt: 0,
  subroutine: parts.subroutine ?? false,
  children,
});

const entries = (values: Record<string, string | number>) => Object.entries(values).map(([key, value]) => ({ key, value: { value } }));

const object = (template: string, x: number, y: number, values: Record<string, string | number>) => ({ template, x, y, properties: entries(values) });

const source: TestSource = {
  sides: [entries({ playerName: '' }), entries({ playerName: 'Anna', playerEnemies: 'Ben' }), entries({ playerName: 'Ben', playerEnemies: 'Anna' })],
  teams: [
    entries({ teamName: 'Riders', teamOwner: 'Anna', teamUnitType1: 'SynthRider', teamUnitMaxCount1: 3, teamReinforcementOrigin: 'Gate', teamOnCreateScript: 'Greet' }),
    entries({ teamName: 'Guards', teamOwner: 'Ben' }),
  ],
  objects: [
    object('SynthHero', 0, 0, { objectName: 'Hero', originalOwner: 'Anna/teamAnna' }),
    object('SynthGuard', 500, 0, { originalOwner: 'Ben/Guards' }),
    object('SynthTree', 10, 10, { originalOwner: '/team' }),
    object('*Waypoints/Waypoint', 100, 0, { waypointName: 'Gate', waypointID: 1, waypointPathLabel1: 'Road' }),
    object('*Waypoints/Waypoint', 200, 0, { waypointName: 'End', waypointID: 2, waypointPathLabel1: 'Road' }),
  ],
  triggerAreas: [{ name: 'Yard', points: [[50, -50], [150, -50], [150, 50], [50, 50]] }],
  waypointLinks: [{ from: 1, to: 2 }],
};

const options: TestOptions = { difficulty: 'normal', player: 1 };

const start = (scripts: MapScriptNode[], overrides = createTestOverrides(), chosen: TestOptions = options) =>
  createTestRun({ lists: [[], scripts, []], source }, chosen, overrides);

const ran = (records: TestRecord[]): string[] => records.flatMap((record) => (record.kind === 'script' ? [record.name] : []));

const stepMany = (run: ReturnType<typeof start>, frames: number): TestRecord[] => {
  for (let at = 0; at < frames; at++) {
    run.step();
  }
  return run.takeRecords();
};

const flag = (run: ReturnType<typeof start>, name: string): number | undefined => run.listVariables().find((variable) => variable.name === name)?.value;

suite('script test run', () => {
  test('reads owned and named objects as units and leaves scenery out', () => {
    const world = createTestWorld(source);

    assert.deepStrictEqual(world.units.map((unit) => unit.template), ['SynthHero', 'SynthGuard']);
    assert.strictEqual(findUnit(world, 'Anna/Hero')?.template, 'SynthHero');
    assert.ok(isInPolygon(100, 0, source.triggerAreas[0].points));
    assert.ok(!isInPolygon(200, 0, source.triggerAreas[0].points));
  });

  test('runs a once script once, and a timer after its time', () => {
    const run = start([
      script('Begin', { oneShot: true, then: [call('SET_TIMER', 'Wait', 10)] }),
      script('Later', { oneShot: true, when: [call('TIMER_EXPIRED', 'Wait')], then: [call('SET_FLAG', 'Done', 1)] }),
    ]);

    assert.deepStrictEqual(ran(stepMany(run, 9)), ['Begin']);
    assert.deepStrictEqual(ran(stepMany(run, 3)), ['Later']);
    assert.strictEqual(flag(run, 'Done'), 1);
    assert.deepStrictEqual(run.getStatus('1/1')?.off, { kind: 'ran' });
  });

  test('counts, enables, disables and calls subroutines', () => {
    const run = start([
      script('Count', { then: [call('INCREMENT_COUNTER', 2, 'Waves'), call('CALL_SUBROUTINE', 'Check')] }),
      script('Check', { subroutine: true, when: [call('COUNTER', 'Waves', 3, 4)], then: [call('DISABLE_SCRIPT', 'Count'), call('ENABLE_SCRIPT', 'Sleeping')] }),
      script('Sleeping', { active: false, oneShot: true, then: [call('SET_FLAG', 'Awake', 1)] }),
    ]);
    const records = stepMany(run, 5);

    assert.deepStrictEqual(ran(records), ['Count', 'Count', 'Check', 'Sleeping']);
    assert.strictEqual(flag(run, 'Waves'), 4);
    assert.deepStrictEqual(run.getStatus('1/0')?.off, { kind: 'action', by: 'Check' });
  });

  test('follows folders, difficulty and the else actions', () => {
    const run = start([
      folder('Off', [script('Hidden', { then: [call('SET_FLAG', 'A', 1)] })], { active: false }),
      script('HardOnly', { difficulties: ['hard'], then: [call('SET_FLAG', 'B', 1)] }),
      script('Else', { when: [call('CONDITION_FALSE')], oneShot: true, actionsFalse: [call('SET_FLAG', 'C', 1)] }),
      script('Never', { when: [call('CONDITION_FALSE')], oneShot: true }),
    ]);

    assert.deepStrictEqual(ran(stepMany(run, 3)), ['Else']);
    assert.ok(run.getStatus('1/3')?.isOn);
    assert.deepStrictEqual(run.explain('1/0/0')?.groups, [{ name: 'Off', isOn: false, isSubroutine: false }]);
    assert.strictEqual(run.explain('1/1')?.isForDifficulty, false);
  });

  test('spawns, moves, sees areas and deaths', () => {
    const run = start([
      script('Send', { oneShot: true, then: [call('CREATE_REINFORCEMENT_TEAM', 'Riders', 'End')] }),
      script('Greet', { subroutine: true, then: [call('SET_FLAG', 'Greeted', 1)] }),
      script('Arrived', { oneShot: true, when: [call('TEAM_ENTERED_AREA_PARTIALLY', 'Riders', 'Yard')], then: [call('SET_FLAG', 'Arrived', 1)] }),
      script('Lost', { oneShot: true, when: [call('TEAM_DESTROYED', 'Riders')], then: [call('SET_FLAG', 'Lost', 1)] }),
      script('Walk', { oneShot: true, then: [call('NAMED_FOLLOW_WAYPOINTS', 'Hero', 'Road')] }),
    ]);

    stepMany(run, 1);
    assert.strictEqual(run.world.units.filter((unit) => unit.team === 'Anna/Riders').length, 3);
    stepMany(run, 1);
    assert.strictEqual(flag(run, 'Greeted'), 1);
    stepMany(run, 25);
    assert.strictEqual(findUnit(run.world, 'Hero')?.x, 200);
    run.world.units.filter((unit) => unit.team === 'Anna/Riders').forEach((unit) => run.killUnit(unit.id));
    stepMany(run, 1);
    assert.strictEqual(flag(run, 'Lost'), 1);
  });

  test('notices a named unit dying and a unit entering an area', () => {
    const run = start([
      script('Entered', { oneShot: true, when: [call('NAMED_ENTERED_AREA', 'Hero', 'Yard')] }),
      script('Dead', { oneShot: true, when: [call('NAMED_DESTROYED', 'Hero')] }),
    ]);

    assert.deepStrictEqual(ran(stepMany(run, 1)), []);
    run.moveUnit(1, 100, 0);
    assert.deepStrictEqual(ran(stepMany(run, 15)), ['Entered']);
    run.killUnit(1);
    assert.deepStrictEqual(ran(stepMany(run, 1)), ['Dead']);
  });

  test('takes an unsupported condition as false until switched, and keeps the switch over a restart', () => {
    const unsupported = call('HAS_FINISHED_AUDIO', 'Horn');
    const overrides = createTestOverrides();
    const scripts = [
      script('One', { oneShot: true, when: [unsupported] }),
      script('Two', { oneShot: true, when: [unsupported] }),
      script('Plain', { oneShot: true, when: [call('FLAG', 'Never', 1)] }),
    ];
    const run = start(scripts, overrides);

    assert.deepStrictEqual(ran(stepMany(run, 2)), []);
    assert.deepStrictEqual(overrides.list(), []);
    overrides.set({ slot: 1, name: 'One' }, toSignature(unsupported), 'true', false, false);
    assert.deepStrictEqual(ran(stepMany(run, 1)), ['One']);
    assert.strictEqual(run.listConditions('1/1')[0].holds, false);
    overrides.set({ slot: 1, name: 'One' }, toSignature(unsupported), 'true', true, false);
    assert.strictEqual(run.listConditions('1/1')[0].isShared, true);
    overrides.set({ slot: 1, name: 'Plain' }, toSignature(call('FLAG', 'Never', 1)), 'true', false, true);

    const again = start(scripts, overrides);
    const records = stepMany(again, 1);

    assert.deepStrictEqual(ran(records), ['One', 'Two', 'Plain']);
    assert.ok(records.every((record) => record.kind === 'script' && record.conditions[0].isForced));
    overrides.clear();
    assert.deepStrictEqual(ran(stepMany(start(scripts, overrides), 1)), []);
  });

  test('lets a script stand on auto against a switch for all', () => {
    const overrides = createTestOverrides();
    const one = { slot: 1, name: 'One' };

    overrides.set(one, 'FLAG(A|1)', 'true', true, true);
    overrides.set(one, 'FLAG(A|1)', 'auto', false, true);
    assert.strictEqual(overrides.get(one, 'FLAG(A|1)', true), 'auto');
    assert.strictEqual(overrides.get({ slot: 2, name: 'Two' }, 'FLAG(A|1)', true), 'true');
    assert.strictEqual(overrides.list().length, 2);
  });

  test('marks unsupported actions skipped and failed ones with why', () => {
    const scripts = [script('Speak', { oneShot: true, then: [call('ENABLE_HOUSE_COLOR', 0), call('NAMED_KILL', 'Nobody')] })];
    const record = stepMany(start(scripts), 1)[0];

    assert.ok(record.kind === 'script');
    assert.deepStrictEqual(record.actions.map((action) => action.status), ['skipped', 'failed']);
    assert.ok(!isFullySimulated(scripts[0]));
  });

  test('runs a script at once on demand and ends scripts calling each other', () => {
    const run = start([
      script('Loop', { subroutine: true, then: [call('CALL_SUBROUTINE', 'Loop')] }),
      script('Gated', { when: [call('CONDITION_FALSE')], then: [call('CALL_SUBROUTINE', 'Loop')] }),
    ]);

    run.runNow('1/1');
    assert.ok(run.takeRecords().length < 40);
  });

  test('sets variables by hand and expires a timer', () => {
    const run = start([script('Waits', { oneShot: true, when: [call('TIMER_EXPIRED', 'Long')] })]);

    run.setVariable('timer', 'Anna/Long', 0);
    assert.deepStrictEqual(ran(stepMany(run, 1)), ['Waits']);
  });
});

suite('script test run, presentation and by hand', () => {
  const actionsOf = (records: TestRecord[], name: string) => records.flatMap((record) => (record.kind === 'script' && record.name === name ? record.actions : []));

  test('records messages, sounds, objectives, the camera and the end of the mission', () => {
    const run = start([
      script('Show', {
        oneShot: true,
        then: [
          call('SHOW_MILITARY_CAPTION', 'SCRIPT:Hello', 3),
          call('PLAY_SOUND_EFFECT', 'SynthHorn'),
          call('SHOW_MISSION_OBJECTIVE', 1),
          call('MARK_MISSION_OBJECTIVE_COMPLETED', 1),
          call('SETUP_CAMERA', 'End', 0, 0, 'Gate'),
          call('TEAM_HUNT', 'Ben/Guards'),
          call('VICTORY'),
        ],
      }),
    ]);
    const actions = actionsOf(stepMany(run, 1), 'Show');

    assert.deepStrictEqual(actions.map((action) => action.status), ['done', 'done', 'done', 'done', 'done', 'noted', 'done']);
    assert.deepStrictEqual(actions[1].effect, { kind: 'sound', name: 'SynthHorn' });
    assert.deepStrictEqual(run.getPresentation().objectives.get(1), 'done');
    assert.deepStrictEqual(run.getPresentation().camera, { x: 200, y: 0 });
    assert.strictEqual(run.getPresentation().outcome, 'victory');
  });

  test('takes a sound to have finished a while after it was played', () => {
    const run = start([
      script('Play', { oneShot: true, then: [call('PLAY_SOUND_EFFECT', 'SynthHorn')] }),
      script('Heard', { oneShot: true, when: [call('HAS_FINISHED_AUDIO', 'SynthHorn')], then: [call('SET_FLAG', 'Heard', 1)] }),
    ]);

    stepMany(run, 10);
    assert.ok(!flag(run, 'Heard'));
    stepMany(run, 10);
    assert.strictEqual(flag(run, 'Heard'), 1);
  });

  test('answers attacked, seen and health by what you mark on a unit', () => {
    const run = start([
      script('Hit', { oneShot: true, when: [call('NAMED_ATTACKED_BY_PLAYER', 'Hero', 'Ben')], then: [call('SET_FLAG', 'Hit', 1)] }),
      script('Seen', { oneShot: true, when: [call('NAMED_DISCOVERED', 'Hero', 'Ben')], then: [call('SET_FLAG', 'Seen', 1)] }),
      script('Hurt', { oneShot: true, when: [call('UNIT_HEALTH', 'Hero', 0, 50)], then: [call('SET_FLAG', 'Hurt', 1)] }),
    ]);
    const hero = findUnit(run.world, 'Hero')!;

    stepMany(run, 2);
    assert.deepStrictEqual([flag(run, 'Hit'), flag(run, 'Seen'), flag(run, 'Hurt')], [undefined, undefined, undefined]);
    run.mark(hero.id, 'attacked', 'Ben');
    run.mark(hero.id, 'seen', 'Ben');
    run.setHealth(hero.id, 20);
    stepMany(run, 1);
    assert.deepStrictEqual([flag(run, 'Hit'), flag(run, 'Seen'), flag(run, 'Hurt')], [1, 1, 1]);
  });
});
