import * as assert from 'assert';
import { decodeBlock, printListing } from '../../formats/apt/aptBytecode';
import { compileScript } from '../../formats/apt/aptCompiler';
import { formatTypedConst, parseTypedConst } from '../../formats/apt/aptConstant';
import type { ConstValue, TypedConstType } from '../../formats/apt/aptConstant';
import { parseConst } from '../../formats/apt/aptMovie';
import type { FrameItem } from '../../formats/apt/aptMovie';
import { appendConstItems, decompileBlock, replaceBlock } from '../../formats/apt/aptScript';
import { parseScript } from '../../formats/apt/aptScriptParser';
import { movieToText } from '../../formats/apt/text/fromMovie';
import { createScriptReader, printMovieFiles } from '../../formats/apt/text/movieText';
import { parseMovieText } from '../../formats/apt/text/parser';
import { saveMovieText } from '../../formats/apt/text/save/saveMovieText';
import { applyAddressedAptEdit } from '../../formats/apt/writer/applyAddressedAptEdit';
import { AptImage } from '../../formats/apt/writer/aptImage';
import { changeConstItem } from '../../formats/apt/writer/changeConstItem';
import { Engine } from '../../webview/apt/avm/engine';
import { Player } from '../../webview/apt/player';
import type { PageMovie } from '../../webview/apt/protocol';
import { buildMovie } from './aptMovieFixtures';
import { Image } from './aptSynth';

type Stored = string | [type: number, word: number];

const floatBits = (value: number) => new Uint32Array(new Float32Array([value]).buffer)[0];

const buildTypedConst = (movieOffset: number, items: Stored[]): Uint8Array => {
  const file = new Image();

  file.writeU8(...Array.from('Apt constant file\x1a\0\0', (c) => c.charCodeAt(0)));
  file.writeU32(movieOffset, items.length, 0x20);

  const slots = items.map((item) => (typeof item === 'string' ? file.writeU32(1, 0) : file.writeU32(...item)));

  items.forEach((item, index) => {
    if (typeof item === 'string') {
      file.patch(slots[index] + 4, file.writeString(item));
    }
  });
  return Buffer.from(file.build());
};

const MENU_FRAME: Stored[] = ['this', 'stop', [7, 7], [6, floatBits(0.1)], '_KeepAspectRatio', [5, 1], [7, 0xfffffffd]];
const BACKGROUND: Stored[] = ['this', [8, 0], [5, 0], [7, 1], 'stop'];
const ODD: Stored[] = ['this', 'stop', [2, 12], [3, 0xffffffff], [6, 0x7fc00001], [6, 0x80000000], [5, 2], [4, 1]];

const build = (items: Stored[]) => {
  const { apt, constFile, block } = buildMovie();
  const bytes = Buffer.from(apt);

  bytes.write('Apt Data:6\x1a', 0, 'latin1');
  return { apt: bytes as Uint8Array, constBytes: buildTypedConst(parseConst(constFile).movieOffset, items), block };
};

const open = (apt: Uint8Array, constBytes: Uint8Array) => {
  const text = printMovieFiles(apt, constBytes);
  const before = movieToText(apt, constBytes, createScriptReader(apt, parseConst(constBytes).items));
  const save = (edited: string) => {
    const parsed = parseMovieText(edited);

    assert.deepStrictEqual(parsed.problems, []);
    return saveMovieText(apt, constBytes, before, parsed.movie);
  };

  return { text, save };
};

const values = (constBytes: Uint8Array): ConstValue[] => parseConst(constBytes).items.map((item) => item.value);

const typed = (type: TypedConstType, word: number) => ({ type, word });

const stored = (constBytes: Uint8Array, index: number) => {
  const view = new DataView(constBytes.buffer, constBytes.byteOffset);
  const at = parseConst(constBytes).itemsOffset + index * 8;

  return [view.getUint32(at, true), view.getUint32(at + 4, true)];
};

const SCRIPT = [
  'constants "_KeepAspectRatio", $boolean(true), $integer(-3), "this";',
  'this._KeepAspectRatio = $boolean(true);',
  'a = $integer(-3);',
  'b = $float(0.1);',
  'c = $integer(7);',
  '',
].join('\n');

const run = (script: string, consts: ConstValue[]) => {
  const image = new AptImage(new Uint8Array(64));
  const items = consts.map((value) =>
    typeof value === 'string'
      ? { kind: 'string' as const, value, offset: 0 }
      : typeof value === 'number'
        ? { kind: 'number' as const, value }
        : { kind: 'typed' as const, value },
  );
  const block = compileScript(parseScript(script), image, items);
  const movie = {
    name: 'Typed',
    record: { screenWidth: 100, screenHeight: 100 },
    characters: [{ id: 0, offset: 0, type: 'movie' }],
    imports: [],
    exports: [],
    frames: [{ items: [{ offset: 0, type: 'action', block } as FrameItem] }],
    spriteFrames: {},
    shapes: {},
    imageTextures: {},
    behaviours: {},
    code: { [block]: decodeBlock(image.bytes, block) },
    consts: items.map((item) => item.value),
  } as unknown as PageMovie;
  const lines: string[] = [];
  const engine = new Engine(
    () => {},
    (line) => lines.push(line),
  );

  engine.load({ overrides: {}, returns: {} });
  engine.reset(movie);
  new Player(movie, 0, {
    resolve: (from, id) => from.characters[id] && { movie: from, id, character: from.characters[id] },
    scripts: true,
    rootScripts: true,
    engine,
  });
  return {
    lines,
    traced: lines.flatMap((line) => /^engine: trace\("(.*)"\)$/.exec(line)?.slice(1) ?? []),
  };
};

