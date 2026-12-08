import * as assert from 'assert';
import { isSnowyMap } from '../../features/map/objectModels';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { DictValue } from '../../formats/map/mapFile';
import { bakeStaticModel } from '../../formats/w3d/bakeStaticModel';
import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import { DEFAULT_SURFACE } from '../../formats/w3d/w3dMaterialTypes';
import type { ModelScene, SceneMesh, SceneSkeleton } from '../../formats/w3d/w3dScene';
import { IDENTITY_UV_TRANSFORM, UV_MAPPER, parseUvMapper, type W3dUvMapper } from '../../formats/w3d/w3dUvMapper';
import { readPlacedDraws } from '../../game/objects/placedObjectDraws';
import {
  BONE_FLOATS,
  GENERALS_BREEZE,
  MAX_POSED_BONES,
  SWAY_TYPES,
  createIdleRig,
  getIdleFrame,
  getIdleReach,
  getStartFrame,
  getSurfaceUvTransforms,
  getSwayOffsets,
  getSwayType,
  listMovingBones,
  writeBonePalette,
} from '../../game/terrain/ambientMotion';
import { AMBIENT_SHADOW_SECONDS, createRedrawGate, planClockRedraw } from '../../webview/map/redrawGate';
import { loadSageIniSchema } from './loadSageIniSchema';

const near = (actual: number, expected: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-5, `${message ?? ''} ${actual} != ${expected}`);

