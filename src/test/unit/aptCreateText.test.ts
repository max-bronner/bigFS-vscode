import * as assert from 'assert';
import { createAptMovie } from '../../formats/apt/aptCreate';
import { parseConst } from '../../formats/apt/aptMovie';
import { AptImage } from '../../formats/apt/writer/aptImage';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import { findString, parseStringTable } from '../../formats/str/sageStringTable';
import { buildGameTree } from '../../game/install/gameView';
import { requireWithVscode } from './requireWithVscode';

class FakeUri {
  private constructor(readonly scheme: string, readonly path: string) {}

  get fsPath() {
    return this.path;
  }

  static file(fsPath: string) {
    return new FakeUri('file', fsPath);
  }

  static parse(value: string) {
    const [, scheme, path] = /^([a-z]+):(.*)$/.exec(value)!;

    return new FakeUri(scheme, path);
  }

  static joinPath(base: FakeUri, ...parts: string[]) {
    return new FakeUri(base.scheme, [base.path, ...parts].join('/'));
  }

  toString() {
    return `${this.scheme}:${this.path}`;
  }
}

const GAME = FakeUri.file('/games/rotwk');
const MOD = FakeUri.file('/mods/mymod');
const GAME_TABLE = 'file:/games/rotwk/data/lotr.str';
const MOD_TABLE = 'file:/mods/mymod/data/lotr.str';
const TABLE = 'APT:SoloPlay\r\n"Play alone"\r\nEND\r\n';

const createFixture = (files: Map<string, string>, answer: string | undefined = 'Copy') => {
  const questions: string[] = [];
  const documents = new Map<string, { text: string; version: number; isDirty: boolean }>();
  const openTextDocument = async (uri: FakeUri) => {
    const key = uri.toString();
    const held = documents.get(key) ?? { text: files.get(key)!, version: 1, isDirty: false };

    documents.set(key, held);
    return {
      get version() {
        return held.version;
      },
      get isDirty() {
        return held.isDirty;
      },
      eol: 2,
      encoding: 'windows1252',
      isClosed: false,
      getText: () => held.text,
      save: async () => {
        files.set(key, held.text);
        held.isDirty = false;
        return true;
      },
    };
  };

  class WorkspaceEdit {
    readonly steps: (() => void)[] = [];

    createFile(uri: FakeUri, { contents }: { contents: Uint8Array }) {
      this.steps.push(() => files.set(uri.toString(), Buffer.from(contents).toString('latin1')));
    }

    replace(uri: FakeUri, range: { start: number; end: number }, text: string) {
      this.steps.push(() => {
        const held = documents.get(uri.toString())!;
        const lines = held.text.split(/(?<=\n)/);

        held.text = [...lines.slice(0, range.start), text, ...lines.slice(range.end)].join('');
        held.version++;
        held.isDirty = true;
      });
    }
  }

  const api = {
    Uri: FakeUri,
    EndOfLine: { CRLF: 2 },
    Range: class {
      readonly start: number;
      readonly end: number;

      constructor(start: number, _: number, end: number) {
        this.start = start;
        this.end = end;
      }
    },
    WorkspaceEdit,
    window: {
      showWarningMessage: async (question: string) => {
        questions.push(question);
        return answer;
      },
      setStatusBarMessage: () => undefined,
    },
    workspace: {
      asRelativePath: (uri: FakeUri) => uri.path,
      textDocuments: [],
      openTextDocument,
      applyEdit: async (edit: WorkspaceEdit) => {
        edit.steps.forEach((step) => step());
        return true;
      },
      fs: {
        readFile: async (uri: FakeUri) => Buffer.from(files.get(uri.toString()) ?? '', 'latin1'),
        stat: async (uri: FakeUri) => (files.has(uri.toString()) ? {} : Promise.reject(new Error('not there'))),
      },
    },
  };
  /* eslint-disable-next-line @typescript-eslint/no-require-imports */
  const { createText } = requireWithVscode(api, () => require('../../features/apt/aptCreateText') as typeof import('../../features/apt/aptCreateText'));

  const sources = [
    { id: 'mymod', label: 'MyMod', kind: 'mod', base: false, external: false, baseUri: MOD },
    { id: 'rotwk', label: 'ROTWK', kind: 'rotwk', base: true, external: true, baseUri: GAME },
  ];
  const findSource = (uri: FakeUri) => sources.find(({ baseUri }) => uri.path.startsWith(baseUri.path));
  const readTable = () => {
    const key = [MOD_TABLE, GAME_TABLE].find((each) => files.has(each));

    return { key, records: parseStringTable(key ? files.get(key)! : '') };
  };
  const index = {
    whenReady: async () => undefined,
    readFile: async () => undefined,
    findString: (label: string) => {
      const { key, records } = readTable();
      const found = findString(records, label);

      return found && { ...found, uri: FakeUri.parse(key!) };
    },
    listStrings: () => [...readTable().records.values()],
  };
  const services = {
    index,
    gameLanguage: { ensure: async () => undefined },
    archives: {
      loadOrder: { findSource, getStack: () => sources },
      getSources: () => sources,
      getArchivesOf: () => [],
      getArchiveByPath: () => undefined,
      isReadOnlyUri: (uri: FakeUri) => uri.path.startsWith(GAME.path),
      resolveUri: () => undefined,
      scanWorkspace: async () => undefined,
    },
    gameView: {
      invalidate: () => undefined,
      getRoot: async () =>
        buildGameTree(
          [MOD_TABLE, GAME_TABLE]
            .filter((each) => files.has(each))
            .map((each) => ({ entryPath: 'data/lotr.str', origin: 'x', ref: { kind: 'loose' as const, uri: FakeUri.parse(each) } })),
        ),
    },
    targets: { get: () => undefined, takeCreated: () => undefined },
  };

  const made = createAptMovie({ width: 100, height: 100, exports: [] });
  const image = new AptImage(made.apt);
  const constFile = parseConst(made.constFile);
  const { character } = applyAptEdit(image, constFile.movieOffset, { kind: 'addCharacter', type: 'editText' });

  applyAptEdit(image, constFile.movieOffset, { kind: 'character', id: character!, change: { field: 'text', value: '$SoloPlay' } });

  const document = { uri: FakeUri.joinPath(MOD, 'Menu.apt'), image, constFile };

  return {
    questions,
    documents,
    openTextDocument,
    create: (key: string, text: string) => createText(services as never, document as never, key, text),
  };
};

