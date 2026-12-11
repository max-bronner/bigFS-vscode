import * as assert from 'assert';
import type { Uri } from 'vscode';
import { parseAptMovie, parseConst, parseSpriteFrames } from '../../formats/apt/aptMovie';
import type { AptMovie, FrameItem } from '../../formats/apt/aptMovie';
import { printMovieFiles } from '../../formats/apt/text/movieText';
import { applyWndEdits } from '../../formats/wnd/applyWndEdits';
import { parseWnd } from '../../formats/wnd/wndLayout';
import { buildGameTree } from '../../game/install/gameView';
import type { GameFile } from '../../game/install/gameView';
import type { AgentToolContext } from '../../services/agentTools/agentTool';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import type { GameFileRef } from '../../services/archives/gameViewModel';
import { runAgentTool } from '../../services/agentTools/runAgentTool';
import { createFixtureContext, fileStateWrites, makeToken, makeUri, resetContents, written } from './agentToolFixtures';
import { buildFullMovie, buildMovie } from './aptMovieFixtures';
import { createLooseModContext } from './looseModFixtures';

const tool = (name: string) => AGENT_TOOL_CATALOGUE.find((each) => each.name === name)!;
const call = (name: string, input: unknown, context: AgentToolContext) => runAgentTool(tool(name), input, context, makeToken());
const changeIdOf = (result: string) => Number(/^Change (\d+): bigfs_revertChange id=\d+ takes it back\.$/m.exec(result)?.[1]);

const MOD = '/games/mymod';
const modKey = (gamePath: string) => `file:${MOD}/${gamePath}`;
const RETAIL = (gamePath: string): Uri => makeUri('file', `/games/rotwk/${gamePath}`);

const buildTga = (): Buffer => {
  const header = Buffer.alloc(18);

  header[2] = 2;
  header.writeUInt16LE(16, 12);
  header.writeUInt16LE(16, 14);
  header[16] = 32;
  return Buffer.concat([header, Buffer.alloc(16 * 16 * 4, 255)]);
};

const movieFiles = (movie: { apt: Uint8Array; constFile: Uint8Array } = buildMovie()): Record<string, Uint8Array | string> => ({
  'data/apt/testmovie.apt': Buffer.from(movie.apt),
  'data/apt/testmovie.const': Buffer.from(movie.constFile),
  'data/apt/testmovie.dat': '2=0 0 16 16\n',
  'data/apt/testmovie_geometry/1.ru': 'c\ns s:255:0:0:255\nt 0:0:10:0:0:10\n',
  'data/apt/art/textures/apt_testmovie_2.tga': buildTga(),
});

const readWritten = (): { movie: AptMovie; apt: Uint8Array; constBytes: Uint8Array } => {
  const apt = written.get(modKey('data/apt/testmovie.apt'))!;
  const constBytes = written.get(modKey('data/apt/testmovie.const'))!;

  return { movie: parseAptMovie(apt, parseConst(constBytes).movieOffset), apt, constBytes };
};

const findPlace = (items: FrameItem[], depth: number) => items.find((item): item is Extract<FrameItem, { type: 'placeObject' }> => item.type === 'placeObject' && item.depth === depth);

const createRetailContext = (files: Record<string, Uint8Array | string>): AgentToolContext => {
  const base = createFixtureContext();

  for (const [gamePath, content] of Object.entries(files)) {
    written.set(RETAIL(gamePath).toString(), typeof content === 'string' ? Buffer.from(content, 'latin1') : content);
  }

  const loose = Object.keys(files).map((gamePath): GameFile<GameFileRef> => ({ entryPath: gamePath, ref: { kind: 'loose', uri: RETAIL(gamePath) }, origin: 'ROTWK (loose)' }));

  return {
    ...base,
    getGameRoot: async () => buildGameTree(loose),
    readGameFile: async (ref) => written.get((ref as { uri: Uri }).uri.toString()),
    readText: async (uri) => Buffer.from(written.get(uri.toString()) ?? []).toString('latin1'),
  };
};