suite('Map ambient motion', () => {
  suite('the breeze', () => {
    test('an entry is where a point one unit above the trunk base moves: (sin dir, cos dir) * sin angle, and cos angle - 1', () => {
      const breeze = { direction: 0, intensity: 0.2, lean: 0.1, period: 4, randomness: 0 };
      const start = getSwayOffsets(breeze, 0);

      for (let slot = 1; slot <= SWAY_TYPES; slot++) {
        near(start[slot * 3], 0, `x of ${slot}`);
        near(start[slot * 3 + 1], Math.sin(0.3), `y of ${slot}`);
        near(start[slot * 3 + 2], Math.cos(0.3) - 1, `z of ${slot}`);
      }
      near(getSwayOffsets(breeze, 2)[4], Math.sin(-0.1));
      const across = getSwayOffsets({ ...breeze, direction: Math.PI / 2 }, 0);

      near(across[3], Math.sin(0.3));
      near(across[4], 0);
    });

    test('slot 0 is still, the table repeats after a period, and a bad clock or period moves nothing', () => {
      const breeze = { ...GENERALS_BREEZE, randomness: 0, period: 2.5 };

      for (const t of [0, 1.3, 99]) {
        assert.deepStrictEqual([...getSwayOffsets(GENERALS_BREEZE, t).slice(0, 3)], [0, 0, 0]);
      }
      getSwayOffsets(breeze, 0).forEach((value, at) => near(getSwayOffsets(breeze, 2.5)[at], value, `[${at}]`));
      for (const t of [Number.NaN, Infinity]) {
        assert.ok(getSwayOffsets(GENERALS_BREEZE, t).every((value) => value === 0));
      }
      assert.ok(getSwayOffsets({ ...GENERALS_BREEZE, period: 0 }, 1).every((value) => value === 0));
    });

    test('randomness spreads the ten types apart, and the swing stays a few degrees', () => {
      const table = getSwayOffsets(GENERALS_BREEZE, 1.7);
      const ys = Array.from({ length: SWAY_TYPES }, (_, kind) => table[(kind + 1) * 3 + 1]);

      assert.ok(new Set(ys.map((y) => y.toFixed(6))).size >= 9, `${ys}`);
      assert.ok(table.every((value) => Math.abs(value) < 0.2));
      const locked = getSwayOffsets({ ...GENERALS_BREEZE, randomness: 0 }, 1.7);

      assert.ok(Array.from({ length: SWAY_TYPES }, (_, kind) => locked[(kind + 1) * 3 + 1]).every((y) => y === locked[4]));
    });

    test('a tree takes a sway type 1 to 10 from its rounded position: steady under a hair, spread over a map', () => {
      const centre = getSwayType(100, 200);

      for (const dx of [-0.3, 0, 0.3]) {
        for (const dy of [-0.3, 0, 0.3]) {
          assert.strictEqual(getSwayType(100 + dx, 200 + dy), centre);
        }
      }

      const seen = new Map<number, number>();

      for (let step = 0; step < 400; step++) {
        const type = getSwayType(step * 7, step * 3);

        seen.set(type, (seen.get(type) ?? 0) + 1);
      }
      assert.deepStrictEqual([...seen.keys()].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      assert.ok([...seen.values()].every((count) => count < 133), `${[...seen.values()]}`);
      for (const [x, y] of [[Number.NaN, Infinity], [1e30, -1e30], [-5.5, -0.5]]) {
        const type = getSwayType(x, y);

        assert.ok(type >= 1 && type <= SWAY_TYPES, `${x}, ${y} gave ${type}`);
      }
    });
  });

  suite('the UV mappers', () => {
    test('each stage scrolls by its own mapper at the clock\'s time; a stage without one keeps its coordinates', () => {
      const waterfall = {
        mappers: [
          parseUvMapper(UV_MAPPER.LINEAR_OFFSET, 'UPerSec=0.25\nVPerSec=-0.5\nUScale=2'),
          parseUvMapper(UV_MAPPER.UV),
        ] as [W3dUvMapper, W3dUvMapper],
      };
      const [first, second] = getSurfaceUvTransforms(waterfall, 1.5);

      assert.deepStrictEqual(first.linear, [2, 0, 0, 1]);
      near(first.offset[0], 0.625);
      near(first.offset[1], 0.75);
      assert.deepStrictEqual(second, IDENTITY_UV_TRANSFORM);
      assert.deepStrictEqual(getSurfaceUvTransforms({}, 1.5), [IDENTITY_UV_TRANSFORM, IDENTITY_UV_TRANSFORM]);
      const [, flag] = getSurfaceUvTransforms(
        { mappers: [parseUvMapper(UV_MAPPER.UV), parseUvMapper(UV_MAPPER.GRID, 'FPS=4\nLog2Width=1')] },
        0.5,
      );

      assert.deepStrictEqual(flag.offset, [0, 0.5]);
    });
  });

  suite('the idle animation', () => {
    test('a loop wraps at frameCount - 1 frames, so its last frame is its first again', () => {
      near(getIdleFrame('LOOP', 11, 10, 0, 0.25), 2.5);
      near(getIdleFrame('LOOP', 11, 10, 0, 1.25), 2.5);
      near(getIdleFrame('LOOP_BACKWARDS', 11, 10, 10, 0.25), 7.5);
    });

    test('ONCE starts over from its start frame, ping-pong turns at each end, MANUAL and one frame hold', () => {
      near(getIdleFrame('ONCE', 11, 10, 4, 0.7), 4 + (7 % 6));
      near(getIdleFrame('ONCE_BACKWARDS', 11, 10, 10, 1.2), 10 - (12 % 10));
      near(getIdleFrame('PING_PONG', 11, 10, 0, 1.5), 5);
      near(getIdleFrame('PING_PONG', 11, 10, 0, 0.5), 5);
      near(getIdleFrame('PING_PONG', 11, 10, 0, 1.2), 8);
      assert.strictEqual(getIdleFrame('MANUAL', 11, 10, 3, 5), 3);
      assert.strictEqual(getIdleFrame('LOOP', 1, 10, 0, 5), 0);
      assert.strictEqual(getIdleFrame('LOOP', 11, 10, 0, Number.NaN), 0);
    });

    test('the start frame: START_FRAME_FIRST, then START_FRAME_LAST, then the backwards modes at the end', () => {
      const none = { startsAtFirst: false, startsAtLast: false };

      assert.strictEqual(getStartFrame('LOOP', none, 11), 0);
      assert.strictEqual(getStartFrame('LOOP_BACKWARDS', none, 11), 10);
      assert.strictEqual(getStartFrame('LOOP', { ...none, startsAtLast: true }, 11), 10);
      assert.strictEqual(getStartFrame('ONCE_BACKWARDS', { startsAtFirst: true, startsAtLast: true }, 11), 0);
    });

    test('the bones that move are those a channel names and every one below them; the root never', () => {
      assert.deepStrictEqual(listMovingBones([-1, 0, 0, 1, 3], [1, 0, 9]), [false, true, false, true, true]);
    });

    const skeleton: SceneSkeleton = {
      name: 'MILL',
      names: ['ROOTTRANSFORM', 'ARM', 'POST'],
      parents: [-1, 0, 0],
      translations: [0, 0, 0, 10, 0, 0, 0, 5, 0],
      rotations: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
    };
    const turn: W3dAnimation = {
      name: 'TURN',
      hierarchyName: 'MILL',
      frameCount: 2,
      frameRate: 1,
      channels: [
        {
          pivot: 1,
          kind: 'rotation',
          type: 6,
          values: Float32Array.from([0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]),
          present: Uint8Array.from([1, 1]),
        },
      ],
    };
    const carry = (palette: Float32Array, slot: number, [x, y, z]: number[]) => {
      const m = palette.subarray(slot * BONE_FLOATS);

      return [0, 1, 2].map((row) => m[row * 4] * x + m[row * 4 + 1] * y + m[row * 4 + 2] * z + m[row * 4 + 3]);
    };

    test('one palette poses every placement: a moving bone\'s slot carries a vertex baked at rest to where the bone stands', () => {
      const rig = createIdleRig(skeleton, turn)!;
      const palette = new Float32Array(MAX_POSED_BONES * BONE_FLOATS);

      assert.deepStrictEqual([...rig.slots], [0, 1, 0], 'the still post shares the identity slot');
      writeBonePalette(rig, 0, palette);
      carry(palette, 1, [11, 0, 0]).forEach((value, at) => near(value, [11, 0, 0][at]));
      writeBonePalette(rig, 1, palette);
      carry(palette, 1, [11, 0, 0]).forEach((value, at) => near(value, [10, 1, 0][at]));
      carry(palette, 0, [0, 5, 0]).forEach((value, at) => near(value, [0, 5, 0][at]));
      writeBonePalette(rig, 0.5, palette);
      carry(palette, 1, [11, 0, 0]).forEach((value, at) => near(value, [10 + Math.SQRT1_2, Math.SQRT1_2, 0][at]));
    });

    test('an animation moving no bone, or too many for the palette, has no rig; the reach covers the cycle', () => {
      assert.strictEqual(createIdleRig(skeleton, { ...turn, channels: [] }), undefined);

      const wide: SceneSkeleton = {
        ...skeleton,
        names: Array.from({ length: MAX_POSED_BONES + 1 }, (_, at) => `B${at}`),
        parents: Array.from({ length: MAX_POSED_BONES + 1 }, (_, at) => at - 1),
        translations: Array.from({ length: (MAX_POSED_BONES + 1) * 3 }, () => 0),
        rotations: Array.from({ length: MAX_POSED_BONES + 1 }, () => [0, 0, 0, 1]).flat(),
      };

      assert.strictEqual(createIdleRig(wide, turn), undefined);
      const slide: W3dAnimation = {
        ...turn,
        frameCount: 3,
        channels: [{ pivot: 1, kind: 'x', type: 0, values: Float32Array.from([0, 20, 0]), present: Uint8Array.from([1, 1, 1]) }],
      };
      const reach = getIdleReach(createIdleRig(skeleton, slide)!, { min: [10, -1, 0], max: [12, 1, 0] });

      assert.ok(reach >= Math.hypot(32, 1) - 1e-4, `${reach}`);
    });

    test('an animated model is baked with each vertex\'s bone: a rigid mesh its own, a skin its first, a model beside it the root', () => {
      const surface = { ...DEFAULT_SURFACE };
      const mesh = (name: string, extra: Partial<SceneMesh>): SceneMesh => ({
        name,
        container: 'MILL',
        positions: new Float32Array(6),
        indices: Uint32Array.from([0, 1, 0]),
        alphaTest: false,
        blend: 'opaque',
        hidden: false,
        draws: [{ pass: 0, surface, textured: false }],
        ...extra,
      });
      const scene = (meshes: SceneMesh[]): ModelScene => ({ meshes, boxes: [], textures: [], missing: [], bounds: { min: [0, 0, 0], max: [1, 1, 1] } });
      const baked = bakeStaticModel(
        [
          scene([
            mesh('ARM', { bone: 1 }),
            mesh('SAIL', {
              local: { positions: new Float32Array(6), bones: Uint16Array.from([2, 1, 1, 2]), weights: Float32Array.from([1, 0, 1, 0]) },
            }),
          ]),
          scene([mesh('BIB', { bone: 2 })]),
        ],
        { withBones: true },
      );

      assert.strictEqual(baked.meshes.length, 1, 'the three still merge into one draw');
      assert.deepStrictEqual([...baked.meshes[0].bones!], [1, 1, 2, 1, 0, 0]);
      assert.strictEqual(bakeStaticModel([scene([mesh('ARM', { bone: 1 })])]).meshes[0].bones, undefined);
    });
  });

  suite('the redraws the clock asks for', () => {
    test('nothing while paused or still; the shadow map follows the clock only while a caster moves, at the mirrors\' rate', () => {
      assert.deepStrictEqual(planClockRedraw({ isPaused: true, isSceneMoving: true, ambient: 'casters' }), {
        keepsDrawing: false,
        shadowInterval: Infinity,
      });
      assert.deepStrictEqual(planClockRedraw({ isPaused: false, isSceneMoving: false, ambient: 'still' }), {
        keepsDrawing: false,
        shadowInterval: Infinity,
      });
      assert.deepStrictEqual(planClockRedraw({ isPaused: false, isSceneMoving: false, ambient: 'surface' }), {
        keepsDrawing: true,
        shadowInterval: Infinity,
      });
      assert.deepStrictEqual(planClockRedraw({ isPaused: false, isSceneMoving: false, ambient: 'casters' }), {
        keepsDrawing: true,
        shadowInterval: AMBIENT_SHADOW_SECONDS,
      });
    });

    test('a swaying forest redraws the kept shadow map ten times a second, not every frame', () => {
      const shadows = createRedrawGate();
      let draws = 0;

      for (let frame = 0; frame < 60; frame++) {
        if (shadows.isDue('still camera', frame / 60, AMBIENT_SHADOW_SECONDS)) {
          draws++;
        }
      }
      assert.ok(draws >= 9 && draws <= 11, `${draws} redraws`);
      assert.strictEqual(shadows.isDue('still camera', 5), false);
    });
  });

  suite('what moves a template at rest', () => {
    const schema = loadSageIniSchema();
    const read = (lines: string[]) => {
      const parsed = parseSageIni(lines, schema);

      return readPlacedDraws(parsed, parsed.blocks[0]);
    };

    test('a tree draw sways it, a tainted one stands still', () => {
      const pine = read(['Object Pine', '  Draw = W3DTreeDraw T', '    ModelName = Pine', '  End', 'End']);
      const stump = read(['Object Stump', '  Draw = W3DTreeDraw T', '    ModelName = Stump', '    TaintedTree = Yes', '  End', 'End']);
      const crate = read(['Object Crate', '  Draw = W3DModelDraw M', '    DefaultModelConditionState', '      Model = Crate', '    End', '  End', 'End']);

      assert.deepStrictEqual([pine.sways, pine.isTainted], [true, false]);
      assert.deepStrictEqual([stump.sways, stump.isTainted], [true, true]);
      assert.deepStrictEqual([crate.sways, crate.isTainted], [false, false]);
    });

    test('on a snowy map the body wears the textures of the state SNOW selects, if it draws the body; a floor its snowy weather texture', () => {
      const inn = read([
        'Object Inn',
        '  Draw = W3DScriptedModelDraw M',
        '    DefaultModelConditionState',
        '      Model = InnBody',
        '    End',
        '    ModelConditionState = DAMAGED SNOW',
        '      Model = InnBody',
        '      Texture = Inn.tga InnBurnt.tga',
        '    End',
        '    ModelConditionState = SNOW',
        '      Model = InnBody',
        '      Texture = Inn.tga InnSnow.tga',
        '      Texture = InnRoof.tga InnRoofSnow.tga',
        '    End',
        '  End',
        '  Draw = W3DFloorDraw F',
        '    ModelName = InnBib',
        '    WeatherTexture = NORMAL InnBib.tga',
        '    WeatherTexture = SNOWY InnBibSnow.tga',
        '  End',
        'End',
      ]);
      const swapped = read([
        'Object Hut',
        '  Draw = W3DModelDraw M',
        '    DefaultModelConditionState',
        '      Model = Hut',
        '    End',
        '    ModelConditionState = SNOW',
        '      Model = HutSnowy',
        '      Texture = Hut.tga HutSnow.tga',
        '    End',
        '  End',
        'End',
      ]);

      assert.deepStrictEqual(inn.snowTextures, [
        { from: 'Inn.tga', to: 'InnSnow.tga' },
        { from: 'InnRoof.tga', to: 'InnRoofSnow.tga' },
      ]);
      assert.deepStrictEqual(inn.beside, [{ model: 'InnBib', isFloor: true, snowTexture: 'InnBibSnow.tga' }]);
      assert.strictEqual(swapped.snowTextures, undefined, 'a state naming another model is a model swap, not drawn');
      const world = (value: DictValue) => ({ worldInfo: { start: 0, end: 0, entries: [{ key: 'weather', keyIndex: 0, value }] } });

      assert.strictEqual(isSnowyMap(world({ type: 'int', value: 1 })), true);
      assert.strictEqual(isSnowyMap(world({ type: 'int', value: 0 })), false);
      assert.strictEqual(isSnowyMap({}), false);
    });

    test('the idle animation is the first IdleAnimationState\'s, with its state\'s flags, else the first model state\'s', () => {
      const mill = read([
        'Object Mill',
        '  Draw = W3DScriptedModelDraw M',
        '    DefaultModelConditionState',
        '      Model = MillBody',
        '      Animation = Turn',
        '        AnimationName = MillBody.MillStill',
        '      End',
        '    End',
        '    IdleAnimationState',
        '      Animation = Idle',
        '        AnimationName = MillBody.MillTurn',
        '        AnimationMode = LOOP_BACKWARDS',
        '      End',
        '      Flags = RANDOMSTART START_FRAME_LAST',
        '    End',
        '  End',
        'End',
      ]);
      const flag = read([
        'Object Flag',
        '  Draw = W3DModelDraw M',
        '    DefaultModelConditionState',
        '      Model = FlagBody',
        '      Animation = Wave',
        '        AnimationName = FlagBody.FlagWave',
        '      End',
        '    End',
        '  End',
        'End',
      ]);

      assert.deepStrictEqual(mill.animation, {
        name: 'MillBody.MillTurn',
        mode: 'LOOP_BACKWARDS',
        startsAtFirst: false,
        startsAtLast: true,
      });
      assert.deepStrictEqual(flag.animation, {
        name: 'FlagBody.FlagWave',
        mode: undefined,
        startsAtFirst: false,
        startsAtLast: false,
      });
    });
  });
});