suite('APT text creation', () => {
  test("a mod without a table gets the game's whole one with the text added, once asked", async () => {
    const files = new Map([[GAME_TABLE, TABLE]]);
    const { create, questions } = createFixture(files);

    assert.strictEqual(await create('$StartQuest', 'Begin "the"\nquest'), true);
    assert.strictEqual(files.get(GAME_TABLE), TABLE, 'the game file stays');

    const written = parseStringTable(files.get(MOD_TABLE)!);

    assert.strictEqual(written.get('apt:soloplay')?.text, 'Play alone');
    assert.strictEqual(findString(written, '$StartQuest')?.label, 'APT:StartQuest');
    assert.match(findString(written, '$StartQuest')!.text, /Begin/);
    assert.strictEqual(questions.length, 1);
  });

  test('declining the copy writes nothing', async () => {
    const files = new Map([[GAME_TABLE, TABLE]]);

    assert.strictEqual(await createFixture(files, 'Cancel').create('$StartQuest', 'Go'), false);
    assert.deepStrictEqual([...files.keys()], [GAME_TABLE]);
  });

  test("the mod's own table is appended to and saved, without asking", async () => {
    const files = new Map([
      [GAME_TABLE, TABLE],
      [MOD_TABLE, `${TABLE}\r\nOBJECT:Mine\r\n"Mine"\r\nEND\r\n`],
    ]);
    const { create, questions, documents } = createFixture(files);

    assert.strictEqual(await create('$StartQuest', 'Go'), true);
    assert.deepStrictEqual([...parseStringTable(files.get(MOD_TABLE)!).keys()], ['apt:soloplay', 'object:mine', 'apt:startquest']);
    assert.strictEqual(documents.get(MOD_TABLE)!.isDirty, false);
    assert.strictEqual(questions.length, 0);
  });

  test('a table with unsaved changes, a key that exists, and text the game lacks letters for are refused', async () => {
    const files = new Map([[MOD_TABLE, TABLE]]);
    const { create, documents, openTextDocument } = createFixture(files);

    await assert.rejects(create('$soloplay', 'Again'), /already exists/);
    await assert.rejects(create('$Start Quest', 'Go'), /not a string table label/);
    await assert.rejects(create('$StartQuest', '日本'), /cannot show/);
    await assert.rejects(create('$StartQuest', '  '), /1 to 4000/);
    await openTextDocument(FakeUri.parse(MOD_TABLE));
    documents.get(MOD_TABLE)!.isDirty = true;
    await assert.rejects(create('$StartQuest', 'Go'), /unsaved changes/);
    assert.strictEqual(files.get(MOD_TABLE), TABLE);
  });

  test('without a string table there is none to write into', async () => {
    await assert.rejects(createFixture(new Map()).create('$StartQuest', 'Go'), /No string table/);
  });
});
