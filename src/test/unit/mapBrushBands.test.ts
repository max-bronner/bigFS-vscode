import * as assert from 'assert';
import type { MapBlendRecord, MapTextureClass } from '../../formats/map/mapBlendTiles';
import { findBand } from '../../game/mapbrush/brushBands';
import { DEFAULT_SCATTER_OPTIONS, MAP_BRUSH_VERSION, createScatterRow, formatMapBrushes, parseMapBrushes, readMapBrush } from '../../game/mapbrush/mapBrush';
import type { BrushBands, BrushTexturePart, MapBrush, ScatterRow } from '../../game/mapbrush/mapBrush';
import { createTileLayout, getStampedTile } from '../../game/terrain/tileLayout';
import { pickBandedClass, resolveTextureMix } from '../../game/terrain/textureMix';
import { createBandRuler } from '../../webview/map/brush/bandRuler';
import { createSpatialHash, planScatterDab } from '../../webview/map/brush/scatter';
import type { ScatterDab } from '../../webview/map/brush/scatter';
import { createTexturePaint } from '../../webview/map/brush/texturePaint';
import type { HeightsView, TerrainView } from '../../webview/map/protocol';

const GRASS: MapTextureClass = { firstTile: 0, tileCount: 4, width: 2, name: 'Grass' };
const GRAVEL: MapTextureClass = { firstTile: 4, tileCount: 4, width: 2, name: 'Gravel' };
const MUD: MapTextureClass = { firstTile: 8, tileCount: 4, width: 2, name: 'Mud' };
const SAND: MapTextureClass = { firstTile: 12, tileCount: 4, width: 2, name: 'Sand' };
const MOSS: MapTextureClass = { firstTile: 16, tileCount: 4, width: 2, name: 'Moss' };
const CLASSES = [GRASS, GRAVEL, MUD, SAND, MOSS];
const FLAT_GROUND = { slope: 0, height: 0 };

const brush = (changes: Partial<MapBrush> = {}): MapBrush => ({ name: 'Road', rows: [], options: { ...DEFAULT_SCATTER_OPTIONS }, ...changes });

