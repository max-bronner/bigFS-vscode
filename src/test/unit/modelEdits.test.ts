import * as assert from 'assert';
import { mkdtemp, readFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { createFileEditHistory } from '../../core/createFileEditHistory';
import { decodeFileEditBackup, encodeFileEditBackup, readFileEditBackup } from '../../core/fileEditBackup';
import { requireWithVscode } from './requireWithVscode';
import { listModelProgramChoices } from '../../features/modelBridge/listModelProgramChoices';
import { writeEditedFiles } from '../../features/preview/writeEditedFiles';
import type { BlenderHost } from '../../node/findBlender';
import { findModelPrograms, readBlenderVersion } from '../../node/findModelPrograms';
import type { FoundModelProgram } from '../../node/findModelPrograms';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import type { Uri } from 'vscode';

const MODEL = 'bigfs:/mod.big/art/w3d/un/unit_skn.w3d';
const TEXTURE = 'bigfs:/mod.big/art/textures/unit.tga';
const bytes = (...values: number[]) => Uint8Array.from(values);

const createHost = (present: readonly string[]): BlenderHost => ({
  platform: 'win32',
  env: { PATH: 'C:\\Tools', ProgramFiles: 'C:\\Program Files' },
  home: 'C:\\Users\\u',
  exists: async (file) => present.includes(file),
  list: async (folder) => (folder === 'C:\\Program Files\\Blender Foundation' ? ['Blender 5.3'] : []),
  queryRegistry: async () => undefined,
});
const BLENDER = 'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe';

suite('Model edits from another program', () => {
  test('a returned save is one step over the model and its texture, which undo and redo restore exactly', () => {
    const history = createFileEditHistory();
    const saved = new Map([[MODEL, bytes(1, 1)]]);
    const first = history.record(
      [
        { key: MODEL, content: bytes(2, 2) },
        { key: TEXTURE, content: bytes(9) },
      ],
      (key) => saved.get(key),
    );
    const second = history.record([{ key: MODEL, content: bytes(3, 3) }], (key) => saved.get(key));

    assert.strictEqual(first.changes.length, 2);
    assert.deepStrictEqual(history.find(MODEL)?.content, bytes(3, 3));
    history.undo(second);
    assert.deepStrictEqual(history.find(MODEL)?.content, bytes(2, 2));
    assert.deepStrictEqual(history.find(TEXTURE)?.content, bytes(9));
    history.undo(first);
    assert.deepStrictEqual(history.find(MODEL)?.content, bytes(1, 1));
    assert.deepStrictEqual(history.find(TEXTURE), { key: TEXTURE, content: undefined });
    assert.deepStrictEqual(history.listUnsaved(), []);
    history.redo(first);
    history.redo(second);
    assert.deepStrictEqual(history.find(MODEL)?.content, bytes(3, 3));
    assert.deepStrictEqual(history.find(TEXTURE)?.content, bytes(9));
  });

  test('a save writes every file the steps changed, and after it an undo is unsaved again', () => {
    const history = createFileEditHistory();
    const step = history.record(
      [
        { key: MODEL, content: bytes(2) },
        { key: TEXTURE, content: bytes(9) },
      ],
      () => undefined,
    );

    assert.deepStrictEqual(
      history.listUnsaved().map((file) => file.key),
      [MODEL, TEXTURE],
    );
    history.markSaved(history.listUnsaved());
    assert.deepStrictEqual(history.listUnsaved(), []);
    history.undo(step);
    assert.deepStrictEqual(history.listUnsaved(), [
      { key: MODEL, content: undefined },
      { key: TEXTURE, content: undefined },
    ]);
  });

  test('a revert forgets every edit, so each file reads as saved', () => {
    const history = createFileEditHistory();

    history.record([{ key: MODEL, content: bytes(2) }], () => bytes(1));
    history.clear();
    assert.strictEqual(history.find(MODEL), undefined);
    assert.deepStrictEqual(history.listUnsaved(), []);
  });

  test('a save marks only what it wrote, so a step recorded while it wrote stays unsaved', () => {
    const history = createFileEditHistory();

    history.record([{ key: MODEL, content: bytes(2) }], () => bytes(1));
    const written = history.listUnsaved();

    history.record([{ key: MODEL, content: bytes(3) }], () => bytes(1));
    history.markSaved(written);
    assert.deepStrictEqual(history.listUnsaved(), [{ key: MODEL, content: bytes(3) }]);
  });

  test('undoing past the kept steps still goes back to where the edits started, and steps undone are dropped by a new one', () => {
    const history = createFileEditHistory([], { maxSteps: 3, maxBytes: Infinity });
    const steps = [2, 3, 4, 5, 6].map((value) => history.record([{ key: MODEL, content: bytes(value) }, ...(value === 2 ? [{ key: TEXTURE, content: bytes(9) }] : [])], () => bytes(1)));

    [...steps].reverse().forEach((step) => history.undo(step));
    assert.deepStrictEqual(history.find(MODEL)?.content, bytes(1), 'the model is back as saved');
    assert.deepStrictEqual(history.find(TEXTURE)?.content, bytes(1), 'the texture the first step changed is too');
    assert.deepStrictEqual(history.listUnsaved(), []);
    steps.forEach((step) => history.redo(step));
    assert.deepStrictEqual(history.find(MODEL)?.content, bytes(6));
    assert.deepStrictEqual(history.find(TEXTURE)?.content, bytes(9));

    const short = createFileEditHistory([], { maxSteps: 2, maxBytes: Infinity });
    const first = short.record([{ key: MODEL, content: bytes(2) }], () => bytes(1));
    const undone = short.record([{ key: MODEL, content: bytes(3) }], () => bytes(1));

    short.undo(undone);
    const next = short.record([{ key: MODEL, content: bytes(4) }], () => bytes(1));

    short.undo(next);
    short.undo(first);
    assert.deepStrictEqual(short.find(MODEL)?.content, bytes(1));
  });

  test('past the bytes kept, the oldest steps fold into the next', () => {
    const history = createFileEditHistory([], { maxSteps: Infinity, maxBytes: 10 });
    const steps = [2, 3, 4].map((value) => history.record([{ key: MODEL, content: new Uint8Array(4).fill(value) }], () => new Uint8Array(4).fill(1)));

    assert.deepStrictEqual(steps[0].changes, [], 'the oldest step was folded');
    steps.reverse().forEach((step) => history.undo(step));
    assert.deepStrictEqual(history.find(MODEL)?.content, new Uint8Array(4).fill(1));
  });

  test('a document waits for a save under way before an edit lands, and an edit of a file another editor holds unsaved is found', async () => {
    const fakeVscode = {
      EventEmitter: class {
        event = () => ({ dispose: () => undefined });
        fire(): void {}
        dispose(): void {}
      },
      Uri: { parse: (value: string) => ({ path: value.replace(/^\w+:/, ''), toString: () => value }) },
    };
    const { PreviewDocument, findHeldElsewhere } = requireWithVscode(
      fakeVscode,
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded while the stand-in for vscode is in place
      () => require('../../features/preview/previewDocument') as typeof import('../../features/preview/previewDocument'),
    );
    const uri = fakeVscode.Uri.parse(MODEL) as unknown as Uri;
    const document = new PreviewDocument(uri);
    const order: string[] = [];
    let finish = () => undefined as void;

    document.record([{ key: MODEL, content: bytes(2) }], () => bytes(1));
    const saving = document.save(async (files) => {
      await new Promise<void>((resolve) => (finish = resolve));
      order.push('written');
      return files;
    });
    const edit = document.whenSaved().then(() => {
      order.push('edit');
      document.record([{ key: MODEL, content: bytes(3) }], () => bytes(1));
    });

    await Promise.resolve();
    finish();
    await Promise.all([saving, edit]);
    assert.deepStrictEqual(order, ['written', 'edit']);
    assert.deepStrictEqual(document.history.listUnsaved(), [{ key: MODEL, content: bytes(3) }]);

    document.record([{ key: TEXTURE, content: bytes(9) }], () => undefined);
    assert.deepStrictEqual(document.listOtherUnsaved().map((file) => file.key), [TEXTURE]);
    const other = new PreviewDocument(fakeVscode.Uri.parse('bigfs:/mod.big/art/w3d/un/unit_skl.w3d') as unknown as Uri);

    assert.deepStrictEqual(findHeldElsewhere(other, [document, other], [TEXTURE])?.key, TEXTURE);
    assert.strictEqual(findHeldElsewhere(other, [document, other], ['bigfs:/mod.big/x.tga']), undefined);
    assert.strictEqual(findHeldElsewhere(document, [document, other], [TEXTURE]), undefined, 'its own unsaved files are its own');

    const long = new PreviewDocument(uri);
    const steps = Array.from({ length: 40 }, (_value, at) => long.record([{ key: MODEL, content: bytes(at + 2) }], () => bytes(1)));

    [...steps].reverse().forEach((step) => long.undo(step));
    assert.deepStrictEqual(long.history.listUnsaved(), []);
  });

  test('a backup that cannot be read, or is damaged, gives its reason instead of failing', async () => {
    assert.deepStrictEqual(await readFileEditBackup(() => Promise.reject(new Error('gone'))), { error: 'gone' });
    assert.deepStrictEqual(await readFileEditBackup(() => Promise.resolve(bytes(1, 2, 3))), { error: 'not a bigFS edit backup' });
    assert.deepStrictEqual(await readFileEditBackup(() => Promise.resolve(encodeFileEditBackup([{ key: MODEL, content: bytes(5) }]))), [{ key: MODEL, content: bytes(5) }]);
  });

  test('a backup holds the unsaved bytes and a removal, and a cut one is refused', () => {
    const files = [
      { key: TEXTURE, content: undefined },
      { key: MODEL, content: bytes(1, 2, 3) },
    ];
    const backup = encodeFileEditBackup(files);
    const restored = createFileEditHistory(decodeFileEditBackup(backup) as typeof files);

    assert.deepStrictEqual(decodeFileEditBackup(backup), files);
    assert.deepStrictEqual(restored.listUnsaved(), files);
    assert.deepStrictEqual(decodeFileEditBackup(backup.subarray(0, backup.length - 1)), { error: 'the backup ends early' });
    assert.deepStrictEqual(decodeFileEditBackup(bytes(1, 2, 3)), { error: 'not a bigFS edit backup' });
  });

  test('a save writes archive entries in one archive write and loose files on disk, removing a file edited away', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-model-edits-'));
    const archived: { uri: Uri; content: Uint8Array }[][] = [];
    const deleted: string[] = [];
    const archives = {
      writeFiles: async (files: { uri: Uri; content: Uint8Array }[]) => void archived.push(files),
      delete: async (uri: Uri) => void deleted.push(uri.path),
    } as unknown as ArchiveModel;
    const fileUri = (file: string) => ({ scheme: 'file', fsPath: file, path: file }) as unknown as Uri;
    const entryUri = (entry: string) => ({ scheme: 'bigfs', path: entry }) as unknown as Uri;
    const stale = path.join(folder, 'art', 'textures', 'old.tga');

    try {
      await writeEditedFiles(archives, [{ uri: fileUri(stale), content: bytes(1) }]);
      await writeEditedFiles(archives, [
        { uri: entryUri('/mod.big/art/w3d/a.w3d'), content: bytes(1) },
        { uri: entryUri('/mod.big/art/textures/a.tga'), content: bytes(2) },
        { uri: entryUri('/mod.big/art/textures/b.tga'), content: undefined },
        { uri: fileUri(path.join(folder, 'art', 'w3d', 'un', 'unit_skn.w3d')), content: bytes(7, 7) },
        { uri: fileUri(stale), content: undefined },
      ]);

      assert.deepStrictEqual(
        archived.map((files) => files.map((file) => file.uri.path)),
        [['/mod.big/art/w3d/a.w3d', '/mod.big/art/textures/a.tga']],
      );
      assert.deepStrictEqual(deleted, ['/mod.big/art/textures/b.tga']);
      assert.deepStrictEqual(await readFile(path.join(folder, 'art', 'w3d', 'un', 'unit_skn.w3d')), Buffer.from([7, 7]));
      await assert.rejects(readFile(stale));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test('a removal that fails is given back and not counted as written, while an entry already gone is', async () => {
    const entryUri = (entry: string) => ({ scheme: 'bigfs', path: entry, toString: () => `bigfs:${entry}` }) as unknown as Uri;
    const archives = {
      writeFiles: async () => undefined,
      delete: async (uri: Uri) => {
        throw uri.path.endsWith('gone.tga') ? Object.assign(new Error('not found'), { code: 'FileNotFound' }) : new Error('the archive is locked');
      },
    } as unknown as ArchiveModel;
    const result = await writeEditedFiles(archives, [
      { uri: entryUri('/mod.big/a.w3d'), content: bytes(1) },
      { uri: entryUri('/mod.big/locked.tga'), content: undefined },
      { uri: entryUri('/mod.big/gone.tga'), content: undefined },
    ]);

    assert.deepStrictEqual(result.written.map((file) => file.uri.path), ['/mod.big/a.w3d', '/mod.big/gone.tga']);
    assert.deepStrictEqual(result.failed.map(({ file, reason }) => [file.uri.path, reason]), [['/mod.big/locked.tga', 'the archive is locked']]);
  });

  test('Blender is found with the version its folder names, and a setting naming a missing program finds nothing', async () => {
    assert.deepStrictEqual(await findModelPrograms('', createHost([BLENDER])), [
      { id: 'blender', name: 'Blender', version: '5.3', path: BLENDER, source: 'folder' },
    ]);
    assert.deepStrictEqual(await findModelPrograms('', createHost([])), []);
    assert.deepStrictEqual(await findModelPrograms('E:\\missing\\blender.exe', createHost([BLENDER])), []);
    assert.strictEqual(readBlenderVersion('/opt/blender-4.2.1-linux-x64/blender'), '4.2.1');
    assert.strictEqual(readBlenderVersion('C:\\Steam\\steamapps\\common\\Blender\\blender.exe'), undefined);
  });

  suite('the Edit Model pick', () => {
    const found: FoundModelProgram[] = [{ id: 'blender', name: 'Blender', version: '5.3', path: BLENDER, source: 'folder' }];
    const none = { found: [], blenderPath: '', commandLine: '', remembered: [] };

    test('offers the programs found, then Open with… last', () => {
      const choices = listModelProgramChoices({ ...none, found });

      assert.deepStrictEqual(
        choices.map((choice) => [choice.kind, choice.label]),
        [
          ['blender', 'Blender 5.3'],
          ['openWith', 'Open with…'],
        ],
      );
      assert.strictEqual(choices[1].detail, undefined);
    });

    test('offers only Open with…, with a hint, when nothing is found', () => {
      const choices = listModelProgramChoices(none);

      assert.deepStrictEqual(
        choices.map((choice) => choice.kind),
        ['openWith'],
      );
      assert.match(choices[0].detail ?? '', /No 3D program/);
    });

    test('offers the configured command and programs picked before, the one used last first', () => {
      const remembered = ['C:\\Apps\\Modeler\\modeler.exe', '/usr/bin/sculpt'];
      const choices = listModelProgramChoices({ found, blenderPath: '', commandLine: 'tool "{glb}"', remembered, last: 'program:/usr/bin/sculpt' });

      assert.deepStrictEqual(
        choices.map((choice) => choice.label),
        ['sculpt', 'Blender 5.3', 'Configured command', 'modeler', 'Open with…'],
      );
    });

    test('still offers Blender a setting names when it is not there, to say so when picked', () => {
      const [blender] = listModelProgramChoices({ ...none, blenderPath: 'E:\\missing.exe' });

      assert.deepStrictEqual(
        { kind: blender.kind, description: blender.description, isFound: blender.kind === 'blender' && blender.isFound },
        { kind: 'blender', description: 'not found at E:\\missing.exe', isFound: false },
      );
    });
  });

  test('the menus and the palette offer Edit Model…, and no other command opens a model in another program', async () => {
    const manifest = JSON.parse(await readFile(path.resolve(__dirname, '..', '..', '..', 'package.json'), 'utf8')) as {
      contributes: { commands: { command: string }[]; menus: Record<string, { command?: string; when?: string }[]> };
    };
    const { menus, commands } = manifest.contributes;
    const offered = [...commands.map((each) => each.command), ...Object.values(menus).flatMap((items) => items.map((item) => item.command))];

    assert.ok(menus['bigfs.modelActions'].some((item) => item.command === 'bigfs.editModel'));
    assert.ok(commands.some((each) => each.command === 'bigfs.editModel'));
    for (const old of ['bigfs.editModelInBlender', 'bigfs.openModelIn3dProgram']) {
      assert.ok(!offered.includes(old), `${old} is not offered`);
    }
  });
});
