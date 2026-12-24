import { parseAptMovie } from '../../formats/apt/aptMovie';
/// <reference lib="dom" />
import * as assert from 'assert';
import { createAptMovie } from '../../formats/apt/aptCreate';
import { parseConst } from '../../formats/apt/aptMovie';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import { AptImage } from '../../formats/apt/writer/aptImage';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import type { Character, Frame, FrameItem } from '../../formats/apt/aptMovie';
import type { PageMovie } from '../../webview/apt/protocol';
import { state } from '../../webview/apt/state';
import { getComponentName, getInstanceName, describeOrigin } from '../../webview/apt/componentNames';
import { countUsesHere, getAssetGroup } from '../../webview/apt/componentUses';
import { matchesFilter } from '../../webview/apt/characterGroups';
import { findMatches } from '../../webview/apt/findMatches';
import { isWithin, pathChain, parentPath } from '../../webview/apt/focus';
import { listLayerRows } from '../../webview/apt/layerRows';
import { buildMovieIndex } from '../../webview/apt/movieIndex';
import { Player } from '../../webview/apt/player';
import { resolve } from '../../webview/apt/resolve';
import { requireWithVscode } from './requireWithVscode';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createAptMovieCatalogue } = requireWithVscode({ FileType: { File: 1, Directory: 2 }, EventEmitter: class {} }, () => require('../../features/apt/aptMovieCatalogue') as typeof import('../../features/apt/aptMovieCatalogue'));

const at = { offset: 0 };
let offset = 1;
const place = (depth: number, character: number, name?: string): FrameItem => ({
  type: 'placeObject',
  offset: offset++,
  flags: 2,
  depth,
  character,
  ...(name ? { name } : {}),
});
const label = (text: string): FrameItem => ({ type: 'frameLabel', offset: offset++, label: text, flags: 0, frame: 0 });

const movieOf = (name: string, characters: unknown[], frames: Frame[], extra: Partial<PageMovie>): PageMovie =>
  ({
    name,
    characters: characters.map((character, id) => ({ id, ...at, ...(character as object) }) as Character),
    frames,
    spriteFrames: {},
    imports: [],
    exports: [],
    shapes: {},
    imageTextures: {},
    imageLocations: {},
    behaviours: {},
    ...extra,
  }) as unknown as PageMovie;

const setUp = () => {
  const source = movieOf(
    'MenuExport',
    [
      { type: 'movie' },
      {
        type: 'button',
        records: [{ flags: 1, character: 2, depth: 1, matrix: [1, 0, 0, 1], translate: [0, 0] }],
        actions: [],
      },
      { type: 'shape', bounds: [0, 0, 10, 10] },
    ],
    [{ items: [] }],
    { exports: [{ name: 'GenericButton_Med', character: 1 }] },
  );
  const main = movieOf(
    'MainMenu',
    [
      { type: 'movie' },
      { type: 'sprite', frameCount: 1 },
      { type: 'placeholder' },
      { type: 'editText', variable: 'Heading', text: 'MAIN MENU' },
      { type: 'shape', bounds: [0, 0, 1, 1] },
      { type: 'sprite', frameCount: 1 },
    ],
    [
      { items: [label('_show'), place(1, 1, 'Buttons'), place(2, 3, 'Title')] },
      { items: [label('_reshow')] },
    ],
    {
      spriteFrames: {
        1: [{ items: [place(1, 2, 'SoloPlay'), place(2, 2, 'QuitMainMenu')] }],
        5: [{ items: [] }],
      },
      imports: [{ movie: 'MenuExport', name: 'GenericButton_Med', character: 2 }],
    },
  );

  state.movie = main;
  state.library = new Map([['menuexport', source]]);
  return { main, source };
};