suite('APT typed constants', () => {
  test('a .const of every type opens and keeps each type', () => {
    assert.deepStrictEqual(values(build(MENU_FRAME).constBytes), [
      'this',
      'stop',
      typed('integer', 7),
      typed('float', floatBits(0.1)),
      '_KeepAspectRatio',
      typed('boolean', 1),
      typed('integer', 0xfffffffd),
    ]);
    assert.deepStrictEqual(values(build(BACKGROUND).constBytes), ['this', typed('lookup', 0), typed('boolean', 0), typed('integer', 1), 'stop']);
    assert.deepStrictEqual(values(build(ODD).constBytes).slice(2), [
      typed('property', 12),
      typed('none', 0xffffffff),
      typed('float', 0x7fc00001),
      typed('float', 0x80000000),
      typed('boolean', 2),
      1,
    ]);
    assert.throws(() => parseConst(build([[0, 0]]).constBytes), /unknown type 0/);
    assert.throws(() => parseConst(build([[9, 0]]).constBytes), /unknown type 9/);
  });

  test('the text form writes each type and saves back unchanged', () => {
    for (const items of [MENU_FRAME, BACKGROUND, ODD]) {
      const { apt, constBytes } = build(items);
      const { text, save } = open(apt, constBytes);
      const saved = save(text);

      assert.deepStrictEqual(saved.constChanges, []);
      assert.deepStrictEqual(saved.constAdded, []);
      assert.deepStrictEqual(Buffer.from(saved.constBytes), Buffer.from(constBytes));
      assert.deepStrictEqual(Buffer.from(saved.apt), Buffer.from(apt));
    }

    const { apt, constBytes } = build([...MENU_FRAME, ...ODD.slice(2)]);
    const { text } = open(apt, constBytes);

    for (const line of ['2 integer 7', '3 float 0.1', '5 boolean true', '6 integer -3', '7 property 12', '8 none 4294967295', '9 float 0x7fc00001', '10 float -0', '11 boolean 2', '12 1']) {
      assert.ok(text.includes(`\n  ${line}\n`), line);
    }

    const background = build(BACKGROUND);

    assert.ok(open(background.apt, background.constBytes).text.includes('\n  1 lookup 0\n'));
  });

  test('editing in the text keeps or changes a type only as written', () => {
    const { apt, constBytes } = build(MENU_FRAME);
    const { text, save } = open(apt, constBytes);
    const saved = save(
      text
        .replace('5 boolean true', '5 boolean false')
        .replace('2 integer 7', '2 7')
        .replace('6 integer -3', '6 integer -3\n  7 float 2.5\n  8 lookup 4'),
    );

    assert.deepStrictEqual(stored(saved.constBytes, 5), [5, 0]);
    assert.deepStrictEqual(stored(saved.constBytes, 2), [4, 7]);
    assert.deepStrictEqual(stored(saved.constBytes, 7), [6, floatBits(2.5)]);
    assert.deepStrictEqual(stored(saved.constBytes, 8), [8, 4]);
    assert.match(parseMovieText(text.replace('5 boolean true', '5 boolean maybe')).problems[0].message, /boolean/);
    assert.ok(parseMovieText(text.replace('5 boolean true', '5 boolean')).problems.length);
  });

  test('a number given for a typed item keeps its type', () => {
    const { constBytes } = build(MENU_FRAME);

    assert.deepStrictEqual(stored(changeConstItem(constBytes, { index: 5, value: 0 }), 5), [5, 0]);
    assert.deepStrictEqual(stored(changeConstItem(constBytes, { index: 2, value: -5 }), 2), [7, 0xfffffffb]);
    assert.deepStrictEqual(stored(changeConstItem(constBytes, { index: 3, value: 1.5 }), 3), [6, floatBits(1.5)]);
    assert.deepStrictEqual(stored(changeConstItem(constBytes, { index: 5, value: 3, asRegister: true }), 5), [4, 3]);
    assert.throws(() => changeConstItem(constBytes, { index: 5, value: 3 }), /boolean/);
    assert.throws(() => changeConstItem(constBytes, { index: 2, value: 1.5 }), /integer/);

    const { apt } = build(MENU_FRAME);
    const image = new AptImage(apt);
    const edited = applyAddressedAptEdit(image, constBytes, parseConst(constBytes).movieOffset, { kind: 'setConstant', index: 3, value: 4 });

    assert.deepStrictEqual(stored(edited.constBytes, 3), [6, floatBits(4)]);
    assert.throws(() => applyAddressedAptEdit(image, constBytes, 0, { kind: 'setConstant', index: 5, value: 'true' }), /boolean constant/);
  });

  test('appending writes each type', () => {
    const { constBytes } = build(['this']);
    const appended = appendConstItems(constBytes, [
      { kind: 'typed', value: typed('lookup', 9) },
      { kind: 'typed', value: typed('boolean', 1) },
      { kind: 'number', value: 1 },
    ]);

    assert.deepStrictEqual(values(appended), ['this', typed('lookup', 9), typed('boolean', 1), 1]);
  });

  test('a script writes typed constants as such and compiles back to the same items', () => {
    const { apt, constBytes, block } = build(MENU_FRAME);
    const parsed = parseConst(constBytes);
    const image = new AptImage(apt);
    const { start, added } = replaceBlock(image, parsed.movieOffset, block, SCRIPT, parsed.items);

    assert.deepStrictEqual(added, [], 'every constant the script needs is there');

    const result = decompileBlock(image.bytes, start, parsed.items);

    assert.strictEqual(result.mode, 'script');
    assert.strictEqual(result.text, SCRIPT);
    assert.match(printListing(decodeBlock(image.bytes, start), parsed.items), /\$float\(0\.1\)/);
  });

  test('a literal and a constant of another type never share an item', () => {
    const { constBytes } = build([[4, 1], [7, 1], [5, 1], [8, 1]]);
    const items = parseConst(constBytes).items;
    const image = new AptImage(new Uint8Array(0));
    const compiled = [...items];

    compileScript(parseScript('a = $r1; b = $boolean(true); c = $lookup(1); d = $integer(1); e = $float(1); f = $property(1);'), image, compiled);
    assert.deepStrictEqual(
      compiled.slice(items.length).map((item) => item.value),
      [typed('float', floatBits(1)), typed('property', 1)],
    );

    const start = compileScript(parseScript('x = $integer(1); y = $lookup(1); z = $r1;'), image, [...items]);
    const { text } = decompileBlock(image.bytes, start, items);

    assert.strictEqual(text, 'x = $integer(1);\ny = $lookup(1);\nz = $r1;\n');
  });

  test('typed values read back to the same word', () => {
    const words = [0, 1, 2, 0x3dcccccd, 0x7f800000, 0xff800000, 0x7fc00000, 0xffc00000, 0x80000000, 0x00000001, 0x7f7fffff, 0xffffffff];

    for (const type of ['boolean', 'float', 'integer', 'lookup', 'property', 'none'] as const) {
      for (const word of words) {
        assert.deepStrictEqual(parseTypedConst(type, formatTypedConst({ type, word })), { type, word }, `${type} ${word}`);
      }
    }
    assert.strictEqual(parseTypedConst('integer', '1.5'), undefined);
    assert.strictEqual(parseTypedConst('lookup', '-1'), undefined);
  });

  test('the preview pushes a boolean, float and integer as such, from the pool or not', () => {
    const consts = [typed('boolean', 0), typed('float', floatBits(2.5)), typed('integer', 0xfffffffd), typed('lookup', 0)];
    const script = 'trace(#TypeOf($boolean(false))); trace($float(2.5) + 1); trace($integer(-3));';
    const expected = ['boolean', '3.5', '-3'];
    const traced = (source: string) => run(source, consts).traced;

    assert.deepStrictEqual(traced(script), expected);
    assert.deepStrictEqual(traced(`constants $boolean(false), $float(2.5), $integer(-3), $lookup(0); ${script}`), expected);
  });

  test('the preview pushes the pool entry a lookup numbers', () => {
    const { traced } = run('constants "other", "found"; trace($lookup(1));', [typed('lookup', 1)]);

    assert.deepStrictEqual(traced, ['found']);
  });

  test('the preview pushes none as undefined', () => {
    assert.deepStrictEqual(run('trace(#TypeOf($none(0))); trace("after");', [typed('none', 0)]).traced, ['undefined', 'after']);
  });

  test('the preview stops a script at a lookup of a lookup', () => {
    const { traced, lines } = run('constants $lookup(0); trace("before"); a = $lookup(0); trace("after");', [typed('lookup', 0)]);

    assert.deepStrictEqual(traced, ['before']);
    assert.ok(lines.some((line) => line.includes('pool entry 0 is a lookup')), lines.join('\n'));
  });

  test('the preview stops a script that reads a property constant', () => {
    const { traced, lines } = run('trace("before"); a = $property(0); trace("after");', [typed('property', 0)]);

    assert.deepStrictEqual(traced, ['before']);
    assert.ok(lines.some((line) => line.includes('type 2 (property)')), lines.join('\n'));
  });
});
