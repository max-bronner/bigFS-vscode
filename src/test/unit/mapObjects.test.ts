import * as assert from 'assert';
import { createToolRegistry } from '../../core/toolRegistry';
import { resolveTemplateModel, sendObjectModels } from '../../features/map/objectModels';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { bakeStaticModel } from '../../formats/w3d/bakeStaticModel';
import { createSceneSender } from '../../formats/w3d/w3dSceneTransfer';
import { readPlacedDraws } from '../../game/objects/placedObjectDraws';
import {
  OBJECT_BUDGET,
  admitModel,
  describeObjectCounts,
  getModelReach,
  groupByTemplate,
  layOutInstances,
  listVisibleSpans,
  orderByDistance,
} from '../../game/terrain/objectBatches';
import { getFacing, placeObject } from '../../game/terrain/objectPlacement';
import { getObjectRig, getPartLighting, type Vec3 } from '../../game/terrain/terrainLighting';
import { getMaxCellHeight, getSurfaceHeight, getSurfaceNormal } from '../../game/terrain/terrainSurface';
import { getOwnerColour } from '../../webview/map/mapModel';
import type { ObjectModelMessage, ObjectView } from '../../webview/map/protocol';
import { loadSageIniSchema } from './loadSageIniSchema';
import { SHOWCASE_SIDES, SHOWCASE_TEAMS, buildBox, buildSynthModel, createShowcaseObjectSources } from './objectShowcase';
import { buildW3dScene } from '../../formats/w3d/w3dScene';
import { encodeTga } from './terrainShowcase';

const slope = (step: number, scale = 0.04) => ({
  width: 5,
  height: 5,
  border: 0,
  samples: Array.from({ length: 25 }, (_, at) => 100 + (at % 5) * step),
  verticalScale: scale,
});

const close = (actual: ArrayLike<number>, expected: number[], message?: string) =>
  expected.forEach((value, at) => assert.ok(Math.abs(actual[at] - value) < 1e-5, `${message ?? ''} [${at}] ${actual[at]} != ${value}`));

const object = (properties: ObjectView['properties'] = [], angle = 0, z = 0): ObjectView => ({
  index: 0,
  x: 15,
  y: 20,
  z,
  angle,
  flags: 0,
  template: 'Thing',
  properties,
});

