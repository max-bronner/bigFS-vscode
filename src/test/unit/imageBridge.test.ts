import * as assert from 'assert';
import { access, mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { decodeBmp } from '../../formats/texture/decodeBmp';
import { encodeDds, encodeTga } from '../../formats/texture/textureEncode';
import { decodeDds, decodeTga, readDdsLayout } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { convertImageSave } from '../../game/imageExchange/convertImageSave';
import { describeImageWarnings } from '../../game/imageExchange/describeImageWarnings';
import { planImageEdit } from '../../game/imageExchange/planImageEdit';
import { findDefaultEditorChoice, listImageEditorChoices } from '../../features/imageBridge/listImageEditorChoices';
import { findImageEditors } from '../../node/findImageEditors';
import type { FoundImageEditor } from '../../node/findImageEditors';
import { toProgramCommand } from '../../node/launchProgram';
import { decodePng, encodePng } from '../../node/png';
import type { ProgramHost } from '../../node/programHost';
import { watchSavedFiles } from '../../node/watchSavedFiles';
import { cleanOldWorkFolders, createWorkFolder } from '../../node/workFolder';
import { requireWithVscode } from './requireWithVscode';

const codecs = { encodePng, decodePng };

const createImage = (side: number, hasAlpha: boolean): RgbaImage => {
  const pixels = new Uint8Array(side * side * 4);

  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      pixels.set([(x * 255) / (side - 1), (y * 255) / (side - 1), 128, hasAlpha ? 255 - Math.round((y * 255) / (side - 1)) : 255], (y * side + x) * 4);
    }
  }
  return { width: side, height: side, pixels };
};

const paint = ({ width, height, pixels }: RgbaImage): RgbaImage => {
  const painted = Uint8Array.from(pixels);

  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width / 2; x++) {
      painted.set([255, 255, 255], (y * width + x) * 4);
    }
  }
  return { width, height, pixels: painted };
};

const buildBmp = (width: number, rows: number[][][]): Uint8Array => {
  const rowLength = Math.ceil((width * 3) / 4) * 4;
  const bytes = Buffer.alloc(54 + rowLength * rows.length);

  bytes.write('BM', 0, 'latin1');
  bytes.writeUInt32LE(bytes.length, 2);
  bytes.writeUInt32LE(54, 10);
  bytes.writeUInt32LE(40, 14);
  bytes.writeInt32LE(width, 18);
  bytes.writeInt32LE(rows.length, 22);
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(24, 28);
  rows.forEach((row, y) => row.forEach((pixel, x) => bytes.set(pixel, 54 + (rows.length - 1 - y) * rowLength + x * 3)));
  return bytes;
};