suite('APT editor navigation', () => {
  test('components are named by export, import, field, instance name, then type', () => {
    const { main, source } = setUp();

    assert.strictEqual(getComponentName(main, 2), 'GenericButton_Med');
    assert.strictEqual(getComponentName(main, 1), 'Buttons');
    assert.strictEqual(getComponentName(main, 3), 'Heading');
    assert.strictEqual(getComponentName(main, 4), 'Shape 4');
    assert.strictEqual(getComponentName(source, 1), 'GenericButton_Med');
  });

  test('the layers tree shows what the player shows by name, with where it comes from', () => {
    const { main } = setUp();
    const player = new Player(main, 0, { resolve, scripts: false, rootScripts: false });
    const rows = listLayerRows(player.root, main, () => true);
    const quit = rows.find((row) => row.name === 'QuitMainMenu')!;

    assert.deepStrictEqual(
      rows.slice(0, 4).map((row) => [row.level, row.name]),
      [
        [0, 'MainMenu'],
        [1, 'Buttons'],
        [2, 'SoloPlay'],
        [3, 'Shape 2'],
      ],
    );
    assert.strictEqual(quit.detail, 'Button GenericButton_Med · from MenuExport');
    assert.strictEqual(quit.isImported, true);
    assert.deepStrictEqual(
      listLayerRows(player.root, main, () => false, 'quit').map((row) => row.name),
      ['MainMenu', 'Buttons', 'QuitMainMenu'],
    );

    const found = player.find(quit.path)!;

    assert.strictEqual(getInstanceName(found), 'QuitMainMenu');
    assert.strictEqual(describeOrigin(found, main), 'Button GenericButton_Med · from MenuExport');
  });

  test('a component counts the places using it, and one nothing uses is unused', () => {
    const { main, source } = setUp();

    assert.strictEqual(countUsesHere(main, main, 2), 2);
    assert.strictEqual(countUsesHere(main, source, 1), 2);
    assert.strictEqual(getAssetGroup(main, 2), 'imported');
    assert.strictEqual(getAssetGroup(main, 1), 'here');
    assert.strictEqual(getAssetGroup(main, 5), 'unused');
  });

  test('the asset filter matches the instance names a component is placed under', () => {
    const row = { id: 2, kind: 'imports' as const, name: 'GenericButton_Med', detail: 'MenuExport' };

    assert.ok(matchesFilter(row, 'quit', ['SoloPlay', 'QuitMainMenu']));
    assert.ok(!matchesFilter(row, 'quit', ['SoloPlay']));
  });

  test('find reaches instance names, components, labels and texts, with the way to each', () => {
    const { main } = setUp();
    const { items } = buildMovieIndex(main);
    const quit = findMatches(items, 'quit');

    assert.deepStrictEqual(quit.map((each) => each.kind), ['instance', 'component']);
    assert.deepStrictEqual(quit[0].target?.chain, [
      { key: '1', frame: 0 },
      { key: '2', frame: 0 },
    ]);

    const reshow = findMatches(items, '_reshow')[0];

    assert.strictEqual(reshow.kind, 'label');
    assert.deepStrictEqual(reshow.target, { chain: [], frame: 1 });
    assert.strictEqual(findMatches(items, 'main menu').find((each) => each.kind === 'text')?.title, 'MAIN MENU');
    assert.strictEqual(findMatches(items, 'genericbutton')[0].kind, 'component');
    assert.deepStrictEqual(findMatches(items, 'nothing here'), []);
  });

  test('paths know what is inside a component and how to get out', () => {
    assert.ok(isWithin('/4/1', '/4') && isWithin('/4', '/4') && !isWithin('/41', '/4'));
    assert.deepStrictEqual(pathChain('/4/b1'), ['', '/4', '/4/b1']);
    assert.strictEqual(parentPath('/4/b1'), '/4');
  });

  test('the picker knows the movies exports and who imports them', async () => {
    const build = (exports: string[], edits: AptEdit[]) => {
      const files = createAptMovie({ width: 8, height: 8, exports });
      const image = new AptImage(files.apt);
      const constFile = parseConst(files.constFile);

      edits.forEach((edit) => applyAptEdit(image, constFile.movieOffset, edit));
      return { image, constFile };
    };
    const documents = new Map([
      ['menuexport', build(['Button'], [])],
      ['mainmenu', build([], [{ kind: 'addImport', movie: 'MenuExport', name: 'Button' }])],
      ['other', build([], [])],
    ]);
    const catalogue = createAptMovieCatalogue({
      library: {
        listNames: async () => ['MainMenu', 'MenuExport', 'Other'],
        locate: async (name: string) => ({ uri: name.toLowerCase(), origin: '' }),
      } as never,
      findDocument: (key) => documents.get(key) as never,
      load: async () => assert.fail('every movie is open'),
    });

    assert.deepStrictEqual(await catalogue.listExports('MenuExport', {} as never), [{ name: 'Button', kind: 'sprite' }]);
    const menu = documents.get('mainmenu')!;
    const slot = parseAptMovie(menu.image.bytes, menu.constFile.movieOffset).imports[0].character;

    applyAptEdit(menu.image, menu.constFile.movieOffset, { kind: 'placeObject', timeline: 0, frame: 0, depth: 1, character: slot, translate: [0, 0], name: 'Ok' });

    const [importer] = await catalogue.findImporters('menuexport', 'button', {} as never);

    assert.strictEqual(importer.movie, 'MainMenu');
    assert.deepStrictEqual(importer.uses.map((use) => [use.name, use.depth]), [['Ok', 1]]);
    assert.deepStrictEqual(await catalogue.findImporters('menuexport', 'Panel', {} as never), []);
  });
});
