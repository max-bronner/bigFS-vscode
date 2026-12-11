import * as assert from 'assert';
import { buildNewMap } from '../../formats/map/mapBuilder';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { parseMap } from '../../formats/map/mapFile';
import { diffTerrain, toTerrainPatchMessage } from '../../features/map/terrainSync';
import { createTerrainEdits } from '../../webview/map/terrainEdits';
import type { FromMapPage, HeightsView, TerrainView } from '../../webview/map/protocol';
import { buildMap } from './mapSynth';

suite('Map terrain sync', () => {
  test("a page is sent the changed block's heights after an edit and after its undo", () => {
    const map = parseMap(buildMap());
    const raised = applyMapEdit(map, { kind: 'terrainPatch', rect: { x: 1, y: 0, width: 1, height: 1 }, heights: [99] });
    const forward = diffTerrain(map, raised)!;
    const back = diffTerrain(raised, map)!;

    assert.deepStrictEqual(forward.rect, { x: 0, y: 0, width: 3, height: 2 });
    assert.deepStrictEqual([...forward.heights], [0, 99, 20, 30, 40, 50]);
    assert.deepStrictEqual([...back.heights], [0, 10, 20, 30, 40, 50]);
    assert.strictEqual(diffTerrain(map, map), undefined);
    assert.strictEqual(diffTerrain(raised, applyMapEdit(raised, { kind: 'object', index: 0, x: 3 })), undefined);
    assert.strictEqual(toTerrainPatchMessage(map, { x: 2, y: 0, width: 5, height: 1 }), undefined);
  });

  test('a map replaced by one of the same size, as Generate, its undo and Revert do, is sent whole; an object edit sends nothing', () => {
    const generate = (baseHeight: number, texture: string) =>
      parseMap(
        buildNewMap({
          width: 60,
          height: 60,
          border: 10,
          baseTexture: { name: texture, width: 4 },
          baseHeight,
          players: 2,
          weather: 0,
          mapName: 'Map:Test',
          factions: [],
          factionSides: new Map(),
          objects: [{ template: 'TestTree', x: 100, y: 100, angle: 0, owner: 'team' }],
        }),
      );
    const low = generate(20, 'GrassA');
    const high = generate(100, 'SnowB');
    const replaced = diffTerrain(low, high)!;
    const back = diffTerrain(high, low)!;

    assert.deepStrictEqual(replaced.rect, { x: 0, y: 0, width: low.heights!.width, height: low.heights!.height });
    assert.notDeepStrictEqual([...low.heights!.samples], [...high.heights!.samples]);
    assert.deepStrictEqual([...replaced.heights], [...high.heights!.samples]);
    assert.deepStrictEqual([...back.heights], [...low.heights!.samples]);
    assert.strictEqual(diffTerrain(low, applyMapEdit(low, { kind: 'object', index: 0, x: 120 })), undefined);
  });

  test("a stroke's patch echoes the terrain sequence it began at, and one given up writes back terrain received during it", () => {
    const samples = new Uint16Array(3);
    const heights: HeightsView = { width: 3, height: 1, border: 0, boundaries: [], samples };
    const posted: FromMapPage[] = [];
    const edits = createTerrainEdits({
      getHeights: () => heights,
      getTerrain: () => undefined,
      post: (message) => posted.push(message),
      onChange: () => undefined,
      onRefused: () => undefined,
    });
    const rect = { x: 0, y: 0, width: 3, height: 1 };

    edits.setSequence(1);
    edits.beginStroke();
    edits.receive({ kind: 'terrainPatch', rect, heights: new Uint16Array([5, 6, 7]), sequence: 2 });
    samples[0] = 50;
    edits.send({ rect: { x: 0, y: 0, width: 1, height: 1 }, heights: [50] }, 'Raise terrain');
    edits.endStroke();
    assert.strictEqual((posted[0] as Extract<FromMapPage, { kind: 'terrainPatch' }>).sequence, 1);
    edits.beginStroke();
    edits.receive({ kind: 'terrainPatch', rect, heights: new Uint16Array([8, 9, 10]), sequence: 3 });
    samples.set([50, 6, 7]);
    edits.endStroke();
    assert.deepStrictEqual(Array.from(heights.samples), [8, 9, 10]);
    edits.send({ rect: { x: 0, y: 0, width: 1, height: 1 }, heights: [1] });
    assert.strictEqual((posted[1] as Extract<FromMapPage, { kind: 'terrainPatch' }>).sequence, 3);
  });

  test("a patch of planes the page applies is drawn in its flags as the editor's store sets them", () => {
    const heights: HeightsView = { width: 2, height: 1, border: 0, boundaries: [], samples: new Uint16Array(2) };
    const flags = Uint8Array.of(0b10010, 0b00001);
    const terrain = { passability: { version: 18, planes: 6, flags } } as unknown as TerrainView;
    const edits = createTerrainEdits({
      getHeights: () => heights,
      getTerrain: () => terrain,
      post: () => undefined,
      onChange: () => undefined,
      onRefused: () => undefined,
    });

    edits.apply({ rect: { x: 0, y: 0, width: 2, height: 1 }, planes: [1, 0], planeMask: 1 }, 'Paint impassable');
    assert.deepStrictEqual(Array.from(flags), [0b10011 | 0x80, 0x80]);
  });

  test("a page's patch is drawn in its own arrays at once and sent as plain lists", () => {
    const heights: HeightsView = { width: 3, height: 2, border: 0, boundaries: [], samples: new Uint16Array(6) };
    const terrain = { textures: { tiles: new Uint16Array(6), blends: new Uint32Array(6), extraBlends: new Uint32Array(6), cliffs: new Uint32Array(6) } } as unknown as TerrainView;
    const posted: FromMapPage[] = [];
    const changed: unknown[] = [];
    const refused: string[] = [];
    const edits = createTerrainEdits({
      getHeights: () => heights,
      getTerrain: () => terrain,
      post: (message) => posted.push(message),
      onChange: (rect) => changed.push(rect),
      onRefused: (message) => refused.push(message),
    });
    const id = edits.apply({ rect: { x: 1, y: 1, width: 2, height: 1 }, heights: new Uint16Array([7, 8]), tiles: [4, 5] }, 'Raise terrain');

    assert.deepStrictEqual(Array.from(heights.samples), [0, 0, 0, 0, 7, 8]);
    assert.deepStrictEqual(Array.from(terrain.textures!.tiles), [0, 0, 0, 0, 4, 5]);
    assert.strictEqual(edits.pending, 1);

    const sent = posted[0] as Extract<FromMapPage, { kind: 'terrainPatch' }>;

    assert.strictEqual(sent.label, 'Raise terrain');
    assert.ok(Array.isArray(sent.patch.heights));

    edits.settle({ kind: 'terrainApplied', id, error: 'This map is read-only' });
    assert.strictEqual(edits.pending, 0);
    assert.deepStrictEqual(refused, ['This map is read-only']);

    edits.receive({ kind: 'terrainPatch', rect: { x: 1, y: 1, width: 2, height: 1 }, heights: new Uint16Array([0, 0]) });
    assert.deepStrictEqual(Array.from(heights.samples), [0, 0, 0, 0, 0, 0]);

    edits.receive({ kind: 'terrainPatch', rect: { x: 2, y: 1, width: 2, height: 1 }, heights: new Uint16Array([1, 1]) });
    assert.deepStrictEqual(Array.from(heights.samples), [0, 0, 0, 0, 0, 0]);
    assert.strictEqual(changed.length, 2);
  });

  test('a stroke the page drew already is sent without drawing it again, and an undo brings back its planes', () => {
    const heights: HeightsView = { width: 3, height: 2, border: 0, boundaries: [], samples: new Uint16Array(6) };
    const terrain = { textures: undefined, passability: { version: 18, planes: 6, flags: new Uint8Array(6) } } as unknown as TerrainView;
    const posted: FromMapPage[] = [];
    const changed: unknown[] = [];
    const edits = createTerrainEdits({
      getHeights: () => heights,
      getTerrain: () => terrain,
      post: (message) => posted.push(message),
      onChange: (rect) => changed.push(rect),
      onRefused: () => undefined,
    });

    edits.send({ rect: { x: 0, y: 0, width: 1, height: 1 }, planes: [1], planeMask: 1 }, 'Paint impassable');
    assert.strictEqual(posted.length, 1);
    assert.strictEqual(changed.length, 0);
    edits.receive({ kind: 'terrainPatch', rect: { x: 0, y: 0, width: 2, height: 1 }, heights: new Uint16Array(2), flags: Uint8Array.from([1, 17]) });
    assert.deepStrictEqual([...terrain.passability!.flags], [1, 17, 0, 0, 0, 0]);
    assert.strictEqual(changed.length, 1);
  });
});