const createHost = (present: readonly string[], folders: Record<string, string[]>, appPaths: Record<string, string> = {}): ProgramHost => ({
  platform: 'win32',
  env: { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' },
  home: 'C:\\Users\\u',
  exists: async (file) => present.includes(file),
  list: async (folder) => folders[folder] ?? [],
  queryRegistry: async (key) => {
    const name = key.slice(key.lastIndexOf('\\') + 1);

    return appPaths[name] ? `\r\n${key}\r\n    (Default)    REG_SZ    ${appPaths[name]}\r\n` : undefined;
  },
});

suite('Edit Image', () => {
  suite('a DDS edited as PNG and saved back', () => {
    for (const format of ['DXT1', 'DXT3', 'DXT5', 'RGBA'] as const) {
      test(`keeps ${format}, its alpha and its mip level count`, () => {
        const hasAlpha = format !== 'DXT1';
        const original = Buffer.from(encodeDds(createImage(16, hasAlpha), format, 3));
        const plan = planImageEdit('unit.dds', original, 'png', codecs);

        assert.strictEqual(plan.editName, 'unit.png');
        assert.ok(plan.isDds);
        const handed = decodePng(plan.editContent);

        assert.deepStrictEqual([handed.width, handed.height], [16, 16]);
        const saved = convertImageSave('unit.png', Buffer.from(encodePng(paint(handed))), plan, decodePng);
        const layout = readDdsLayout(saved.content);
        const back = decodeDds(saved.content);

        assert.strictEqual(layout.format, format === 'RGBA' ? 'uncompressed 32-bit' : format);
        assert.strictEqual(layout.levelCount, 3, 'the original mip level count');
        assert.strictEqual(back.levels.length, 3);
        assert.deepStrictEqual(Array.from(back.levels[0].pixels.subarray(0, 3)), [255, 255, 255], 'the paint is in');
        const bottomAlpha = back.levels[0].pixels[(15 * 16) * 4 + 3];

        assert.ok(hasAlpha ? bottomAlpha < 40 : bottomAlpha === 255, `alpha ${bottomAlpha}`);
        assert.deepStrictEqual(saved.warnings, []);
      });
    }

    test('a DDS handed as TGA comes back as the DDS too', () => {
      const original = Buffer.from(encodeDds(createImage(8, true), 'DXT5', true));
      const plan = planImageEdit('unit.dds', original, 'tga', codecs);
      const handed = decodeTga(plan.editContent);

      assert.strictEqual(plan.editName, 'unit.tga');
      assert.ok(handed.hasAlpha);
      const saved = convertImageSave('unit.tga', Buffer.from(encodeTga(handed.levels[0], true)), plan, decodePng);

      assert.deepStrictEqual(readDdsLayout(saved.content), { format: 'DXT5', levelCount: 4 });
    });

    test('a DDS opened directly is kept as saved when it matches, and normalised when the editor changed its format', () => {
      const image = createImage(8, false);
      const original = Buffer.from(encodeDds(image, 'DXT1', true));
      const plan = planImageEdit('Unit Tex&1.dds', original, 'dds', codecs);

      assert.strictEqual(plan.editName, 'Unit_Tex_1.dds', 'a name no shell reads as more');
      assert.deepStrictEqual(Buffer.from(plan.editContent), original);
      const alike = Buffer.from(encodeDds(paint(image), 'DXT1', true));
      const kept = convertImageSave(plan.editName, alike, plan, decodePng);

      assert.strictEqual(kept.content, alike);
      assert.ok(!kept.isNormalised);
      const changed = convertImageSave(plan.editName, Buffer.from(encodeDds(paint(image), 'DXT5', false)), plan, decodePng);

      assert.deepStrictEqual(readDdsLayout(changed.content), { format: 'DXT1', levelCount: 4 });
      assert.ok(changed.isNormalised);
    });
  });

  test('a TGA is written back as saved, or encoded as a TGA again when saved as another format, and another image refuses a format not its own', () => {
    const tga = Buffer.from(encodeTga(createImage(4, false), false));
    const plan = planImageEdit('unit.tga', tga, 'png', codecs);

    assert.strictEqual(plan.editName, 'unit.tga');
    assert.ok(!plan.isDds);
    const edited = Buffer.from(encodeTga(paint(createImage(4, false)), false));
    const saved = convertImageSave('unit.tga', edited, plan, decodePng);

    assert.strictEqual(saved.content, edited);
    assert.deepStrictEqual(saved.warnings, []);
    const asPng = convertImageSave('unit.png', Buffer.from(encodePng(paint(createImage(4, false)))), plan, decodePng);
    const back = decodeTga(asPng.content);

    assert.ok(asPng.isNormalised);
    assert.strictEqual(back.format, 'TGA 24-bit');
    assert.deepStrictEqual(Array.from(back.levels[0].pixels.subarray(0, 3)), [255, 255, 255]);
    const pngPlan = planImageEdit('unit.png', Buffer.from(encodePng(createImage(4, false))), 'png', codecs);

    assert.throws(() => convertImageSave('unit.bmp', buildBmp(1, [[[0, 0, 0]]]), pngPlan, decodePng), /unit\.bmp holds BMP, not the PNG the image is/);
  });

  test('a DXT1 texture with 1-bit alpha keeps its holes, and a texture of odd sides keeps its mip level count', () => {
    const side = 8;
    const holed = createImage(side, false);

    for (let at = 0; at < side * side; at++) {
      holed.pixels[at * 4 + 3] = at % side < side / 2 ? 0 : 255;
    }
    const plan = planImageEdit('unit.dds', Buffer.from(encodeDds(holed, 'DXT1', true)), 'png', codecs);
    const saved = convertImageSave('unit.png', Buffer.from(plan.editContent), plan, decodePng);
    const back = decodeDds(saved.content).levels[0];

    assert.deepStrictEqual(readDdsLayout(saved.content), { format: 'DXT1', levelCount: 4 });
    assert.deepStrictEqual([back.pixels[3], back.pixels[(side - 1) * 4 + 3]], [0, 255]);
    assert.deepStrictEqual(saved.warnings, [], 'the holes were there before');

    const odd = { width: 12, height: 6, pixels: new Uint8Array(12 * 6 * 4).fill(90) };
    const oddPlan = planImageEdit('odd.dds', Buffer.from(encodeDds(odd, 'DXT5', true)), 'png', codecs);
    const oddSaved = convertImageSave('odd.png', Buffer.from(encodePng(odd)), oddPlan, decodePng);

    assert.deepStrictEqual(readDdsLayout(oddSaved.content), { format: 'DXT5', levelCount: 4 }, '12×6, 6×3, 3×1, 1×1');
    assert.deepStrictEqual(oddSaved.warnings.map((warning) => warning.kind), ['notPowerOfTwo']);
  });

  test('a save warns when the size changed or is no power of two, and when alpha appeared or went', () => {
    const plan = planImageEdit('unit.dds', Buffer.from(encodeDds(createImage(8, false), 'DXT5', true)), 'png', codecs);
    const resized = convertImageSave('unit.png', Buffer.from(encodePng(createImage(6, true))), plan, decodePng);

    assert.deepStrictEqual(
      resized.warnings.map((warning) => warning.kind),
      ['resized', 'notPowerOfTwo', 'alphaAdded'],
    );
    assert.deepStrictEqual(readDdsLayout(resized.content).format, 'DXT5', 'warned, not refused');
    const lines = describeImageWarnings(resized.warnings);

    assert.match(lines[0], /from 8×8 to 6×6/);
    assert.match(lines[1], /6×6 is not a power of two/);
    const alphaPlan = planImageEdit('unit.png', Buffer.from(encodePng(createImage(4, true))), 'png', codecs);

    assert.deepStrictEqual(
      convertImageSave('unit.png', Buffer.from(encodePng(createImage(4, false))), alphaPlan, decodePng).warnings,
      [{ kind: 'alphaRemoved' }],
    );
  });

  test('a BMP reads bottom up, its rows padded', () => {
    const image = decodeBmp(buildBmp(3, [[[0, 0, 255], [0, 255, 0], [255, 0, 0]], [[1, 2, 3], [4, 5, 6], [7, 8, 9]]]));

    assert.deepStrictEqual([image.width, image.height], [3, 2]);
    assert.deepStrictEqual(Array.from(image.pixels.subarray(0, 12)), [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
    assert.deepStrictEqual(Array.from(image.pixels.subarray(12, 16)), [3, 2, 1, 255]);
    assert.throws(() => decodeBmp(buildBmp(3, [[[0, 0, 0]]]).subarray(0, 56)), /past the end/);
  });

  const buildMaskedBmp = (masks: readonly number[], value: number) => {
    const bytes = Buffer.alloc(14 + 56 + 4);

    bytes.write('BM', 0, 'latin1');
    bytes.writeUInt32LE(bytes.length, 2);
    bytes.writeUInt32LE(70, 10);
    bytes.writeUInt32LE(56, 14);
    bytes.writeInt32LE(1, 18);
    bytes.writeInt32LE(1, 22);
    bytes.writeUInt16LE(1, 26);
    bytes.writeUInt16LE(32, 28);
    bytes.writeUInt32LE(3, 30);
    masks.forEach((mask, index) => bytes.writeUInt32LE(mask >>> 0, 54 + index * 4));
    bytes.writeUInt32LE(value >>> 0, 70);
    return bytes;
  };

  test('a BMP of 32 bits reads its channel masks, a mask of every bit included, and one of 8 bits reads its palette', () => {
    assert.deepStrictEqual(Array.from(decodeBmp(buildMaskedBmp([0xf800, 0x07e0, 0x001f, 0], 0xffff)).pixels), [255, 255, 255, 255]);
    assert.deepStrictEqual(Array.from(decodeBmp(buildMaskedBmp([0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000], 0x80102030)).pixels), [0x10, 0x20, 0x30, 0x80]);
    assert.deepStrictEqual(Array.from(decodeBmp(buildMaskedBmp([0xffffffff, 0, 0, 0], 0xffffffff)).pixels.subarray(0, 1)), [255]);

    const paletted = Buffer.alloc(54 + 8 + 4);

    paletted.write('BM', 0, 'latin1');
    paletted.writeUInt32LE(paletted.length, 2);
    paletted.writeUInt32LE(62, 10);
    paletted.writeUInt32LE(40, 14);
    paletted.writeInt32LE(1, 18);
    paletted.writeInt32LE(1, 22);
    paletted.writeUInt16LE(1, 26);
    paletted.writeUInt16LE(8, 28);
    paletted.set([0, 0, 0, 0, 30, 20, 10, 0], 54);
    paletted[62] = 1;
    assert.deepStrictEqual(Array.from(decodeBmp(paletted).pixels), [10, 20, 30, 255]);
  });

  test('the editors are found in their install folders and under App Paths, each once', async () => {
    const paintNet = 'C:\\Program Files\\paint.net\\paintdotnet.exe';
    const gimp = 'C:\\Program Files\\GIMP 3\\bin\\gimp-3.0.exe';
    const photoshop = 'D:\\Adobe\\Photoshop 2026\\Photoshop.exe';
    const host = createHost(
      [paintNet, gimp, photoshop],
      { 'C:\\Program Files': ['GIMP 2', 'GIMP 3', 'paint.net'], 'C:\\Program Files\\GIMP 3\\bin': ['gimp-3.0.exe', 'gimp-console-3.0.exe'] },
      { 'Photoshop.exe': `"${photoshop}"`, 'krita.exe': 'D:\\gone\\krita.exe' },
    );

    assert.deepStrictEqual(await findImageEditors(host), [
      { id: 'photoshop', name: 'Photoshop', path: photoshop },
      { id: 'gimp', name: 'GIMP', path: gimp },
      { id: 'paintdotnet', name: 'Paint.NET', path: paintNet },
    ]);
    assert.deepStrictEqual(await findImageEditors(createHost([], {})), []);
  });

  test('the pick lists the editors found and the programs picked before, the one used last first, Open with… last', () => {
    const found: FoundImageEditor[] = [
      { id: 'gimp', name: 'GIMP', path: 'C:\\GIMP\\gimp.exe' },
      { id: 'krita', name: 'Krita', path: 'C:\\Krita\\krita.exe' },
    ];
    const choices = listImageEditorChoices({ found, remembered: ['C:\\Tools\\aseprite.exe'], last: 'editor:krita' });

    assert.deepStrictEqual(
      choices.map((choice) => [choice.label, choice.remembered]),
      [['Krita', undefined], ['GIMP', undefined], ['aseprite', 'C:\\Tools\\aseprite.exe'], ['Open with…', undefined]],
    );
    assert.match(listImageEditorChoices({ found: [], remembered: [] })[0].detail ?? '', /None of Photoshop/);
    assert.strictEqual(findDefaultEditorChoice('krita', found)?.label, 'Krita');
    assert.strictEqual(findDefaultEditorChoice('photoshop', found), undefined, 'an editor not found asks');
    assert.strictEqual(findDefaultEditorChoice('D:\\Apps\\editor.exe', found)?.kind, 'program');
    assert.strictEqual(findDefaultEditorChoice(' ', found), undefined);
  });

  test('a command line fills any placeholder, and a script is refused with how to start it', () => {
    assert.deepStrictEqual(toProgramCommand('"C:\\Apps\\My Editor.exe" --open "{file}" {missing}', { file: 'C:\\W\\a.png' }), {
      command: 'C:\\Apps\\My Editor.exe',
      args: ['--open', 'C:\\W\\a.png', '{missing}'],
    });
    if (process.platform === 'win32') {
      assert.throws(() => toProgramCommand('C:/Tools/edit.cmd "{file}"', { file: 'a.png' }), /start it as cmd \/c "C:\/Tools\/edit\.cmd" "\{file\}"/);
    }
  });

  test('a watch that starts on the handed file hands over only a save made after', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-image-watch-'));
    const handed: string[] = [];

    try {
      await writeFile(path.join(folder, 'unit.png'), 'first');
      const watch = watchSavedFiles(folder, { isWatched: (name) => name.startsWith('unit.') }, async (file) => void handed.push(path.basename(file)), 60_000, false);

      try {
        await watch.check();
        await watch.check();
        assert.deepStrictEqual(handed, [], 'the handed file is not a save');
        await writeFile(path.join(folder, 'unit.png'), 'second save');
        await watch.check();
        await watch.check();
        assert.deepStrictEqual(handed, ['unit.png']);

        await writeFile(path.join(folder, 'save.tmp'), 'third save, a longer one');
        await rm(path.join(folder, 'unit.png'));
        await watch.check();
        await rename(path.join(folder, 'save.tmp'), path.join(folder, 'unit.png'));
        await watch.check();
        await watch.check();
        assert.deepStrictEqual(handed, ['unit.png', 'unit.png'], 'taken once, after the rename');
      } finally {
        watch.dispose();
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test('old work folders of one prefix are cleaned, another prefix\'s left alone', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'bigfs-work-root-'));

    try {
      const image = await createWorkFolder('bigfs-image-', root);
      const model = await createWorkFolder('bigfs-model-', root);
      const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

      await Promise.all([image, model].map((work) => utimes(work, old, old)));
      await writeFile(path.join(image, 'bigfs-owner.json'), JSON.stringify({ pid: 999_999 }));
      await writeFile(path.join(model, 'bigfs-owner.json'), JSON.stringify({ pid: 999_999 }));
      await Promise.all([image, model].map((work) => utimes(work, old, old)));
      assert.deepStrictEqual(await cleanOldWorkFolders('bigfs-image-', root, Date.now(), () => false), [image]);
      assert.ok(JSON.parse(await readFile(path.join(model, 'bigfs-owner.json'), 'utf8')));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  suite('in VS Code', () => {
    const toFileUri = (fsPath: string) => ({ scheme: 'file', fsPath, path: fsPath.replace(/\\/g, '/'), toString: () => `file:///${fsPath.replace(/\\/g, '/')}` });

    const createFakeVscode = () => {
      const shown = { warnings: [] as string[], errors: [] as string[], statuses: [] as string[], picks: [] as unknown[] };

      return {
        shown,
        ProgressLocation: { Notification: 15 },
        ViewColumn: { Active: -1 },
        StatusBarAlignment: { Left: 1 },
        FileType: { File: 1, Directory: 2 },
        TabInputCustom: class {},
        TabInputText: class {},
        ThemeIcon: class {},
        Disposable: class {
          public constructor(private readonly onDispose: () => void) {}
          public dispose() {
            this.onDispose();
          }
        },
        Uri: { file: toFileUri, parse: (value: string) => toFileUri(value.replace(/^file:\/\/\//, '')) },
        commands: { executeCommand: async () => undefined },
        workspace: { fs: { stat: async (uri: { fsPath: string }) => stat(uri.fsPath) } },
        window: {
          tabGroups: { all: [], onDidChangeTabs: () => ({ dispose: () => undefined }) },
          createStatusBarItem: () => ({ show: () => undefined, dispose: () => undefined }),
          showWarningMessage: async (message: string) => void shown.warnings.push(message),
          showInformationMessage: async () => undefined,
          showErrorMessage: async (message: string) => void shown.errors.push(message),
          setStatusBarMessage: (message: string) => void shown.statuses.push(message),
          withProgress: async (_options: unknown, task: () => Promise<unknown>) => task(),
          showQuickPick: async (items: { target: unknown }[]) => {
            shown.picks.push(...items);
            return items[0];
          },
        },
      };
    };

    test('each save in the editor lands in the preview as one undoable edit, a DDS in its own format, and the session cleans up', async function () {
      this.timeout(20_000);
      const vscode = createFakeVscode();
      const { startImageSession } = requireWithVscode(
        vscode,
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded while the stand-in for vscode is in place
        () => require('../../features/imageBridge/startImageSession') as typeof import('../../features/imageBridge/startImageSession'),
      );
      const applied: { uri: unknown; contents: Uint8Array[]; label: string }[] = [];
      const uri = toFileUri('C:\\mod\\art\\textures\\unit.dds');
      let ended = 0;
      const original = Buffer.from(encodeDds(createImage(16, true), 'DXT5', 2));
      const session = await startImageSession(
        { subscriptions: [] } as never,
        {
          modelEdits: {
            apply: async (to: unknown, files: { content: Uint8Array }[], label: string) => void applied.push({ uri: to, contents: files.map((file) => file.content), label }),
            find: () => undefined,
          },
          log: { info: () => undefined },
        } as never,
        {
          uri: uri as never,
          bytes: original,
          editor: { name: 'Stub', command: { command: process.execPath, args: ['-e', ''] } },
          ddsFormat: 'png',
          onEnd: () => void ended++,
        },
      );

      assert.ok(session);
      try {
        assert.strictEqual(path.basename(session.editFile), 'unit.png');
        await session.check();
        assert.strictEqual(applied.length, 0, 'nothing comes back before a save');
        await writeFile(session.editFile, encodePng(paint(decodePng(await readFile(session.editFile)))));
        await session.check();
        assert.strictEqual(applied.length, 1);
        assert.strictEqual(applied[0].uri, uri);
        assert.strictEqual(applied[0].label, 'Save in Stub');
        assert.deepStrictEqual(readDdsLayout(applied[0].contents[0]), { format: 'DXT5', levelCount: 2 });
        assert.deepStrictEqual(Array.from(decodeDds(applied[0].contents[0]).levels[0].pixels.subarray(0, 3)), [255, 255, 255]);
        assert.match(vscode.shown.statuses[0], /unit\.dds from Stub taken as DXT5/);

        await writeFile(session.editFile, encodePng(createImage(12, true)));
        await session.check();
        assert.strictEqual(applied.length, 2);
        assert.match(vscode.shown.warnings[0], /from 16×16 to 12×12/);
      } finally {
        session.end();
      }

      session.end();
      assert.strictEqual(ended, 1, 'ended once, however often it is ended');
      for (let tries = 0; tries < 50 && (await access(session.work).then(() => true, () => false)); tries++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await assert.rejects(access(session.work), 'the work folder is removed');
    });

    test('an image the game ships is copied into the mod picked, at its game path, and a copy the mod holds is edited as it is', async () => {
      const root = await mkdtemp(path.join(os.tmpdir(), 'bigfs-image-mod-'));
      const install = path.join(root, 'install');
      const mod = path.join(root, 'mod');
      const vscode = createFakeVscode();

      try {
        await mkdir(path.join(install, 'art', 'textures'), { recursive: true });
        await mkdir(mod);
        await writeFile(path.join(install, 'art', 'textures', 'unit.tga'), 'retail');
        const { copyImageIntoMod } = requireWithVscode(
          vscode,
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded while the stand-in for vscode is in place
          () => require('../../services/editorBridge/copyImageIntoMod') as typeof import('../../services/editorBridge/copyImageIntoMod'),
        );
        const kept: unknown[] = [];
        const modSource = { id: 'mod', kind: 'mod', base: false, external: false, baseUri: toFileUri(mod), label: 'mod' };
        const archives = {
          loadOrder: { findSource: () => ({ baseUri: toFileUri(install) }) },
          readFiles: async () => undefined,
          getSources: () => [modSource],
          getArchivesOf: () => [],
          isReadOnlyUri: () => false,
        };
        const store = { get: () => undefined, set: async (target: unknown) => void kept.push(target), takeCreated: () => undefined };
        const retail = toFileUri(path.join(install, 'art', 'textures', 'unit.tga'));
        const copy = await copyImageIntoMod(archives as never, store as never, retail as never);

        assert.deepStrictEqual(
          vscode.shown.picks.map((item) => (item as { detail?: string; label: string }).detail ?? (item as { label: string }).label),
          [mod, '$(file-zip) Choose Archive…', '$(new-file) New Archive…'],
          'the mod folders are offered, and an archive picked or made',
        );
        assert.deepStrictEqual(kept, [{ kind: 'folder', fsPath: mod }], 'the choice is kept, as the object graph keeps it');
        assert.strictEqual(copy?.fsPath, path.join(mod, 'art', 'textures', 'unit.tga'));
        assert.strictEqual(await readFile(copy.fsPath, 'utf8'), 'retail');

        await writeFile(copy.fsPath, 'edited in the mod');
        const again = await copyImageIntoMod(archives as never, store as never, retail as never, { kind: 'folder', fsPath: mod });

        assert.strictEqual(again?.fsPath, copy.fsPath);
        assert.strictEqual(await readFile(copy.fsPath, 'utf8'), 'edited in the mod', 'the mod\'s copy is not written over');
        assert.strictEqual(await readFile(retail.fsPath, 'utf8'), 'retail', 'the game\'s file is untouched');

        const asked: string[] = [];
        const declined = await copyImageIntoMod(archives as never, store as never, retail as never, { kind: 'folder', fsPath: mod }, async (held) => {
          asked.push(held.fsPath);
          return false;
        });
        const accepted = await copyImageIntoMod(archives as never, store as never, retail as never, { kind: 'folder', fsPath: mod }, async () => true);

        assert.strictEqual(declined, undefined, 'a no gives no file to write');
        assert.deepStrictEqual(asked, [copy.fsPath]);
        assert.strictEqual(accepted?.fsPath, copy.fsPath);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  });
});
