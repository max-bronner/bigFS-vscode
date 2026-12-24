import * as assert from 'assert';
import { parseAptMovie, parseConst, parseSpriteFrames } from '../../formats/apt/aptMovie';
import type { FrameItem } from '../../formats/apt/aptMovie';
import { replaceBlock } from '../../formats/apt/aptScript';
import { movieToText } from '../../formats/apt/text/fromMovie';
import { createScriptReader, printMovieFiles } from '../../formats/apt/text/movieText';
import { parseMovieText } from '../../formats/apt/text/parser';
import { planTextSaveFiles } from '../../formats/apt/text/save/saveFiles';
import { saveMovieText } from '../../formats/apt/text/save/saveMovieText';
import { TextSaveError } from '../../formats/apt/text/save/textSaveError';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import { AptImage } from '../../formats/apt/writer/aptImage';
import { buildFullMovie } from './aptMovieFixtures';

const open = () => {
  const { apt, constFile, offsets } = buildFullMovie();
  const movieOffset = parseConst(constFile).movieOffset;
  const image = new AptImage(apt);
  const edit = (change: AptEdit) => applyAptEdit(image, movieOffset, change);
  const movie = () => parseAptMovie(image.bytes, movieOffset);
  const frames = (id: number) => {
    const sprite = movie().characters[id];

    assert.ok(sprite.type === 'sprite');
    return parseSpriteFrames(image.bytes, sprite);
  };
  const section = (id: number) =>
    new RegExp(`^character ${id} [^]*?(?=^character|\\s*$(?![^]))`, 'm').exec(
      printMovieFiles(image.bytes, constFile),
    )![0];

  return { apt, constFile, offsets, image, movieOffset, edit, movie, frames, section };
};

type Place = Extract<FrameItem, { type: 'placeObject' }>;

suite('APT duplicates', () => {
  test('editing a duplicated sprite, its records and scripts, leaves the original as it was', () => {
    const { apt, constFile, image, movieOffset, edit, frames, section } = open();
    const original = section(4);
    const copy = edit({ kind: 'duplicateCharacter', id: 4 }).character!;
    const place = frames(copy)[0].items[0] as Place;

    assert.strictEqual(section(copy).replace(`character ${copy}`, 'character 4').trim(), original.trim());
    edit({ kind: 'placement', offset: place.offset, change: { depth: 30, name: 'other' } });
    edit({ kind: 'clipAction', offset: place.offset, index: 0, events: 4 });
    replaceBlock(image, movieOffset, place.clipActions![0].block, 'play();', parseConst(constFile).items);

    assert.strictEqual(section(4), original);
    assert.match(section(copy), /play\(\);/);
    assert.ok(image.length > apt.length);
  });

  test("a script of a duplicate is edited in the text view without touching the original's", () => {
    const { constFile, image, edit, section } = open();
    const copy = edit({ kind: 'duplicateCharacter', id: 4 }).character!;
    const apt = image.bytes;
    const items = parseConst(constFile).items;
    const before = movieToText(apt, constFile, createScriptReader(apt, items));
    const text = printMovieFiles(apt, constFile);
    const at = text.indexOf(`character ${copy} sprite`);
    const edited = text.slice(0, at) + text.slice(at).replace('```as\n', '```as\n          play();\n');
    const parsed = parseMovieText(edited);

    assert.deepStrictEqual(parsed.problems, []);

    const saved = saveMovieText(apt, constFile, before, parsed.movie);
    const after = printMovieFiles(saved.apt, saved.constBytes);

    assert.strictEqual(after.split('play();').length, 2);
    assert.ok(after.includes(section(4)));
  });

  test('a duplicated button and text keep their own records and scripts', () => {
    const { constFile, image, movieOffset, edit, movie, section } = open();
    const originals = [section(3), section(7)];
    const button = edit({ kind: 'duplicateCharacter', id: 3 }).character!;
    const text = edit({ kind: 'duplicateCharacter', id: 7 }).character!;
    const copy = movie().characters[button];

    assert.ok(copy.type === 'button');
    edit({ kind: 'buttonRecord', offset: copy.records[0].offset, depth: 40 });
    edit({ kind: 'buttonAction', id: button, index: 0, condition: 1 });
    replaceBlock(image, movieOffset, copy.actions[0].block, 'play();', parseConst(constFile).items);
    edit({ kind: 'textRecord', id: text, index: 0, change: { textHeight: 99 } });

    assert.deepStrictEqual([section(3), section(7)], originals);
  });

  test('a duplicated frame item keeps every field, and its clip scripts are its own', () => {
    const { constFile, offsets, image, movieOffset, edit, frames, section } = open();
    const source = frames(4)[0].items[0] as Place;

    edit({ kind: 'duplicateItem', timeline: 4, frame: 0, offset: offsets.place, change: { depth: 9 } });

    const copy = frames(4)[0].items.at(-1) as Place;
    const fields = ({ offset: _offset, depth: _depth, clipActions, ...rest }: Place) => ({
      ...rest,
      events: clipActions?.map((each) => each.events),
    });

    assert.strictEqual(copy.depth, 9);
    assert.deepStrictEqual(fields(copy), fields(source));
    assert.notStrictEqual(copy.clipActions![0].block, source.clipActions![0].block);

    replaceBlock(image, movieOffset, copy.clipActions![0].block, 'play();', parseConst(constFile).items);
    edit({ kind: 'addClipAction', offset: copy.offset, events: 8, block: copy.clipActions![0].block });

    const [first] = frames(4)[0].items as Place[];

    assert.deepStrictEqual(first.clipActions, source.clipActions);
    assert.doesNotMatch(section(4).split('depth=9')[0], /play/);
  });

  test('a duplicated text run holds the font, colour, place and glyphs of the run', () => {
    const { edit, movie } = open();

    edit({ kind: 'duplicateTextRecord', id: 7, index: 0 });

    const text = movie().characters[7];

    assert.ok(text.type === 'text');

    const [{ offset: a, ...first }, { offset: b, ...second }] = text.records;

    assert.notStrictEqual(a, b);
    assert.deepStrictEqual(second, first);
  });
});

