import * as assert from 'assert';
import { addToBrush, createBrushFrom, describeBrushAddOutcome, readBrushAdditions, weighTemplates } from '../../game/mapbrush/addToBrush';
import { captureMapBrush } from '../../game/mapbrush/captureBrush';
import type { CaptureGround, CapturedObject } from '../../game/mapbrush/captureBrush';
import { DEFAULT_SCATTER_OPTIONS, MAX_BRUSH_ROWS, MAX_BRUSH_TEXTURES, MAX_MAP_BRUSHES, createScatterRow, getNewTextureWeight } from '../../game/mapbrush/mapBrush';
import type { MapBrush } from '../../game/mapbrush/mapBrush';
import {
  MAP_PALETTE_VERSION,
  MAX_PALETTE_DEPTH,
  appendPaletteEntries,
  getPaletteItem,
  insertPaletteItem,
  movePaletteItem,
  parseMapPalettes,
  readMapPalettes,
  removePaletteItem,
  renamePalette,
  toStoredPalettes,
} from '../../game/mapbrush/mapPalette';
import type { MapPalette } from '../../game/mapbrush/mapPalette';
import { readEditorSorting, readParent, readTemplateSortings } from '../../features/map/templateSortings';
import { formatSorting, groupTemplates } from '../../webview/map/templatePicker';

const square = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

const tree = (x: number, y: number, angle = 0, scale = 1, template = 'TreeA'): CapturedObject => ({ template, x, y, angle, scale });

const ground: CaptureGround = {
  width: 20,
  height: 20,
  border: 0,
  getClass: (x) => (x < 10 ? 0 : x < 15 ? 2 : 1),
  classNames: ['GrassA', 'ForestFloor', 'Mud'],
};

