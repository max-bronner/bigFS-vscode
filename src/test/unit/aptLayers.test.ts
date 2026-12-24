import * as assert from 'assert';
import type { Character, Frame, FrameItem } from '../../formats/apt/aptMovie';
import { describeHover } from '../../webview/apt/describeHover';
import { describeHidden, listLayerRows } from '../../webview/apt/layerRows';
import type { LayerRow } from '../../webview/apt/layerRows';
import { Player } from '../../webview/apt/player';
import type { PageMovie } from '../../webview/apt/protocol';
import { resolve } from '../../webview/apt/resolve';
import { state } from '../../webview/apt/state';

let offset = 1;
const place = (depth: number, character: number, name: string, extra: object = {}): FrameItem => ({
  type: 'placeObject',
  offset: offset++,
  flags: 2,
  depth,
  character,
  name,
  ...extra,
});
const remove = (depth: number): FrameItem => ({ type: 'removeObject', offset: offset++, depth }) as FrameItem;
const framesOf = (...items: FrameItem[][]): Frame[] => items.map((each) => ({ items: each }) as Frame);
const record = (flags: number, character: number, depth: number) => ({
  flags,
  character,
  depth,
  matrix: [1, 0, 0, 1],
  translate: [0, 0],
});

const SPRITE = 1;
const SHAPE = 2;
const BUTTON = 3;
const OVER_SPRITE = 4;
const EMPTY = 5;

const movieOf = (name: string, characters: unknown[], extra: Partial<PageMovie>): PageMovie =>
  ({
    name,
    characters: characters.map((character, id) => ({ id, offset: 0, ...(character as object) }) as Character),
    frames: [],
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
  const main = movieOf(
    'Menu',
    [
      { type: 'movie' },
      { type: 'sprite' },
      { type: 'shape' },
      {
        type: 'button',
        records: [record(1, SHAPE, 1), record(2, OVER_SPRITE, 1), record(8, SHAPE, 2)],
        actions: [],
      },
      { type: 'sprite' },
      { type: 'sprite' },
    ],
    {
      frames: framesOf(
        [
          place(1, SPRITE, 'Panel'),
          place(2, BUTTON, 'Ok'),
          place(3, EMPTY, 'Nothing'),
          place(4, SHAPE, 'Faded', { colorTransform: 0, flags: 10 }),
          place(5, SPRITE, 'Scripted'),
        ],
        [remove(1), place(6, SHAPE, 'Later')],
      ),
      spriteFrames: {
        [SPRITE]: framesOf([place(1, SHAPE, 'Back')]),
        [OVER_SPRITE]: framesOf([place(1, SHAPE, 'Glow')]),
        [EMPTY]: framesOf([]),
      },
      exports: [{ name: 'PanelArt', character: SPRITE }],
    },
  );
  const player = new Player(main, 0, { resolve, scripts: false, rootScripts: false });
  const rows = (needle = '') => listLayerRows(player.root, main, () => true, needle);

  return { main, player, rows };
};

const named = (rows: LayerRow[], name: string) => rows.find((row) => row.name === name)!;
const at = (rows: LayerRow[], path: string) => rows.find((row) => row.path === path)!;

suite('APT layers tree', () => {
  test('everything on the current frame and state is listed plain', () => {
    const rows = setUp().rows();

    assert.strictEqual(named(rows, 'Panel').isHidden, false);
    assert.strictEqual(named(rows, 'Back').isHidden, false);
    assert.strictEqual(named(rows, 'Ok').isHidden, false);
  });

  test('a placement of another frame is greyed with its frame, and showing it plays there', () => {
    const { player, rows } = setUp();
    const later = named(rows(), 'Later');

    assert.strictEqual(later.reason, 'frame');
    assert.strictEqual(describeHidden(later), 'Hidden: not on the current frame (placed on frame 1)');
    assert.deepStrictEqual(later.reveal, { path: '/6', steps: [{ path: '', frame: 1 }] });
    player.goTo(player.root, 1, false);
    assert.strictEqual(named(rows(), 'Later').reason, undefined);
    assert.strictEqual(named(rows(), 'Panel').reason, 'frame');
    assert.strictEqual(named(rows(), 'Back').reason, 'inside');
  });

  test('records of other button states and the hit area are greyed, and a state can be held', () => {
    const { player, rows } = setUp();
    const greyed = rows().filter((row) => row.reveal && row.level === 2);
    const over = greyed.find((row) => row.reason === 'state')!;
    const hit = greyed.find((row) => row.reason === 'hit')!;

    assert.strictEqual(describeHidden(over), 'Hidden: another button state (shown when over)');
    assert.strictEqual(describeHidden(hit), "Hidden: the button's hit area, never drawn");
    assert.deepStrictEqual(over.reveal, { path: '/2/b1', steps: [{ path: '/2', state: 2 }] });
    assert.deepStrictEqual(hit.reveal, { path: '/2', steps: [] });
    player.force(player.find('/2')!, 2);
    assert.strictEqual(player.find('/2/b1')!.placed, OVER_SPRITE);
    assert.strictEqual(named(rows(), 'Glow').reason, undefined);
  });

  test('alpha 0, a script hiding or removing, and an empty clip each say so', () => {
    const { player, rows } = setUp();

    assert.strictEqual(describeHidden(at(rows(), '/4')), 'Hidden: alpha 0');
    assert.strictEqual(describeHidden(named(rows(), 'Nothing')), 'Hidden: empty, nothing in it now');
    player.find('/5')!.visible = false;
    assert.strictEqual(describeHidden(named(rows(), 'Scripted')), 'Hidden: set invisible by a script');
    assert.strictEqual(rows().find((row) => row.path === '/5/1')!.reason, 'inside');
    player.remove(player.find('/1')!);
    assert.strictEqual(describeHidden(named(rows(), 'Panel')), 'Hidden: taken off the stage by a script');
  });

  test('a filter finds what is not on the stage, and the movie is not changed', () => {
    const { main, rows } = setUp();
    const before = JSON.stringify(main);

    assert.deepStrictEqual(rows('glow').map((row) => row.name), ['Menu', 'Ok', 'Sprite 4', 'Glow']);
    assert.strictEqual(JSON.stringify(main), before);
  });

  test('a hover names the character, its id and type, and where it comes from', () => {
    const source = movieOf('Parts', [{ type: 'movie' }, { type: 'shape' }], {
      exports: [{ name: 'Ready', character: 1 }],
    });
    const shown = movieOf('Menu', [{ type: 'movie' }, { type: 'placeholder' }, { type: 'shape' }, { type: 'placeholder' }], {
      imports: [
        { movie: 'Parts', name: 'Ready', character: 1 },
        { movie: 'Gone', name: 'Lost', character: 3 },
      ] as never,
    });

    state.library.set('parts', source);
    assert.strictEqual(describeHover(shown, shown, 2, 'Back'), 'Back\n#2 · Shape\nFrom this movie');
    assert.strictEqual(describeHover(shown, shown, 1, 'Start').split('\n')[0], 'Start (Ready)');
    assert.strictEqual(describeHover(shown, shown, 1).split('\n')[2], 'Imported from Parts: #1 there, exported as Ready (slot #1 here)');
    assert.strictEqual(describeHover(shown, source, 1), 'Ready\n#1 · Shape\nImported from Parts: #1 there, exported as Ready');
    assert.strictEqual(describeHover(shown, shown, 3).split('\n')[2], 'Imported from Gone as Lost: not found');
    state.library.delete('parts');
  });
});