const saveText = async (
  change: (text: string) => string,
  files: Record<string, string> = {},
) => {
  const { apt, constFile } = buildFullMovie();
  const before = movieToText(apt, constFile, createScriptReader(apt, parseConst(constFile).items));
  const parsed = parseMovieText(change(printMovieFiles(apt, constFile)));

  assert.deepStrictEqual(parsed.problems, []);

  const saved = saveMovieText(apt, constFile, before, parsed.movie);
  const planned = await planTextSaveFiles('Menu', apt, saved, parsed.movie, async (path) =>
    path in files ? new TextEncoder().encode(files[path]) : undefined,
  );

  return new Map([...planned].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]));
};

const BOX = 'c\ns s:255:255:255:255\nt 0:0:20:0:0:10\nt 20:0:20:10:0:10\n';

suite('APT text save files', () => {
  test('a new shape gets its geometry, and keeps one that is there', async () => {
    const add = (text: string) => `${text}character 10 shape bounds=0,0,20,10 geometry=10\n`;

    assert.deepStrictEqual(await saveText(add), new Map([['Menu_geometry/10.ru', BOX]]));
    assert.strictEqual((await saveText(add, { 'Menu_geometry/10.ru': BOX })).size, 0);
  });

  test('a new image names a texture the movie has, else the save is refused', async () => {
    const add = (text: string) => `${text}character 10 image texture=10\n`;

    await assert.rejects(saveText(add), (error) => error instanceof TextSaveError && /no picture/.test(error.message));
    assert.strictEqual((await saveText(add, { 'Menu.dat': '10=0 0 4 4\r\n' })).size, 0);
  });

  test('an emptied shape or image takes its files along, unless it is still used', async () => {
    await assert.rejects(
      saveText((text) => text.replace('character 1 shape bounds=0,0,10,10 geometry=1', 'character 1 placeholder')),
      (error) => error instanceof TextSaveError && /still used/.test(error.message),
    );

    const removed = await saveText(
      (text) => text.replace('character 5 image texture=5', 'character 5 placeholder'),
      { 'Menu.dat': '5=0 0 4 4\r\n' },
    );

    assert.deepStrictEqual([...removed.keys()].sort(), ['Menu.dat', 'art/textures/apt_menu_5.tga']);
    assert.strictEqual(removed.get('art/textures/apt_menu_5.tga'), '');
    assert.doesNotMatch(removed.get('Menu.dat')!, /^5=/m);
  });
});