suite('Map brush tools', () => {
  suite('capture area', () => {
    test('rows weigh each template by its count against the most common, with its scale range', () => {
      const objects = [tree(10, 10, 0, 0.8), tree(30, 30, 1.3, 1.2), tree(50, 50, 2.9), tree(70, 70, 0.4, 1, 'RockB'), tree(500, 500, 0, 1, 'Outside')];
      const brush = captureMapBrush('Wood', square(0, 0, 100, 100), objects, undefined);

      assert.deepStrictEqual(
        brush.rows.map((row) => [row.template, row.weight, row.scaleMin, row.scaleMax]),
        [
          ['TreeA', 100, 0.8, 1.2],
          ['RockB', 33, 1, 1],
        ],
      );
      assert.strictEqual(brush.rows[0].rotation, 'random');
      assert.strictEqual(brush.options.density, 4);
      assert.strictEqual(brush.texture, undefined);
    });

    test('turns are read as Fixed when alike, Snap when on quarter turns, else Random', () => {
      const fixed = captureMapBrush('F', square(0, 0, 100, 100), [tree(10, 10, 1), tree(40, 40, 1 + 0.001)], undefined);
      const snap = captureMapBrush('S', square(0, 0, 100, 100), [tree(10, 10, 0), tree(40, 40, Math.PI / 2), tree(70, 70, Math.PI)], undefined);

      assert.deepStrictEqual([fixed.rows[0].rotation, fixed.rows[0].degrees], ['fixed', 57]);
      assert.deepStrictEqual([snap.rows[0].rotation, snap.rows[0].degrees], ['snap', 90]);
    });

    test('textures weigh by the share of the area cells they cover, those under 3% left out', () => {
      const brush = captureMapBrush('Ground', square(0, 0, 200, 200), [], ground);

      assert.deepStrictEqual(brush.texture?.textures, [
        { name: 'GrassA', weight: 50 },
        { name: 'Mud', weight: 25 },
        { name: 'ForestFloor', weight: 25 },
      ]);
      assert.strictEqual(brush.rows.length, 0);

      const sliver = captureMapBrush('Edge', square(0, 0, 110, 200), [], ground);

      assert.deepStrictEqual(sliver.texture?.textures.map((texture) => texture.name), ['GrassA', 'Mud']);
    });

    test('sounds and system objects are left out', () => {
      const sortings: Record<string, string> = { Birds: 'AUDIO', Farm: 'system', TreeA: 'SHRUBBERY' };
      const objects = [tree(10, 10), tree(20, 20, 0, 1, 'Birds'), tree(30, 30, 0, 1, 'Farm')];

      assert.deepStrictEqual(captureMapBrush('A', square(0, 0, 100, 100), objects, undefined, (name) => sortings[name]).rows.map((row) => row.template), ['TreeA']);
    });

    test('the spacing kept is read from how close the instances stand', () => {
      const objects = Array.from({ length: 25 }, (_, at) => tree((at % 5) * 20 + 10, Math.floor(at / 5) * 20 + 10));
      const brush = captureMapBrush('Grid', square(0, 0, 100, 100), objects, undefined);

      assert.strictEqual(brush.options.spacing, 20);
    });
  });

  suite('row defaults', () => {
    test('a new row suits its editor sorting: growing things vary, structures stand square', () => {
      assert.deepStrictEqual(createScatterRow('TreeA', 'SHRUBBERY'), { template: 'TreeA', weight: 50, rotation: 'random', degrees: 90, scaleMin: 0.85, scaleMax: 1.15 });
      assert.deepStrictEqual(createScatterRow('Rock', 'misc_natural').scaleMax, 1.15);
      assert.deepStrictEqual(createScatterRow('Hut', 'STRUCTURE'), { template: 'Hut', weight: 50, rotation: 'snap', degrees: 90, scaleMin: 1, scaleMax: 1 });
      assert.deepStrictEqual(createScatterRow('Thing'), { template: 'Thing', weight: 50, rotation: 'random', degrees: 90, scaleMin: 1, scaleMax: 1 });
      assert.deepStrictEqual([getNewTextureWeight(0), getNewTextureWeight(1), getNewTextureWeight(3)], [100, 50, 50]);
    });
  });

  suite('template sortings', () => {
    test('read from the definition, else its nearest ancestor, and a loop of parents ends', async () => {
      const definitions: Record<string, string[]> = {
        treea: ['Object TreeA', '  EditorSorting = SHRUBBERY', '  Draw = W3DTreeDraw ModuleTag_01', '  End', 'End'],
        treeb: ['ChildObject TreeB TreeA', 'End'],
        reskin: ['ObjectReskin Reskin TreeB', 'End'],
        loopa: ['ChildObject LoopA LoopB', 'End'],
        loopb: ['ChildObject LoopB LoopA', 'End'],
        bare: ['Object Bare', 'End'],
      };
      const reads: string[] = [];
      const sortings = await readTemplateSortings(['TreeA', 'TreeB', 'Reskin', 'LoopA', 'Bare', 'Missing'], async (name) => {
        reads.push(name.toLowerCase());
        return definitions[name.toLowerCase()];
      });

      assert.deepStrictEqual(sortings, { TreeA: 'SHRUBBERY', TreeB: 'SHRUBBERY', Reskin: 'SHRUBBERY' });
      assert.strictEqual(reads.filter((name) => name === 'treea').length, 1);
      assert.strictEqual(readEditorSorting(['Object X', ' ; EditorSorting = UNIT', '  editorsorting   = misc_natural']), 'MISC_NATURAL');
      assert.strictEqual(readParent('ChildObject A B'), 'B');
      assert.strictEqual(readParent('Object A'), undefined);
    });

    test('the picker groups by sorting, the brush makers first, Other last, and a search caps its results', () => {
      const sortings: Record<string, string> = { Oak: 'SHRUBBERY', Rock: 'MISC_NATURAL', Hut: 'STRUCTURE', Ent: 'UNIT', Sky: 'SKYBOXES' };
      const { groups } = groupTemplates(['Ent', 'Hut', 'Oak', 'Rock', 'Sky', 'Thing'], (name) => sortings[name], '');

      assert.deepStrictEqual(
        groups.map((group) => group.label),
        ['Shrubbery', 'Misc natural', 'Structure', 'Unit', 'Skyboxes', 'Other'],
      );
      assert.strictEqual(formatSorting('MISC_MAN_MADE'), 'Misc man made');

      const searched = groupTemplates(['OakA', 'OakB', 'OakC', 'Rock'], () => undefined, 'oak', 2);

      assert.strictEqual(searched.matched, 3);
      assert.deepStrictEqual(searched.groups[0].templates, ['OakA', 'OakB']);
    });
  });

  suite('palettes', () => {
    const trees = (): MapPalette => ({
      kind: 'palette',
      name: 'Trees',
      items: [
        { kind: 'template', name: 'TreeA' },
        { kind: 'palette', name: 'Pines', items: [{ kind: 'template', name: 'PineA' }] },
        { kind: 'texture', name: 'ForestFloor' },
      ],
    });

    test('nested palettes store with their version and read back the same; a bare list reads as version 1', () => {
      const palettes = [trees(), { kind: 'palette' as const, name: 'Brushes', items: [{ kind: 'brush' as const, name: 'Forest' }] }];
      const stored = JSON.parse(JSON.stringify(toStoredPalettes(palettes)));

      assert.strictEqual(stored.version, MAP_PALETTE_VERSION);
      assert.deepStrictEqual(readMapPalettes(stored), { palettes });
      assert.deepStrictEqual(readMapPalettes(palettes), { palettes });
      assert.deepStrictEqual(parseMapPalettes(JSON.stringify({ bigfsMapPalettes: 1, palettes })), { palettes });
    });

    test('bad palettes are refused with a message: too deep, bad items, bad names, not JSON', () => {
      let deep: MapPalette = { kind: 'palette', name: 'Leaf', items: [] };

      for (let level = 0; level < MAX_PALETTE_DEPTH; level++) {
        deep = { kind: 'palette', name: `Level ${level}`, items: [deep] };
      }
      for (const bad of [[deep], [{ kind: 'palette', name: 'A', items: [{ kind: 'model', name: 'x' }] }], [{ kind: 'palette', name: '', items: [] }], [{ kind: 'palette', name: 'A', items: 'x' }], 7]) {
        assert.ok('error' in readMapPalettes(bad), JSON.stringify(bad).slice(0, 60));
      }
      assert.ok('error' in parseMapPalettes('{'));
    });

    test('items are inserted without doubling, moved between palettes and in order, removed and renamed', () => {
      const palettes = [trees()];
      const added = insertPaletteItem(palettes, [0, 1], 0, { kind: 'template', name: 'PineB' });

      assert.ok('palettes' in added);
      assert.deepStrictEqual((getPaletteItem(added.palettes, [0, 1]) as MapPalette).items.map((item) => item.name), ['PineB', 'PineA']);

      const again = insertPaletteItem(added.palettes, [0, 1], 2, { kind: 'template', name: 'pineb' });

      assert.ok('palettes' in again);
      assert.deepStrictEqual((getPaletteItem(again.palettes, [0, 1]) as MapPalette).items.map((item) => item.name), ['PineA', 'pineb']);

      const moved = movePaletteItem(palettes, [0, 0], [0, 1], 1);

      assert.ok('palettes' in moved);
      assert.deepStrictEqual(moved.palettes[0].items.map((item) => item.name), ['Pines', 'ForestFloor']);
      assert.deepStrictEqual((moved.palettes[0].items[0] as MapPalette).items.map((item) => item.name), ['PineA', 'TreeA']);

      const reordered = movePaletteItem(palettes, [0, 2], [0], 0);

      assert.ok('palettes' in reordered);
      assert.deepStrictEqual(reordered.palettes[0].items.map((item) => item.name), ['ForestFloor', 'TreeA', 'Pines']);

      assert.ok('error' in movePaletteItem(palettes, [0], [0, 1], 0), 'a palette into itself');
      assert.ok('error' in insertPaletteItem(palettes, [], 0, { kind: 'template', name: 'Loose' }), 'an entry outside every palette');
      assert.deepStrictEqual(removePaletteItem(palettes, [0, 1])[0].items.map((item) => item.name), ['TreeA', 'ForestFloor']);

      const renamed = renamePalette(palettes, [0, 1], 'Conifers');

      assert.ok('palettes' in renamed && getPaletteItem(renamed.palettes, [0, 1])?.name === 'Conifers');
      assert.ok('error' in renamePalette(palettes, [0, 0], 'Not a palette'));
      assert.deepStrictEqual(palettes, [trees()]);
    });

    test('Add object and Add selected append to a palette, leaving an entry it holds where it stands (key test)', () => {
      const palettes = [trees()];
      const result = appendPaletteEntries(palettes, [0], [
        { kind: 'texture', name: 'Mud' },
        { kind: 'template', name: 'treea' },
        { kind: 'template', name: 'RockA' },
      ]);

      assert.ok('palettes' in result);
      assert.deepStrictEqual(result.palettes[0].items.map((item) => item.name), ['TreeA', 'Pines', 'ForestFloor', 'Mud', 'RockA']);
      assert.deepStrictEqual([result.added, result.present], [['Mud', 'RockA'], ['treea']]);
      const nested = appendPaletteEntries(palettes, [0, 1], [{ kind: 'template', name: 'PineB' }]);

      assert.ok('palettes' in nested);
      assert.deepStrictEqual((getPaletteItem(nested.palettes, [0, 1]) as MapPalette).items.map((item) => item.name), ['PineA', 'PineB']);
      assert.ok('error' in appendPaletteEntries(palettes, [], [{ kind: 'template', name: 'Loose' }]));
      assert.ok('error' in appendPaletteEntries(palettes, [0, 0], [{ kind: 'template', name: 'IntoAnEntry' }]));
      assert.deepStrictEqual(palettes, [trees()]);
    });
  });

  suite('adding to a map brush', () => {
    const sortings: Record<string, string> = { treea: 'SHRUBBERY', barn: 'STRUCTURE', birds: 'AUDIO', marker: 'SYSTEM' };
    const getSorting = (template: string) => sortings[template.toLowerCase()];
    const forest = (): MapBrush => ({
      name: 'Forest',
      rows: [{ template: 'TreeA', weight: 50, rotation: 'random', degrees: 90, scaleMin: 0.85, scaleMax: 1.15 }],
      options: { ...DEFAULT_SCATTER_OPTIONS },
    });

    test('the selection weighs each template by how often it is selected, sounds and system objects left out (key test)', () => {
      assert.deepStrictEqual(weighTemplates(['RockA', 'TreeB', 'rocka', 'Birds', 'RockA', 'TreeB', 'Marker', 'Barn', 'RockA'], getSorting), [
        { template: 'RockA', weight: 100 },
        { template: 'TreeB', weight: 50 },
        { template: 'Barn', weight: 25 },
      ]);
      assert.deepStrictEqual(weighTemplates(['Birds'], getSorting), []);
      assert.strictEqual(weighTemplates([...Array<string>(1000).fill('RockA'), 'TreeB'], getSorting)[1].weight, 1);
    });

    test('Add selection adds new templates at their weights with the settings their sortings suit, and keeps the rows the brush holds (key test)', () => {
      const brush = forest();
      const outcome = addToBrush(brush, { templates: [{ template: 'treea', weight: 100 }, { template: 'Barn', weight: 40 }, { template: 'RockA' }], textures: [] }, getSorting);

      assert.deepStrictEqual(
        outcome.brush.rows.map((row) => [row.template, row.weight, row.rotation, row.scaleMin]),
        [
          ['TreeA', 50, 'random', 0.85],
          ['Barn', 40, 'snap', 1],
          ['RockA', 50, 'random', 1],
        ],
      );
      assert.deepStrictEqual([outcome.added, outcome.present, outcome.overCap], [['Barn', 'RockA'], ['treea'], 0]);
      assert.strictEqual(describeBrushAddOutcome(outcome), 'Added 2 to Forest · 1 in it already');
      assert.deepStrictEqual(brush, forest(), 'the brush given is left as it was');
    });

    test('a dropped texture joins the texture part, the first covering all and each after half; a full brush counts what it leaves out', () => {
      const first = addToBrush(forest(), { templates: [], textures: ['Mud', 'Grass', 'mud'] }, getSorting);

      assert.deepStrictEqual(first.brush.texture?.textures, [
        { name: 'Mud', weight: getNewTextureWeight(0) },
        { name: 'Grass', weight: getNewTextureWeight(1) },
      ]);
      assert.strictEqual(first.brush.texture?.edge, 'noise');
      assert.deepStrictEqual(first.present, ['mud']);

      const full: MapBrush = {
        ...forest(),
        rows: Array.from({ length: MAX_BRUSH_ROWS }, (_, at) => createScatterRow(`Tree${at}`)),
        texture: { edge: 'hard', radiusScale: 1, textures: Array.from({ length: MAX_BRUSH_TEXTURES }, (_, at) => ({ name: `Ground${at}`, weight: 10 })) },
      };
      const over = addToBrush(full, { templates: [{ template: 'RockA' }], textures: ['Mud'] }, getSorting);

      assert.deepStrictEqual([over.added, over.overCap], [[], 2]);
      assert.strictEqual(over.brush.texture?.edge, 'hard');
      assert.match(describeBrushAddOutcome(over), /^Nothing new for Forest · 2 past its limit/);
    });

    test('a dropped palette adds every object and texture it holds; a dropped map brush adds nothing (key test)', () => {
      assert.deepStrictEqual(readBrushAdditions({ kind: 'template', name: 'TreeA' }), { templates: [{ template: 'TreeA' }], textures: [] });
      assert.deepStrictEqual(readBrushAdditions({ kind: 'brush', name: 'Forest' }), { templates: [], textures: [] });
      assert.deepStrictEqual(
        readBrushAdditions({
          kind: 'palette',
          name: 'Trees',
          items: [
            { kind: 'template', name: 'TreeA' },
            { kind: 'palette', name: 'Ground', items: [{ kind: 'texture', name: 'Mud' }, { kind: 'brush', name: 'Forest' }] },
          ],
        }),
        { templates: [{ template: 'TreeA' }], textures: ['Mud'] },
      );
    });

    test('a drop on the list makes a new brush named after what was dropped, refused past the brush limit', () => {
      const made = createBrushFrom({ templates: [], textures: ['Mud'] }, [{ ...forest(), name: 'Mud' }], getSorting);

      assert.ok('brush' in made);
      assert.deepStrictEqual([made.brush.name, made.brush.rows, made.brush.texture?.textures], ['Mud 2', [], [{ name: 'Mud', weight: 100 }]]);
      assert.deepStrictEqual(made.brush.options, DEFAULT_SCATTER_OPTIONS);

      const tree = createBrushFrom({ templates: [{ template: 'TreeA' }], textures: [] }, [], getSorting);

      assert.ok('brush' in tree);
      assert.deepStrictEqual(tree.brush.rows, [createScatterRow('TreeA', 'SHRUBBERY')]);
      assert.ok('error' in createBrushFrom({ templates: [], textures: [] }, [], getSorting));
      assert.ok('error' in createBrushFrom({ templates: [{ template: 'TreeA' }], textures: [] }, Array.from({ length: MAX_MAP_BRUSHES }, (_, at) => ({ ...forest(), name: `B${at}` })), getSorting));
    });
  });
});