const editApt = (input: Record<string, unknown>, context: AgentToolContext = createLooseModContext(movieFiles())) =>
  call('bigfs_editApt', { movie: 'testmovie', ...input }, context);

suite('Agent tools: editApt', () => {
  teardown(resetContents);

  const kinds: [string, Record<string, unknown>, (written: ReturnType<typeof readWritten>) => void][] = [
    ['setText', { kind: 'setText', character: 4, text: '$TestKey', variable: 'score' }, ({ movie }) => {
      const text = movie.characters[4];

      assert.ok(text.type === 'editText');
      assert.strictEqual(text.text, '$TestKey');
      assert.strictEqual(text.variable, 'score');
    }],
    ['setPlacement', { kind: 'setPlacement', frame: 0, depth: 2, x: 30, y: 40, alpha: 0.5, character: 1, name: 'Moved' }, ({ movie }) => {
      const place = findPlace(movie.frames[0].items, 2)!;

      assert.deepStrictEqual(place.translate, [30, 40]);
      assert.strictEqual(place.colorTransform! >>> 24, 128);
      assert.strictEqual(place.character, 1);
      assert.strictEqual(place.name, 'Moved');
    }],
    ['placeObject', { kind: 'placeObject', frame: 0, depth: 5, character: 1, x: 7, y: 8, name: 'Extra' }, ({ movie }) => {
      const place = findPlace(movie.frames[0].items, 5)!;

      assert.deepStrictEqual([place.character, place.translate, place.name], [1, [7, 8], 'Extra']);
    }],
    ['removeObject', { kind: 'removeObject', timeline: 3, frame: 0, depth: 1 }, ({ movie, apt }) => {
      const sprite = movie.characters[3];

      assert.ok(sprite.type === 'sprite');
      assert.ok(parseSpriteFrames(apt, sprite)[0].items.some((item) => item.type === 'removeObject' && item.depth === 1));
    }],
    ['addFrameLabel', { kind: 'addFrameLabel', frame: 0, label: '_extra' }, ({ movie }) => {
      assert.ok(movie.frames[0].items.some((item) => item.type === 'frameLabel' && item.label === '_extra'));
    }],
    ['renameFrameLabel', { kind: 'renameFrameLabel', label: '_START', to: '_begin' }, ({ movie }) => {
      assert.deepStrictEqual(movie.frames[0].items.flatMap((item) => (item.type === 'frameLabel' ? [item.label] : [])), ['_begin']);
    }],
    ['removeFrameLabel', { kind: 'removeFrameLabel', label: '_start' }, ({ movie }) => {
      assert.ok(!movie.frames[0].items.some((item) => item.type === 'frameLabel'));
    }],
    ['motion', { kind: 'motion', timeline: 3, script: 'depth 1, frames 0-0: alpha 1 -> 0' }, ({ movie, apt }) => {
      const sprite = movie.characters[3];

      assert.ok(sprite.type === 'sprite');
      assert.strictEqual(findPlace(parseSpriteFrames(apt, sprite)[0].items, 1)!.colorTransform! >>> 24, 0);
    }],
    ['setConstant', { kind: 'setConstant', index: 1, value: 'play' }, ({ constBytes }) => {
      assert.deepStrictEqual(parseConst(constBytes).items.map((item) => item.value), ['this', 'play', 7]);
    }],
  ];

  for (const [kind, edit, check] of kinds) {
    test(`${kind} changes the movie in the mod as asked, and the movie reads back (key test)`, async () => {
      const result = await editApt({ edits: [edit] });

      assert.strictEqual(result.isError, false, result.text);
      assert.match(result.text, /^Edited data\/apt\/testmovie\.apt in MyMod .*read back and checked:/m);
      check(readWritten());
      assert.doesNotThrow(() => printMovieFiles(readWritten().apt, readWritten().constBytes));
    });
  }

  test('setButtonRecord shows another character in a button record', async () => {
    const full = buildFullMovie();
    const result = await editApt({ edits: [{ kind: 'setButtonRecord', button: 3, record: 0, character: 5, x: 4, y: 6 }] }, createLooseModContext({ ...movieFiles(full), 'data/apt/testmovie.dat': '5=0 0 16 16\n', 'data/apt/art/textures/apt_testmovie_5.tga': buildTga() }));

    assert.strictEqual(result.isError, false, result.text);

    const button = readWritten().movie.characters[3];

    assert.ok(button.type === 'button');
    assert.deepStrictEqual([button.records[0].character, button.records[0].translate], [5, [4, 6]]);
  });

  test('the text route saves a changed line of the text form as the text view does (key test)', async () => {
    const result = await editApt({ textEdits: [{ old: 'text="Hello"', new: 'text="$Greeting"' }] });

    assert.strictEqual(result.isError, false, result.text);

    const text = readWritten().movie.characters[4];

    assert.ok(text.type === 'editText');
    assert.strictEqual(text.text, '$Greeting');
  });

  test('a dry run carries the text form before and after, and writes nothing (key test)', async () => {
    const context = createLooseModContext(movieFiles());
    const plan = await tool('bigfs_editApt').planChanges!({ movie: 'testmovie', edits: [{ kind: 'setText', character: 4, text: 'Bye' }] }, context, makeToken());

    assert.strictEqual(plan.refusal, undefined);
    assert.match(plan.files[0].before!, /character 4 edittext .*text="Hello"/);
    assert.match(plan.files[0].after!, /character 4 edittext .*text="Bye"/);

    const before = written.get(modKey('data/apt/testmovie.apt'));
    const result = await editApt({ edits: [{ kind: 'setText', character: 4, text: 'Bye' }], dryRun: true }, context);

    assert.match(result.text, /^Dry run of .*nothing was written/);
    assert.match(result.text, /-character 4 edittext .*text="Hello"/);
    assert.match(result.text, /\+character 4 edittext .*text="Bye"/);
    assert.strictEqual(written.get(modKey('data/apt/testmovie.apt')), before);
    assert.strictEqual(fileStateWrites.length, 0);
    assert.ok(result.text.length < 2000, `${result.text.length}`);
  });

  test('a broken edit is refused and nothing is written: an unreadable text, a missing character, an integrity error (key test)', async () => {
    const unreadable = await editApt({ textEdits: [{ old: 'text="Hello"', new: 'text="Hello' }] });
    const missing = await editApt({ edits: [{ kind: 'setPlacement', frame: 0, depth: 2, character: 99 }] });
    const broken = await editApt({ textEdits: [{ old: '    place depth=2 char=3\n', new: '    place depth=2 char=3\n    place depth=9 char=77\n' }] });

    assert.strictEqual(unreadable.isError, true);
    assert.match(unreadable.text, /^Nothing written: The edited text does not read, line \d+/);
    assert.strictEqual(missing.isError, true);
    assert.match(missing.text, /Edit 1 \(setPlacement .*\): #99 is no character of this movie/);
    assert.strictEqual(broken.isError, true, broken.text);
    assert.match(broken.text, /would break the movie in game \(integrity check\): .*#77/);
    assert.strictEqual(fileStateWrites.length, 0);
  });

  test('a placement the frame does not hold is refused with the frames that do', async () => {
    const result = await editApt({ edits: [{ kind: 'setPlacement', frame: 0, depth: 4, x: 1 }] });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /places nothing at depth 4/);
  });

  test('revert puts back the bytes the movie held', async () => {
    const context = createLooseModContext(movieFiles());
    const original = written.get(modKey('data/apt/testmovie.apt'));
    const result = await editApt({ edits: [{ kind: 'setText', character: 4, text: 'Bye' }, { kind: 'setConstant', index: 2, number: 9 }] }, context);

    assert.strictEqual(result.isError, false, result.text);
    assert.notDeepStrictEqual(written.get(modKey('data/apt/testmovie.apt')), original);

    const reverted = await call('bigfs_revertChange', { id: changeIdOf(result.text) }, context);

    assert.strictEqual(reverted.isError, false, reverted.text);
    assert.deepStrictEqual(Buffer.from(written.get(modKey('data/apt/testmovie.apt'))!), Buffer.from(original!));
    assert.deepStrictEqual(parseConst(written.get(modKey('data/apt/testmovie.const'))!).items.map((item) => item.value), ['this', 'stop', 7]);
  });

  test('a movie the game ships is copied into the mod first with its .const, .dat, geometry and textures, and the game\'s files stay (key test)', async () => {
    const files = movieFiles();
    const context = createRetailContext(files);
    const retailApt = written.get(RETAIL('data/apt/testmovie.apt').toString());
    const result = await editApt({ edits: [{ kind: 'setText', character: 4, text: 'Bye' }] }, context);

    assert.strictEqual(result.isError, false, result.text);
    assert.match(result.text, /copied from ROTWK \(loose\) into MyMod first, with 4 files the editor reads beside it/);
    for (const gamePath of Object.keys(files)) {
      assert.ok(written.has(modKey(gamePath)), gamePath);
    }
    assert.deepStrictEqual(Buffer.from(written.get(modKey('data/apt/testmovie_geometry/1.ru'))!), Buffer.from(files['data/apt/testmovie_geometry/1.ru'] as string));
    assert.strictEqual(written.get(RETAIL('data/apt/testmovie.apt').toString()), retailApt);

    const text = readWritten().movie.characters[4];

    assert.ok(text.type === 'editText' && text.text === 'Bye');
    assert.deepStrictEqual(
      fileStateWrites[0].writes.map(({ uri }) => uri.toString()).sort(),
      Object.keys(files).map(modKey).sort(),
    );
  });
});

const WND = [
  'FILE_VERSION = 2;',
  'WINDOW',
  '  WINDOWTYPE = USER;',
  '  SCREENRECT = UPPERLEFT: 100 100, BOTTOMRIGHT: 300 200, CREATIONRESOLUTION: 800 600;',
  '  NAME = "TestMenu.wnd:Parent";',
  '  STATUS = ENABLED;',
  '  CHILD',
  '  WINDOW',
  '    WINDOWTYPE = PUSHBUTTON;',
  '    SCREENRECT = UPPERLEFT: 110 150, BOTTOMRIGHT: 190 180, CREATIONRESOLUTION: 800 600;',
  '    NAME = "TestMenu.wnd:ButtonOk";',
  '    TEXT = "GUI:TestOk";',
  '  END',
  '  ENDALLCHILDREN',
  'END',
  '',
].join('\n');

const editWnd = (edits: unknown[], context: AgentToolContext = createLooseModContext({ 'window/testmenu.wnd': WND }), extra: Record<string, unknown> = {}) =>
  call('bigfs_editWnd', { layout: 'testmenu', edits, ...extra }, context);
const wndText = (key = modKey('window/testmenu.wnd')) => Buffer.from(written.get(key) ?? []).toString('latin1');

suite('Agent tools: editWnd', () => {
  teardown(resetContents);

  test('sets fields, moves a window with its children and adds a window, and the layout parses as before (key test)', async () => {
    const result = await editWnd([
      { action: 'setFields', window: 'ButtonOk', fields: { TEXT: 'GUI:MyOk', SYSTEMCALLBACK: 'TestMenuSystem' } },
      { action: 'moveWindow', window: 'TestMenu.wnd:Parent', x: 50, y: 60 },
      { action: 'addWindow', parent: 'Parent', text: 'WINDOW\n  WINDOWTYPE = STATICTEXT;\n  NAME = "TestMenu.wnd:Label";\n  TEXT = "GUI:Label";\nEND' },
    ]);

    assert.strictEqual(result.isError, false, result.text);

    const text = wndText();
    const layout = parseWnd(text);

    assert.deepStrictEqual(layout.problems, []);
    assert.match(text, /TEXT = "GUI:MyOk";/);
    assert.match(text, /NAME = "TestMenu\.wnd:ButtonOk";\n {4}TEXT = "GUI:MyOk";\n {4}SYSTEMCALLBACK = "TestMenuSystem";/);
    assert.match(text, /SCREENRECT = UPPERLEFT: 50 60, BOTTOMRIGHT: 250 160, CREATIONRESOLUTION: 800 600;/);
    assert.match(text, /SCREENRECT = UPPERLEFT: 60 110, BOTTOMRIGHT: 140 140, CREATIONRESOLUTION: 800 600;/);
    assert.strictEqual(layout.windows[0].children.length, 2);
    assert.match(result.text, /1 child window moves with TestMenu\.wnd:Parent by -50 -40/);
  });

  test('a broken edit is refused and nothing is written: an unknown flag, an unknown key, a window that does not parse (key test)', async () => {
    const flag = await editWnd([{ action: 'setFields', window: 'ButtonOk', fields: { STATUS: 'ENABLED+BOGUS' } }]);
    const key = await editWnd([{ action: 'setFields', window: 'ButtonOk', fields: { COLOUR: '1' } }]);
    const unclosed = await editWnd([{ action: 'replaceWindow', window: 'ButtonOk', text: 'WINDOW\n  WINDOWTYPE = PUSHBUTTON;\n' }]);
    const missing = await editWnd([{ action: 'removeWindow', window: 'NoSuchButton' }]);

    assert.match(flag.text, /^Nothing written: Edit 1 \(setFields\): STATUS flags are joined by \+; BOGUS is not among them\./);
    assert.match(key.text, /COLOUR is no window key/);
    assert.match(unclosed.text, /The window text does not read/);
    assert.match(missing.text, /No window is named "NoSuchButton"\. Windows: TestMenu\.wnd:Parent, TestMenu\.wnd:ButtonOk\./);
    assert.ok([flag, key, unclosed, missing].every((answer) => answer.isError));
    assert.strictEqual(fileStateWrites.length, 0);
    assert.strictEqual(wndText(), WND);
  });

  test('a layout the game ships is copied into the mod first, a dry run shows the diff, and revert removes the copy', async () => {
    const context = createRetailContext({ 'window/testmenu.wnd': WND });
    const dry = await editWnd([{ action: 'removeFields', window: 'Parent', keys: ['STATUS'] }], context, { dryRun: true });

    assert.match(dry.text, /create \/games\/mymod\/window\/testmenu\.wnd/);
    assert.match(dry.text, /- {2}STATUS = ENABLED;/);
    assert.strictEqual(written.has(modKey('window/testmenu.wnd')), false);

    const result = await editWnd([{ action: 'removeFields', window: 'Parent', keys: ['STATUS'] }], context);

    assert.strictEqual(result.isError, false, result.text);
    assert.match(result.text, /copied from ROTWK \(loose\) into MyMod first/);
    assert.ok(!/STATUS/.test(wndText()));
    assert.strictEqual(wndText(RETAIL('window/testmenu.wnd').toString()), WND);

    const reverted = await call('bigfs_revertChange', { id: changeIdOf(result.text) }, context);

    assert.strictEqual(reverted.isError, false, reverted.text);
    assert.strictEqual(written.has(modKey('window/testmenu.wnd')), false);
  });
});

suite('WND edits', () => {
  test('a childless window gets a CHILD block, fields and windows are removed with their lines, and CRLF stays', () => {
    const crlf = WND.replace(/\n/g, '\r\n');
    const result = applyWndEdits(crlf, [
      { action: 'addWindow', parent: 'ButtonOk', text: 'WINDOW\n  WINDOWTYPE = STATICTEXT;\n  NAME = "TestMenu.wnd:Inner";\nEND' },
      { action: 'removeFields', window: 'Parent', keys: ['STATUS'] },
      { action: 'removeWindow', window: 'Inner' },
    ]);

    assert.ok('text' in result, JSON.stringify(result));

    const layout = parseWnd(result.text);

    assert.deepStrictEqual(layout.problems, []);
    assert.ok(!/STATUS/.test(result.text));
    assert.ok(!/Inner/.test(result.text));
    assert.ok(!/[^\r]\n/.test(result.text), result.text);
    assert.strictEqual(layout.windows[0].children.length, 1);
  });

  test('NAME, WINDOWTYPE and SCREENRECT cannot be removed, and a layout key cannot go into a window', () => {
    assert.match(String((applyWndEdits(WND, [{ action: 'removeFields', window: 'Parent', keys: ['NAME'] }]) as { problem: string }).problem), /what the engine creates a window from/);
    assert.match(String((applyWndEdits(WND, [{ action: 'setFields', window: 'Parent', fields: { LAYOUTINIT: 'X' } }]) as { problem: string }).problem), /belongs to the layout block/);
  });
});

suite('Agent tools: describeAsset of interface files', () => {
  teardown(resetContents);

  test('kind=apt view=connections names the text keys with whether they resolve, the images, the engine calls, surfaces and gotos of a script the text route wrote', async () => {
    const context = createLooseModContext(movieFiles());
    const script = [
      'GameCode("Credits");',
      'getURL("FSCommand:PlaySound", "ButtonClick");',
      'score = extern.PlayerName;',
      'this._type = "ComboBox";',
      'this._Load = "Apt/ComboBox.wnd";',
      'OpenButton.buttonName = "$Greeting";',
      '_parent.Nav.gotoAndPlay("_show");',
    ];
    const edited = await editApt({ textEdits: [{ old: '      push("go");\n      goto L1;\n      #Stop();\n      L1:\n', new: script.map((line) => `      ${line}\n`).join('') }] }, context);

    assert.strictEqual(edited.isError, false, edited.text);

    const answer = await call('bigfs_describeAsset', { name: 'testmovie.apt', view: 'connections' }, createLooseModContext({ ...movieFiles(), 'data/apt/testmovie.apt': written.get(modKey('data/apt/testmovie.apt'))!, 'data/apt/testmovie.const': written.get(modKey('data/apt/testmovie.const'))! }));

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /Game text keys .*\(1\):\n {2}\$Greeting → MISSING \(no APT:Greeting or Greeting in the string tables\)/);
    assert.match(answer.text, /Images .*\(1\):\n {2}#2 → data\/apt\/art\/textures\/apt_testmovie_2\.tga\n/);
    assert.match(answer.text, /GameCode calls .*\(1\):\n {2}Credits\n/);
    assert.match(answer.text, /FSCommands .*\(1\):\n {2}PlaySound \(plays an audio event\)/);
    assert.match(answer.text, /Externs it reads .*\(1\):\n {2}PlayerName\n/);
    assert.match(answer.text, /Engine surfaces .*\(2\):\n {2}_type = ComboBox\n {2}_Load = Apt\/ComboBox\.wnd \(missing\)/);
    assert.match(answer.text, /Gotos its scripts make .*\(1\):\n {2}_parent\.Nav\.gotoAndPlay\("_show"\)/);
    assert.match(answer.text, /None: whole labels it names, imports, fonts, functions it defines, movies it loads\./);
  });

  test('kind=apt view=text prints the text form, a section of it on request', async () => {
    const context = createLooseModContext(movieFiles());
    const whole = await call('bigfs_describeAsset', { name: 'testmovie.apt', view: 'text' }, context);
    const section = await call('bigfs_describeAsset', { name: 'testmovie.apt', view: 'text', section: 'character 4' }, context);

    assert.match(whole.text, /\napt-text 1\n/);
    assert.match(whole.text, /\n {2}2 7\n\nexport 4 "Label"\n/);
    assert.match(section.text, /lines \d+-\d+ of \d+.*:\ncharacter 4 edittext .*text="Hello"/);
    assert.ok(!/character 3/.test(section.text));
  });

  test('kind=wnd view=connections gives each callback\'s role and the labels resolved', async () => {
    const answer = await call(
      'bigfs_describeAsset',
      { name: 'testmenu.wnd', view: 'connections' },
      createLooseModContext({ 'window/testmenu.wnd': WND.replace('TEXT = "GUI:TestOk";', 'TEXT = "GUI:TestOk";\n    SYSTEMCALLBACK = "TestSystem";') }),
    );

    assert.strictEqual(answer.isError, false, answer.text);
    assert.match(answer.text, /TestMenu\.wnd:ButtonOk: SYSTEMCALLBACK = TestSystem \(system: the window's messages/);
    assert.match(answer.text, /TestMenu\.wnd:ButtonOk: TEXT GUI:TestOk \(MISSING in the string tables\)/);
  });
});
