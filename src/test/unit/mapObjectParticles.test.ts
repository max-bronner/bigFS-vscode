import * as assert from 'assert';
import { createToolRegistry } from '../../core/toolRegistry';
import { resolveTemplateModel } from '../../features/map/objectModels';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import { readPlacedDraws } from '../../game/objects/placedObjectDraws';
import { createRtsCamera, getEye, getViewProjection } from '../../game/terrain/rtsCamera';
import { getFrustumPlanes } from '../../webview/map/frustum';
import { MAX_SHOWN_SYSTEMS, PARTICLE_REACH, selectShownParticles } from '../../webview/map/objectParticlePass';
import { isDrawnOverWater, type PlacedParticles } from '../../webview/map/objectPass';
import { loadSageIniSchema } from './loadSageIniSchema';
import { createShowcaseObjectSources } from './objectShowcase';

suite('Map object particles', () => {
  const schema = loadSageIniSchema();
  const read = (lines: string[]) => {
    const parsed = parseSageIni(lines, schema);

    return readPlacedDraws(parsed, parsed.blocks[0]);
  };

  test('a standing object plays its unconditioned states\' systems, of every draw module, and not its idle or conditioned ones', () => {
    const draws = read([
      'Object Forge',
      '  Draw = W3DModelDraw ModuleTag_Body',
      '    DefaultModelConditionState',
      '      Model = Forge',
      '      ParticleSysBone = B_CHIMNEY ForgeSmoke',
      '      ParticleSysBone = NONE ForgeGlow FollowBone:Yes',
      '    End',
      '    ModelConditionState = DAMAGED',
      '      Model = ForgeDamaged',
      '      ParticleSysBone = B_CHIMNEY ForgeFire',
      '    End',
      '    IdleAnimationState',
      '      ParticleSysBone = B_CHIMNEY ForgeSparks',
      '    End',
      '  End',
      '  Draw = W3DModelDraw ModuleTag_Lamp',
      '    ModelConditionState = NONE',
      '      ParticleSysBone = B_LAMP LampFlame',
      '    End',
      '  End',
      'End',
    ]);

    assert.deepStrictEqual(draws.particles, [
      { bone: 'B_CHIMNEY', system: 'ForgeSmoke', followsBone: false },
      { system: 'ForgeGlow', followsBone: true },
      { bone: 'B_LAMP', system: 'LampFlame', followsBone: false },
    ]);
  });

  test('an object without a model still plays its systems, and one with none lists none', () => {
    const emitter = read([
      'Object Emitter',
      '  Draw = W3DModelDraw ModuleTag_Body',
      '    DefaultModelConditionState',
      '      Model = None',
      '      ParticleSysBone = NONE Mist',
      '    End',
      '  End',
      'End',
    ]);

    assert.strictEqual(emitter.reason, 'the model is NONE');
    assert.deepStrictEqual(emitter.particles, [{ system: 'Mist', followsBone: false }]);
    assert.strictEqual(
      read(['Object Crate', '  Draw = W3DModelDraw M', '    DefaultModelConditionState', '      Model = Crate', '    End', '  End', 'End']).particles,
      undefined,
    );
  });

  suite('resolved through the host', () => {
    const showcase = createShowcaseObjectSources(schema, createToolRegistry());
    const definitions: Record<string, string[]> = {
      showchimney: [
        'Object ShowChimney',
        '  Draw = W3DModelDraw ModuleTag_Body',
        '    DefaultModelConditionState',
        '      Model = ShowTower',
        '      ParticleSysBone = roof Smoke',
        '      ParticleSysBone = NoSuchBone Sparks',
        '      ParticleSysBone = NONE Glow',
        '    End',
        '  End',
        'End',
      ],
      showmist: [
        'Object ShowMist',
        '  Draw = W3DModelDraw ModuleTag_Body',
        '    DefaultModelConditionState',
        '      Model = None',
        '      ParticleSysBone = NONE Mist',
        '    End',
        '  End',
        'End',
      ],
    };
    const sources = { ...showcase, readObject: async (name: string) => definitions[name.toLowerCase()] ?? showcase.readObject(name) };

    test('each system starts at its bone in the bind pose, matched without casing; a bone the body lacks, or NONE, at the origin', async () => {
      const resolved = await resolveTemplateModel('ShowChimney', sources);

      assert.deepStrictEqual(resolved.particles, [
        { system: 'Smoke', origin: [0, 0, 30] },
        { system: 'Sparks', origin: [0, 0, 0] },
        { system: 'Glow', origin: [0, 0, 0] },
      ]);
    });

    test('a template drawn as a marker still sends its systems, and one that plays none sends no list', async () => {
      const mist = await resolveTemplateModel('ShowMist', sources);

      assert.ok(mist.reason);
      assert.deepStrictEqual(mist.particles, [{ system: 'Mist', origin: [0, 0, 0] }]);
      assert.ok(!('particles' in (await resolveTemplateModel('ShowTower', sources))));
    });
  });

  suite('which systems run', () => {
    const camera = { ...createRtsCamera(), focus: [0, 0, 0] as Vec3, distance: 300, zoomTarget: 300 };
    const viewProjection = getViewProjection(camera, 16 / 9);
    const planes = getFrustumPlanes(viewProjection);
    const eye = getEye(camera) as Vec3;
    const at = (index: number, origin: Vec3): PlacedParticles => ({ index, system: 'Smoke', origin, turn: 0 });
    const never = () => false;

    test('only those in the view and within reach of the eye run, the nearest first', () => {
      const particles = [at(0, [40, 0, 0]), at(1, [0, 0, 0]), at(2, [0, -4000, 0]), at(3, [0, PARTICLE_REACH + 200, 0])];

      assert.deepStrictEqual(selectShownParticles(particles, eye, planes, never), [1, 0]);
    });

    test('past the most that run at once the farthest wait', () => {
      const particles = Array.from({ length: MAX_SHOWN_SYSTEMS + 10 }, (_, index) => at(index, [0, index * 5, 0]));
      const shown = selectShownParticles(particles, eye, planes, never);

      assert.strictEqual(shown.length, MAX_SHOWN_SYSTEMS);
      assert.deepStrictEqual(shown.slice(0, 3), [0, 1, 2]);
      assert.ok(!shown.includes(MAX_SHOWN_SYSTEMS + 9));
    });

    test('a running system just past the reach keeps running, and a new one there does not start', () => {
      const reach = 100;
      const edge = [at(0, [0, 0, 0])];
      const distance = Math.hypot(...eye);

      assert.deepStrictEqual(selectShownParticles(edge, eye, planes, never, distance - 5), []);
      assert.deepStrictEqual(selectShownParticles(edge, eye, planes, () => true, distance - 5), [0]);
      assert.deepStrictEqual(selectShownParticles(edge, eye, planes, () => true, reach), []);
    });
  });

  test('blended draws that write no depth go over the water; opaque and depth-writing ones under it', () => {
    assert.strictEqual(isDrawnOverWater({ blend: 'alpha', depthWrite: false }), true);
    assert.strictEqual(isDrawnOverWater({ blend: 'additive', depthWrite: false }), true);
    assert.strictEqual(isDrawnOverWater({ blend: 'alpha', depthWrite: true }), false);
    assert.strictEqual(isDrawnOverWater({ blend: 'opaque', depthWrite: false }), false);
  });
});