suite('Map brush bands', () => {
  suite('reading', () => {
    test('a version 3 brush keeps its bands and each texture and row its band', () => {
      const bands: BrushBands = { mode: 'radial', edges: [0.5, 0.75, 1], ragged: 30, density: [100, 0, 250] };
      const texture: BrushTexturePart = { textures: [{ name: 'Gravel', weight: 50, band: 0 }, { name: 'Mud', weight: 100, band: 1 }, { name: 'Sand', weight: 25 }], edge: 'soft', radiusScale: 1 };
      const saved = brush({ rows: [{ ...createScatterRow('Reeds'), band: 2 }, createScatterRow('Rock')], texture, bands });
      const read = parseMapBrushes(formatMapBrushes([saved]));

      assert.ok('brushes' in read);
      assert.deepStrictEqual(read.brushes[0], saved);
      assert.match(formatMapBrushes([saved]), new RegExp(`"bigfsMapBrushes": ${MAP_BRUSH_VERSION}`));
      assert.strictEqual(MAP_BRUSH_VERSION, 3);
    });

    test('a version 2 brush reads as before: no bands, and a band field on it lays everywhere', () => {
      const version2 = {
        version: 2,
        name: 'Forest',
        rows: [{ template: 'Tree', weight: 60, rotation: 'random', degrees: 90, scaleMin: 1, scaleMax: 1 }],
        options: { ...DEFAULT_SCATTER_OPTIONS },
        texture: { textures: [{ name: 'Grass', weight: 100 }], edge: 'noise', radiusScale: 1.2 },
      };
      const read = readMapBrush(version2);

      assert.ok('mapBrush' in read);
      assert.deepStrictEqual(read.mapBrush, { name: 'Forest', rows: version2.rows, options: version2.options, texture: version2.texture });

      const stray = readMapBrush({ ...version2, rows: [{ ...version2.rows[0], band: 1 }] });

      assert.ok('mapBrush' in stray);
      assert.strictEqual(stray.mapBrush.rows[0].band, undefined);
    });

    test('clamps and sorts edges, reaches the rim, and drops a band past the list', () => {
      const read = readMapBrush({
        name: 'Ragged',
        rows: [{ template: 'Reeds', band: 2 }, { template: 'Rock', band: 1 }, { template: 'Bush', band: 1.5 }],
        options: {},
        bands: { mode: 'sideways', edges: [0.8, -3, 0.82], ragged: 900, density: [50, 9999] },
      });

      assert.ok('mapBrush' in read);
      assert.deepStrictEqual(read.mapBrush.bands, { mode: 'path', edges: [0.05, 1], ragged: 100, density: [400, 50] });
      assert.deepStrictEqual(
        read.mapBrush.rows.map((row) => row.band),
        [undefined, 1, undefined],
      );
    });

    test('refuses bands that are not a list of up to six numbers', () => {
      for (const bands of [{ edges: [] }, { edges: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 1] }, { edges: ['half', 1] }, 'wide']) {
        const read = readMapBrush({ name: 'Bad', rows: [], options: {}, bands });

        assert.ok('error' in read, JSON.stringify(bands));
        assert.match(read.error, /Map brush Bad: (bands hold|each band edge)/);
      }
    });
  });

  suite('texture', () => {
    const part: BrushTexturePart = {
      textures: [
        { name: 'Gravel', weight: 50, band: 0 },
        { name: 'Mud', weight: 50, band: 0 },
        { name: 'Sand', weight: 100, band: 1 },
        { name: 'Gravel', weight: 25, band: 2 },
        { name: 'Mud', weight: 25, band: 2 },
        { name: 'Moss', weight: 50, band: 2 },
      ],
      edge: 'soft',
      radiusScale: 1,
    };
    const bands = { edges: [0.5, 0.75, 1], ragged: 0 };
    const count = (share: number) => {
      const { mix } = resolveTextureMix(part, CLASSES, 1234, bands);
      const counts = new Map<string, number>();

      for (let y = 0; y < 80; y++) {
        for (let x = 0; x < 80; x++) {
          const picked = pickBandedClass(mix, FLAT_GROUND, x, y, share);
          const name = picked ? CLASSES[picked.textureClass].name : 'none';

          counts.set(name, (counts.get(name) ?? 0) + 1);
        }
      }
      return new Map([...counts].map(([name, cells]) => [name, cells / 6400]));
    };

    test('picks the band a distance falls in and, within it, by its weights', () => {
      const middle = count(0.3);
      const next = count(0.6);
      const outer = count(0.9);

      assert.deepStrictEqual([...middle.keys()].sort(), ['Gravel', 'Mud']);
      assert.ok(Math.abs(middle.get('Gravel')! - 0.5) < 0.12, `Gravel ${middle.get('Gravel')}`);
      assert.deepStrictEqual([...next.entries()], [['Sand', 1]]);
      assert.deepStrictEqual([...outer.keys()].sort(), ['Gravel', 'Moss', 'Mud']);
      assert.ok(Math.abs(outer.get('Moss')! - 0.5) < 0.12, `Moss ${outer.get('Moss')}`);
      assert.ok(outer.get('Gravel')! > 0.1 && outer.get('Mud')! > 0.1);
    });

    test('a band under full cover leaves its share of the ground as it was', () => {
      const { mix } = resolveTextureMix({ ...part, textures: [{ name: 'Sand', weight: 40, band: 0 }, { name: 'Moss', weight: 100, band: 1 }] }, CLASSES, 99, bands);
      let none = 0;

      for (let x = 0; x < 6400; x++) {
        none += pickBandedClass(mix, FLAT_GROUND, x % 80, Math.floor(x / 80), 0.1) ? 0 : 1;
      }
      assert.ok(Math.abs(none / 6400 - 0.6) < 0.12, `${none / 6400} left as it was`);
    });

    test('a ragged border wanders, a clean one stays a ring', () => {
      const bandsAlong = (ragged: number) => Array.from({ length: 200 }, (_, x) => findBand({ edges: [0.5, 1], ragged }, 0.45, x, 3, 77));

      assert.ok(bandsAlong(0).every((band) => band === 0));
      assert.ok(bandsAlong(100).includes(0) && bandsAlong(100).includes(1));
    });
  });

  suite('path stroke', () => {
    const width = 40;
    const height = 14;
    const paintStroke = (mode: 'radial' | 'path', textures: BrushTexturePart['textures']) => {
      const heights = { width, height, border: 0, boundaries: [], samples: new Uint16Array(width * height) } as unknown as HeightsView;
      const tiles = Uint16Array.from({ length: width * height }, (_, at) => getStampedTile(GRASS, at % width, Math.floor(at / width)));
      const textureCells = {
        tiles,
        blends: new Uint32Array(width * height),
        extraBlends: new Uint32Array(width * height),
        cliffs: new Uint32Array(width * height),
        textureClasses: CLASSES,
        blendRecords: [] as MapBlendRecord[],
        cliffRecords: [],
      };
      const terrain = { textures: textureCells, verticalScale: 1, passability: { version: 18, planes: 6, flags: new Uint8Array(width * height) } } as unknown as TerrainView;
      const mapBrush = brush({ texture: { textures, edge: 'hard', radiusScale: 1 }, bands: { mode, edges: [0.4, 1], ragged: 0, density: [100, 100] } });
      const paint = createTexturePaint({
        brush: { size: 4, strength: 1, softEdge: 0, shape: 'circle', falloff: 'hard' },
        getHeights: () => heights,
        getTerrain: () => terrain,
        getEditRefusal: () => undefined,
        getTextureClass: () => undefined,
        getEdge: () => 'hard',
        getMapBrush: () => mapBrush,
        onPicked: () => {},
        send: () => {},
        onChange: () => {},
      });

      paint.begin([8, 7], false);
      for (let x = 8; x <= 30; x++) {
        paint.dab([x, 7], false);
      }
      paint.end([30, 7]);

      const layout = createTileLayout(CLASSES);

      return (x: number, y: number) => CLASSES[layout.getCell(textureCells.tiles[y * width + x])!.textureClass].name;
    };
    const ROAD: BrushTexturePart['textures'] = [
      { name: 'Gravel', weight: 100, band: 0 },
      { name: 'Moss', weight: 100, band: 1 },
    ];

    test('a cell the middle band took is not painted over by a later dab\'s outer band', () => {
      const classAt = paintStroke('path', ROAD);

      for (let x = 8; x <= 30; x++) {
        assert.strictEqual(classAt(x, 7), 'Gravel', `the middle line at ${x}`);
        assert.strictEqual(classAt(x, 10), 'Moss', `the verge at ${x}`);
        assert.strictEqual(classAt(x, 4), 'Moss', `the other verge at ${x}`);
      }
      assert.strictEqual(classAt(5, 7), 'Moss', 'the start cap behind the first dab');
      assert.strictEqual(classAt(8, 2), 'Grass', 'outside the stroke');
    });

    test('radial dabs paint over each other, so the line ends in the last dab\'s outer band', () => {
      const classAt = paintStroke('radial', ROAD);

      assert.strictEqual(classAt(30, 7), 'Gravel');
      assert.strictEqual(classAt(20, 7), 'Moss');
    });

    test('a middle band with no texture shows the ground from before the stroke, not the outer band laid there first', () => {
      const classAt = paintStroke('path', [{ name: 'Moss', weight: 100, band: 1 }]);

      for (let x = 9; x <= 30; x++) {
        assert.strictEqual(classAt(x, 7), 'Grass', `the middle line at ${x}`);
      }
      assert.strictEqual(classAt(20, 10), 'Moss');
    });
  });

  suite('objects', () => {
    const row = (template: string, band?: number): ScatterRow => ({ ...createScatterRow(template), ...(band !== undefined && { band }) });
    const dab = (changes: Partial<ScatterDab>): ScatterDab => ({
      centre: [1000, 1000],
      options: { ...DEFAULT_SCATTER_OPTIONS, size: 80, density: 30, spacing: 2, edgeFalloff: 0 },
      rows: [row('Reeds', 1), row('Lily', 0), row('Stone')],
      seed: 3,
      clusterSeed: 4,
      ground: { getHeight: () => 0, getSlope: () => 0, isWet: () => false, isOnRoad: () => false },
      hash: createSpatialHash(),
      getClearance: () => 1,
      admit: () => undefined,
      maxCount: 2000,
      ...changes,
    });
    const getBand = (x: number, y: number) => (Math.hypot(x - 1000, y - 1000) < 40 ? 0 : 1);
    const distance = (placement: { x: number; y: number }) => Math.hypot(placement.x - 1000, placement.y - 1000);

    test('a row lays only in its band, a row with no band in every band', () => {
      const { placements } = planScatterDab(dab({ getBand }));
      const of = (template: string) => placements.filter((placement) => placement.template === template);

      assert.ok(of('Reeds').length > 5 && of('Lily').length > 5);
      assert.ok(of('Reeds').every((placement) => distance(placement) >= 40), 'reeds in the outer band only');
      assert.ok(of('Lily').every((placement) => distance(placement) < 40), 'lilies in the middle band only');
      assert.ok(of('Stone').some((placement) => distance(placement) < 40) && of('Stone').some((placement) => distance(placement) >= 40));
    });

    test('a point with no band yet is left for another dab, and a band at no density lays nothing', () => {
      const behind = planScatterDab(dab({ getBand: (x, y) => (x > 1000 ? undefined : getBand(x, y)) }));

      assert.ok(behind.placements.length > 5);
      assert.ok(behind.placements.every((placement) => placement.x <= 1000));

      const bare = planScatterDab(dab({ getBand, bandDensity: [100, 0] }));

      assert.ok(bare.placements.every((placement) => distance(placement) < 40));
    });

    test('the ruler measures from the line drawn and tells which side of a dab is ahead', () => {
      const ruler = createBandRuler('path', 100, 100);

      [10, 12, 14, 16].forEach((x) => ruler.moveTo([x, 50]));
      assert.strictEqual(ruler.measure(11, 53), 3, 'from the line, not the last dab');
      assert.ok(!ruler.isAhead(15, 60, 3) && ruler.isAhead(17, 40, 3));
      assert.ok(ruler.isAhead(11, 50, 0) && !ruler.isAhead(9, 50, 0), 'the first dab looks along the first segment');
    });
  });
});