suite('Map objects in 3D', () => {
  suite('the ground under a placement', () => {
    test('follows the samples on a plane, nothing off the grid, and the cell maximum is its highest corner', () => {
      const ground = slope(10);

      assert.ok(Math.abs(getSurfaceHeight(ground, 15, 20)! - 4.6) < 1e-9);
      assert.strictEqual(getSurfaceHeight(ground, -1, 0), undefined);
      assert.strictEqual(getSurfaceHeight(ground, 50, 0), undefined);
      assert.ok(Math.abs(getMaxCellHeight(ground, 15, 20)! - 4.8) < 1e-9);
    });

    test('splits the cell along A-D as the game reads heights, whichever way the quad is drawn', () => {
      const cell = (samples: number[]) => ({ width: 2, height: 2, border: 0, samples, verticalScale: 1 });

      assert.strictEqual(getSurfaceHeight(cell([0, 0, 0, 100]), 5, 5), 50);
      assert.strictEqual(getSurfaceHeight(cell([0, 0, 0, 100]), 7.5, 2.5), 25);
      assert.strictEqual(getSurfaceHeight(cell([100, 0, 0, 0]), 5, 5), 50);
      assert.strictEqual(getSurfaceHeight(cell([0, 100, 0, 0]), 2.5, 7.5), 0);
    });

    test('the normal is a central difference half a cell either side, tilted against the rise', () => {
      close(getSurfaceNormal(slope(10), 20, 20)!, [-0.04 / Math.hypot(0.04, 1), 0, 1 / Math.hypot(0.04, 1)]);
    });
  });

  suite('placement', () => {
    test('angle turns counter-clockwise about +z from +x', () => {
      close(getFacing(Math.PI / 2), [0, 1, 0]);
      close(getFacing(Number.NaN), [1, 0, 0]);
    });

    test('stands on the ground plus its own z, faces its angle, up stays +z unless it asks to align', () => {
      const placed = placeObject(slope(10), object([], Math.PI / 2, 5), undefined);

      close(placed.position, [15, 20, 4.6 + 5]);
      close(placed.transform, [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 15, 20, 9.6, 1]);
    });

    test('the anchor moves the point by its own frame before the ground is read under it', () => {
      const placed = placeObject(slope(10), object([], Math.PI / 2), [10, 5]);

      close(placed.position, [10, 30, getSurfaceHeight(slope(10), 10, 30)!]);
    });

    test('alignToTerrain tilts up to the ground normal and keeps the heading square to it; the prototype scale scales all three axes', () => {
      const aligned = placeObject(
        slope(10),
        object([
          { key: 'alignToTerrain', value: { type: 'bool', value: true } },
          { key: 'objectPrototypeScale', value: { type: 'real', value: 2 } },
        ]),
        undefined,
      );
      const up = getSurfaceNormal(slope(10), 15, 20)!;

      close(aligned.transform.slice(8, 11), up.map((value) => value * 2));
      const front = [up[2], 0, -up[0]].map((value) => (value * 2) / Math.hypot(up[2], up[0]));

      close(aligned.transform.slice(0, 3), front);
      const upright = placeObject(slope(10), object([{ key: 'alignToTerrain', value: { type: 'bool', value: false } }]), undefined);

      close(upright.transform.slice(8, 11), [0, 0, 1]);
    });

    test('off the height map it stands at its own z and says it has no ground', () => {
      const placed = placeObject(slope(10), { ...object([], 0, 7), x: -100 }, undefined);

      assert.strictEqual(placed.ground, undefined);
      close(placed.position, [-100, 20, 7]);
    });
  });

  suite('what a template draws', () => {
    const schema = loadSageIniSchema();
    const read = (lines: string[]) => {
      const parsed = parseSageIni(lines, schema);

      return readPlacedDraws(parsed, parsed.blocks[0]);
    };

    test('the body is the first draw module naming a default model; others beside it unless hidden or on a bone; the anchor is read', () => {
      const draws = read([
        'Object Keep',
        '  GeometryRotationAnchorOffset = X:35 Y:-4',
        '  Draw = W3DModelDraw ModuleTag_Sound',
        '  End',
        '  Draw = W3DModelDraw ModuleTag_Body',
        '    DefaultModelConditionState',
        '      Model = KeepAlt ExtraMesh:Yes',
        '      Model = KeepBody',
        '    End',
        '  End',
        '  Draw = W3DFloorDraw ModuleTag_Floor',
        '    ModelName = KeepBib',
        '  End',
        '  Draw = W3DModelDraw ModuleTag_Banner',
        '    StartHidden = Yes',
        '    DefaultModelConditionState',
        '      Model = KeepBanner',
        '    End',
        '  End',
        '  Draw = W3DModelDraw ModuleTag_Flag',
        '    AttachToBoneInAnotherModule = FLAG01',
        '    DefaultModelConditionState',
        '      Model = KeepFlag',
        '    End',
        '  End',
        'End',
      ]);

      assert.deepStrictEqual(draws, {
        body: 'KeepBody',
        beside: [{ model: 'KeepBib', isFloor: true }],
        anchor: [35, -4],
        sways: false,
        isTainted: false,
        animation: undefined,
      });
    });

    test('a tree draws alone, and a template without a model says why as mint2 words it', () => {
      assert.deepStrictEqual(
        read(['Object Pine', '  Draw = W3DTreeDraw T', '    ModelName = Pine', '  End', '  Draw = W3DFloorDraw F', '    ModelName = Bib', '  End', 'End']).beside,
        [],
      );
      assert.strictEqual(read(['Object Spawn', '  KindOf = IMMOBILE', 'End']).reason, 'no Draw module');
      assert.strictEqual(read(['Object Emitter', '  Draw = W3DModelDraw M', '  End', 'End']).reason, 'no drawing Draw module');
      assert.strictEqual(
        read(['Object Ghost', '  Draw = W3DModelDraw M', '    DefaultModelConditionState', '      Model = None', '    End', '  End', 'End']).reason,
        'the model is NONE',
      );
    });
  });

  suite('resolving templates through the host', () => {
    const sources = createShowcaseObjectSources(loadSageIniSchema(), createToolRegistry());

    test('a template becomes its body and the floor beside it, every mesh in its bind pose', async () => {
      const resolved = await resolveTemplateModel('ShowTower', sources);
      const model = bakeStaticModel(resolved.scenes!);
      const roof = model.meshes.find((mesh) => mesh.name === 'ROOF')!;
      const heights = [...roof.positions].filter((_, at) => at % 3 === 2);

      assert.deepStrictEqual(model.meshes.map((mesh) => mesh.name), ['BODY', 'DOOR', 'BAND', 'ROOF', 'BIB']);
      assert.deepStrictEqual([Math.min(...heights), Math.max(...heights)], [30, 46]);
      assert.notStrictEqual(model.meshes[2].draws[0].houseMask, undefined);
      assert.strictEqual(model.triangles, 52);
    });

    test('meshes that draw alike merge into one draw, their vertices joined and the indices moved along', async () => {
      const bytes = buildSynthModel('Pair', [
        buildBox('A', [0, 0, 0], [1, 1, 1], 'Same.tga'),
        buildBox('B', [2, 0, 0], [3, 1, 1], 'Same.tga'),
        buildBox('C', [4, 0, 0], [5, 1, 1], 'Other.tga'),
      ]);
      const images: Record<string, Uint8Array> = {
        'same.tga': encodeTga({ width: 1, height: 1, pixels: Uint8Array.of(255, 0, 0, 255) }),
        'other.tga': encodeTga({ width: 1, height: 1, pixels: Uint8Array.of(0, 0, 255, 255) }),
      };
      const model = bakeStaticModel([
        await buildW3dScene(bytes, async (name) => images[name.toLowerCase()], createToolRegistry()),
      ]);

      assert.deepStrictEqual(model.meshes.map((mesh) => [mesh.name, mesh.positions.length / 3, mesh.draws.length]), [
        ['A+B', 48, 1],
        ['C', 24, 1],
      ]);
      assert.deepStrictEqual([...model.meshes[0].draws[0].indices.slice(36, 39)], [24, 25, 26]);
      assert.strictEqual(model.triangles, 36);
    });

    test('what cannot be drawn says why, and the reply stays a marker', async () => {
      const reasons = await Promise.all(
        ['ShowSpawnPoint', 'ShowMissingModel', 'ShowUndeclared', 'ShowRoad'].map(async (name) => (await resolveTemplateModel(name, sources)).reason),
      );

      assert.deepStrictEqual(reasons, [
        'no Draw module',
        'ShowNoSuchFile.w3d is not in the load order',
        'not declared in any INI file read',
        'declared as a road, not an object',
      ]);
    });

    test('each texture image is sent with its first model only; the reply names the template as asked', async () => {
      const replies: ObjectModelMessage[] = [];
      const sender = createSceneSender((image) => `${image.width}x${image.height}:${image.pixels.join(',')}`);

      await sendObjectModels(['ShowCrate', 'showcrate', 'ShowSpawnPoint'], sources, sender, (reply) => {
        replies.push(reply as ObjectModelMessage);
      });
      assert.deepStrictEqual(replies.map((reply) => reply.template), ['ShowCrate', 'showcrate', 'ShowSpawnPoint']);
      assert.ok(replies[0].model!.textures[0].image);
      assert.strictEqual(replies[1].model!.textures[0].image, undefined);
      assert.strictEqual(replies[2].reason, 'no Draw module');
    });
  });

  suite('batching', () => {
    const positions: Vec3[] = [
      [10, 10, 0],
      [700, 10, 0],
      [20, 30, 0],
      [650, 700, 0],
      [5, 650, 0],
    ];
    const positionOf = (index: number) => positions[index];

    test('templates group in first-placement order, waypoints and road points left out', () => {
      const { groups, kinds } = groupByTemplate(
        [
          { template: 'Pine' },
          { template: 'Tower' },
          { template: 'pine' },
          { template: 'Road', flags: 0x2 },
          { template: '*Waypoints/Waypoint' },
        ],
        (index) => index === 4,
      );

      assert.deepStrictEqual(groups.map(({ key, placements }) => [key, placements]), [
        ['pine', [0, 2]],
        ['tower', [1]],
      ]);
      assert.deepStrictEqual(kinds, ['object', 'object', 'object', 'road', 'waypoint']);
    });

    test('the template with the placement nearest the camera loads first', () => {
      const groups = [
        { key: 'a', name: 'A', placements: [1] },
        { key: 'b', name: 'B', placements: [3, 0] },
      ];

      assert.deepStrictEqual(orderByDistance(groups, positionOf, [0, 0, 0]).map((group) => group.key), ['b', 'a']);
      assert.deepStrictEqual(orderByDistance(groups, positionOf, [700, 0, 0]).map((group) => group.key), ['a', 'b']);
    });

    test('placements sort into ground squares, each run a box grown by the reach, and neighbouring visible runs draw as one', () => {
      const layout = layOutInstances([0, 1, 2, 3, 4], positionOf, 5);

      assert.deepStrictEqual(layout.order, [0, 2, 1, 4, 3]);
      assert.deepStrictEqual(layout.runs.map(({ start, count }) => [start, count]), [[0, 2], [2, 1], [3, 1], [4, 1]]);
      assert.deepStrictEqual(layout.runs[0].box, [5, 5, -5, 25, 35, 5]);
      assert.deepStrictEqual(listVisibleSpans(layout.runs, (box) => box[0] !== 695), [[0, 2], [3, 2]]);
      assert.deepStrictEqual(listVisibleSpans(layout.runs, () => true), [[0, 5]]);
    });

    test('a model past a budget stays a marker, with the budget it broke as the reason', () => {
      const spent = { templates: 0, triangles: 0, textureBytes: 0 };

      assert.strictEqual(admitModel(spent, { triangles: 10, newTextureBytes: 10 }), undefined);
      assert.match(admitModel({ ...spent, templates: OBJECT_BUDGET.templates }, { triangles: 1, newTextureBytes: 0 })!, /distinct models/);
      assert.match(admitModel(spent, { triangles: OBJECT_BUDGET.templateTriangles + 1, newTextureBytes: 0 })!, /its model has/);
      assert.match(admitModel({ ...spent, triangles: OBJECT_BUDGET.triangles }, { triangles: 1, newTextureBytes: 0 })!, /model triangles/);
      assert.match(admitModel(spent, { triangles: 1, newTextureBytes: OBJECT_BUDGET.textureBytes + 1 })!, /MB of model textures/);
    });

    test('the reach is the farthest corner of the bounds, and the status counts models and markers by reason', () => {
      assert.strictEqual(getModelReach({ min: [-3, -4, 0], max: [1, 1, 12] }), 13);
      assert.strictEqual(
        describeObjectCounts(30, 2, new Map([['no Draw module', 1], ['over the budget', 4]])),
        'Objects: 30 drawn as models, 5 as markers, 2 loading (4 over the budget; 1 no Draw module)',
      );
    });
  });

  test('objects are lit by the object lights at their authored colours, the overbright kept beside them', () => {
    const rig = getObjectRig(
      [
        { ambient: [0.1, 0.2, 0.3], color: [0.5, 0.4, 0.3], direction: [0, 0, -1] },
        { ambient: [0.1, 0, 0], color: [0.2, 0.2, 0.2], direction: [1, 0, 0] },
        { ambient: [0, 0, 0], color: [0, 0, 0], direction: [0, 1, 0] },
      ],
      2,
    );

    close(rig.ambient, [0.2, 0.2, 0.3]);
    close(rig.lights[0].color, [0.5, 0.4, 0.3]);
    close(rig.lights[1].color, [0.2, 0.2, 0.2]);
    assert.strictEqual(rig.overbright, 2);
    assert.strictEqual(getObjectRig([], -1).overbright, 0);
  });

  test('a shader-material draw takes the overbright, a fixed-function one its authored lights and a doubling stage', () => {
    const overbright = { overbright: 2 };
    const plain = { overbright: 1 };
    const part = (effectLit: boolean, modulate2x = false, modulate2xWithOverbright = false) => ({
      effectLit,
      modulate2x,
      modulate2xWithOverbright,
    });

    assert.deepStrictEqual(getPartLighting(part(true), overbright), { gain: 2, modulate2x: false });
    assert.deepStrictEqual(getPartLighting(part(false), overbright), { gain: 1, modulate2x: false });
    assert.deepStrictEqual(getPartLighting(part(false, false, true), overbright), { gain: 1, modulate2x: true });
    assert.deepStrictEqual(getPartLighting(part(false, false, true), plain), { gain: 1, modulate2x: false });
    assert.deepStrictEqual(getPartLighting(part(false, true), plain), { gain: 1, modulate2x: true });
  });

  test("an object's house colour is its team's owner's playerColor, none for a neutral one", () => {
    const owned = object([{ key: 'originalOwner', value: { type: 'string', value: 'teamPlayer_2' } }]);

    close(getOwnerColour(owned, SHOWCASE_SIDES, SHOWCASE_TEAMS)!, [0xd0 / 255, 0x20 / 255, 0x20 / 255]);
    assert.strictEqual(getOwnerColour(object(), SHOWCASE_SIDES, SHOWCASE_TEAMS), undefined);
  });
});
