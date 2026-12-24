import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { estimateEffectSeconds, findAbilityClipAt, listPhaseClips, pickAbilityPhases, planAbility } from '../../game/objects/abilityPlan';
import type { ParticleDef } from '../../formats/particles/particleDef';
import type { FxListDef } from '../../formats/particles/particleIni';
import type { AbilityPlanSources } from '../../game/objects/abilityPlan';
import { wearsNoModel } from '../../game/objects/drawStates';
import type { ObjectAbility } from '../../game/objects/objectAbilities';
import { readObjectScene } from '../../game/objects/objectScene';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const CASTER = [
  'Object TestCaster',
  '  Draw = W3DScriptedModelDraw ModuleTag_Draw',
  '    DefaultModelConditionState',
  '      Model = TC_SKN',
  '    End',
  '    IdleAnimationState',
  '      Animation',
  '        AnimationName = TC.Idle',
  '      End',
  '    End',
  '    AnimationState = SPECIAL_WEAPON_ONE',
  '      Animation',
  '        AnimationName = TC.Cast',
  '      End',
  '      FXEvent = Frame:15 Name:FX_TestCharge',
  '    End',
  '  End',
  'End',
];

const GROUP = [
  'Object TestGroup',
  '  Draw = W3DScriptedModelDraw ModuleTag_Draw',
  '    DefaultModelConditionState',
  '      Model = None',
  '    End',
  '    ModelConditionState = WORLD_BUILDER',
  '      Model = TG_MARK',
  '    End',
  '  End',
  'End',
];

const CONDITIONED = [
  'Object TestScaffold',
  '  Draw = W3DScriptedModelDraw ModuleTag_Draw',
  '    ModelConditionState = AWAITING_CONSTRUCTION',
  '      Model = TS_FRAME',
  '    End',
  '    ModelConditionState = DAMAGED',
  '      Model = None',
  '    End',
  '  End',
  'End',
];

const readScene = (lines: string[]) =>
  readObjectScene(parseSageIni(lines, schema), schema, () => true, () => false, lines)!;

const BLAST: ObjectAbility = {
  id: 'blast',
  title: 'Blast',
  name: 'Command_TestBlast',
  trigger: 'Its button',
  effects: [{ kind: 'fxList', name: 'FX_TestBlast', source: 'TriggerFX', place: 'target', delay: 2 }],
  phases: [{ conditions: ['SPECIAL_WEAPON_ONE'], start: 0 }],
  sounds: [],
  creates: [],
};

const SOURCES: AbilityPlanSources = {
  getClip: (name) => (/cast$/i.test(name) ? { seconds: 2, frameRate: 30 } : undefined),
  findSystem: () => undefined,
  findFxList: () => undefined,
};

suite('Ability plan', () => {
  test('a phase plays the state its own condition picks, with that state clip', () => {
    const scene = readScene(CASTER);
    const [phase] = pickAbilityPhases(BLAST, scene, 'ModuleTag_Draw', [], 'TC.Idle');

    assert.strictEqual(phase.clip, 'TC.Cast');
    assert.deepStrictEqual(phase.conditions, ['SPECIAL_WEAPON_ONE']);
    assert.deepStrictEqual(listPhaseClips([phase]), ['TC.Cast']);
  });

  test('an open phase lasts one pass of its clip, and its FXEvent fires on its frame', () => {
    const scene = readScene(CASTER);
    const plan = planAbility(BLAST, pickAbilityPhases(BLAST, scene, 'ModuleTag_Draw', [], 'TC.Idle'), SOURCES);

    assert.strictEqual(plan.phases[0].end, 2);
    const charge = plan.effects.find((effect) => effect.name === 'FX_TestCharge');
    const blast = plan.effects.find((effect) => effect.name === 'FX_TestBlast');

    assert.strictEqual(charge?.delay, 0.5);
    assert.deepStrictEqual(blast?.offset, [100, 0, 0]);
    assert.strictEqual(plan.settled, 2);
  });

  test('the body plays the phase clip during it and the shown clip after it', () => {
    const scene = readScene(CASTER);
    const plan = planAbility(BLAST, pickAbilityPhases(BLAST, scene, 'ModuleTag_Draw', [], 'TC.Idle'), SOURCES);

    assert.deepStrictEqual(findAbilityClipAt(plan.phases, 1, 'TC.Idle'), { name: 'TC.Cast', startsAt: 0, playsOnce: false });
    assert.deepStrictEqual(findAbilityClipAt(plan.phases, 3, 'TC.Idle'), { name: 'TC.Idle', startsAt: 2, playsOnce: false });
  });
});

suite('Draw modules that wear no model', () => {
  test('a module whose picked state names None draws nothing; its world builder mark is not drawn', () => {
    const scene = readScene(GROUP);

    assert.strictEqual(wearsNoModel(scene, 'ModuleTag_Draw', []), true);
    assert.strictEqual(wearsNoModel(scene, 'ModuleTag_Draw', ['world_builder']), false);
  });

  test('a module no state matches wears its first model state, drawn unless that names None', () => {
    const scene = readScene(CONDITIONED);

    assert.strictEqual(wearsNoModel(scene, 'ModuleTag_Draw', []), false);
    assert.strictEqual(wearsNoModel(scene, 'ModuleTag_Draw', ['damaged']), true);
    assert.strictEqual(wearsNoModel(readScene(CONDITIONED.map((line) => line.replace('TS_FRAME', 'None'))), 'ModuleTag_Draw', []), true);
  });

  test("an FX list's estimate counts a nugget's delay as the game converts it", () => {
    const sources = {
      findSystem: (name: string) =>
        name === 'TestPuff'
          ? ({ initialDelay: { low: 0, high: 0 }, systemLifetime: 30, lifetime: { low: 30, high: 30 } } as ParticleDef)
          : undefined,
      findFxList: () =>
        ({ nuggets: [{ system: 'TestPuff', initialDelay: { low: 3000, high: 3000 } }], effects: [] }) as unknown as FxListDef,
    } as unknown as AbilityPlanSources;

    assert.strictEqual(estimateEffectSeconds(sources, { kind: 'fxList', name: 'FX_Test' }), 75 / 30);
  });

  test("an FX list's estimate takes a nugget's SystemLife and the lists it runs at a bone", () => {
    const puff = { initialDelay: { low: 0, high: 0 }, systemLifetime: 30, lifetime: { low: 30, high: 30 } } as ParticleDef;
    const lists: Record<string, unknown> = {
      FX_Outer: { nuggets: [], effects: [{ fxList: 'FX_Inner' }] },
      FX_Inner: { nuggets: [{ system: 'TestPuff', initialDelay: { low: 0, high: 0 }, systemLife: 90 }], effects: [] },
    };
    const sources = {
      findSystem: (name: string) => (name === 'TestPuff' ? puff : undefined),
      findFxList: (name: string) => lists[name] as FxListDef | undefined,
    } as unknown as AbilityPlanSources;

    assert.strictEqual(estimateEffectSeconds(sources, { kind: 'fxList', name: 'FX_Outer' }), 120 / 30);
  });
});
