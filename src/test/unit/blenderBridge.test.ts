import * as assert from 'assert';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'fs/promises';
import { cleanOldModelWorkFolders, createModelWorkFolder, removeModelWorkFolder } from '../../node/modelWorkFolder';
import os from 'os';
import path from 'path';
import { findBlender, listBlenderCandidates, parseBlenderRegistry } from '../../node/findBlender';
import type { BlenderHost } from '../../node/findBlender';
import { listBlenderArguments } from '../../node/launchBlender';
import { findUnsafeValue, launchModelProgram, splitCommandLine } from '../../node/launchModelProgram';
import { getWorkFileStem } from '../../features/modelBridge/prepareModelWork';
import { parseBlenderExport, watchBlenderExports } from '../../node/watchBlenderExports';
import type { BlenderExport } from '../../node/watchBlenderExports';

const createWindowsHost = (present: readonly string[]): BlenderHost => ({
  platform: 'win32',
  env: { PATH: 'C:\\Tools;C:\\Bin', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' },
  home: 'C:\\Users\\u',
  exists: async (file) => present.includes(file),
  list: async (folder) => (folder === 'C:\\Program Files\\Blender Foundation' ? ['Blender 4.2', 'Blender 4.10', 'Readme'] : []),
  queryRegistry: async (key) =>
    key.endsWith('App Paths\\blender.exe') ? '\r\nHKEY_LOCAL_MACHINE\\...\r\n    (Default)    REG_SZ    D:\\Apps\\Blender\\blender.exe\r\n' : undefined,
});

suite('Blender bridge', () => {
  test('Blender is looked for in the setting alone when it is set', async () => {
    assert.deepStrictEqual(await listBlenderCandidates('E:\\blender.exe', createWindowsHost([])), [{ path: 'E:\\blender.exe', source: 'setting' }]);
  });

  test('without the setting, the PATH comes first, then the install folders newest first, then the registry', async () => {
    const candidates = await listBlenderCandidates('', createWindowsHost([]));

    assert.deepStrictEqual(
      candidates.map(({ path: file, source }) => `${source} ${file}`),
      [
        'path C:\\Tools\\blender.exe',
        'path C:\\Bin\\blender.exe',
        'folder C:\\Program Files\\Blender Foundation\\Blender 4.10\\blender.exe',
        'folder C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
        'folder C:\\Program Files (x86)\\Steam\\steamapps\\common\\Blender\\blender.exe',
        'registry D:\\Apps\\Blender\\blender.exe',
      ],
    );
  });

  test('the first candidate on disk is the one found', async () => {
    const host = createWindowsHost(['D:\\Apps\\Blender\\blender.exe', 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe']);

    assert.deepStrictEqual(await findBlender('', host), {
      path: 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
      source: 'folder',
    });
    assert.strictEqual(await findBlender('E:\\missing.exe', host), undefined);
  });

  test('the registry, which takes a process to ask, is asked only when no other place has Blender', async () => {
    const asked: string[] = [];
    const countingHost = (present: readonly string[]): BlenderHost => {
      const host = createWindowsHost(present);

      return { ...host, queryRegistry: (key) => (asked.push(key), host.queryRegistry(key)) };
    };

    await findBlender('', countingHost(['C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe']));
    assert.deepStrictEqual(asked, []);
    assert.deepStrictEqual(await findBlender('', countingHost(['D:\\Apps\\Blender\\blender.exe'])), { path: 'D:\\Apps\\Blender\\blender.exe', source: 'registry' });
    assert.ok(asked.length > 0);
  });

  test('work folders older than a day that no running window owns are removed, and none in use', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'bigfs-work-root-'));
    const day = 24 * 60 * 60 * 1000;

    try {
      const old = await createModelWorkFolder(root);
      const owned = await createModelWorkFolder(root);
      const fresh = await createModelWorkFolder(root);
      const other = path.join(root, 'something-else');

      await mkdir(other);
      await writeFile(path.join(old.work, 'bigfs-owner.json'), JSON.stringify({ pid: 999_999 }));
      await writeFile(path.join(owned.work, 'bigfs-owner.json'), JSON.stringify({ pid: 4242 }));
      const later = Date.now() + 2 * day;
      const removed = await cleanOldModelWorkFolders(root, later, (pid) => pid === 4242);

      assert.deepStrictEqual(removed, [old.work]);
      assert.deepStrictEqual((await readdir(root)).sort(), [path.basename(owned.work), path.basename(fresh.work), 'something-else'].sort());
      assert.deepStrictEqual(await cleanOldModelWorkFolders(root, Date.now(), () => false), []);
      await removeModelWorkFolder(fresh.work);
      await assert.rejects(readdir(fresh.work));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('the registry gives the App Paths program and an install folder\'s', () => {
    assert.deepStrictEqual(
      parseBlenderRegistry('    (Default)    REG_SZ    "C:\\B\\blender.exe"\n    Install_Dir    REG_SZ    C:\\Old Blender\n    Other    REG_SZ    x'),
      ['C:\\B\\blender.exe', 'C:\\Old Blender\\blender.exe'],
    );
  });

  test('Blender gets the script, then the request after --', () => {
    assert.deepStrictEqual(
      listBlenderArguments('bridge.py', { work: 'W', glb: 'W/unit_skn.glb', sidecar: 'W/unit_skn.bigfs.json' }),
      ['--python', 'bridge.py', '--', '--work', 'W', '--glb', 'W/unit_skn.glb', '--sidecar', 'W/unit_skn.bigfs.json'],
    );
    assert.deepStrictEqual(
      listBlenderArguments('bridge.py', { work: 'W', glb: 'W/a.glb', sidecar: 'W/a.json', mod: 'MyMod.big', gamePath: 'art/w3d/un/a.w3d' }).slice(-4),
      ['--mod', 'MyMod.big', '--game-path', 'art/w3d/un/a.w3d'],
    );
  });

  test('a marker naming a path outside the export folder, or not JSON, is reported, never trusted', () => {
    assert.strictEqual(parseBlenderExport('{"sequence":1,"files":["..\\\\..\\\\evil.w3d"]}').error?.code, 'unreadable');
    assert.strictEqual(parseBlenderExport('{"sequence":1,"files":[".."]}').error?.code, 'unreadable');
    assert.strictEqual(parseBlenderExport('not json').error?.code, 'unreadable');
    assert.deepStrictEqual(parseBlenderExport('{"sequence":2,"files":["a.w3d","a.w3d"],"error":{"code":"import-failed","message":"m"}}'), {
      sequence: 2,
      files: ['a.w3d'],
      unchanged: new Map(),
      error: { code: 'import-failed', message: 'm' },
    });
    assert.strictEqual(parseBlenderExport('{"sequence":1,"files":[],"error":{"code":"addon-missing","message":"m"}}').error?.code, 'export-failed');
  });

  test('a marker names the animations its export left out with the export that last carried each, and a bad sequence is refused', () => {
    assert.deepStrictEqual(parseBlenderExport('{"sequence":3,"files":["a-3.glb"],"unchanged":{"IDLA":0,"WALK":2}}').unchanged, new Map([['IDLA', 0], ['WALK', 2]]));
    for (const unchanged of ['{"IDLA":-1}', '{"IDLA":1.5}', '{"IDLA":"2"}']) {
      assert.strictEqual(parseBlenderExport(`{"sequence":3,"files":["a-3.glb"],"unchanged":${unchanged}}`).error?.code, 'unreadable', unchanged);
    }
  });

  test('files written without the marker are left alone, and each marker is taken once and removed', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-blender-watch-'));
    const found: BlenderExport[] = [];
    const watch = watchBlenderExports(folder, async (each) => void found.push(each), 60_000);

    try {
      await writeFile(path.join(folder, 'unit_skn.w3d'), 'model');
      await watch.check();
      assert.strictEqual(found.length, 0);

      await writeFile(path.join(folder, 'done'), JSON.stringify({ sequence: 1, files: ['unit_skn.w3d'] }));
      await watch.check();
      await watch.check();
      assert.deepStrictEqual(found, [{ sequence: 1, files: ['unit_skn.w3d'], unchanged: new Map(), error: undefined }]);
      assert.deepStrictEqual(await readdir(folder), ['unit_skn.w3d']);

      await writeFile(path.join(folder, 'done'), JSON.stringify({ sequence: 2, files: ['unit_skn.w3d'] }));
      await watch.check();
      assert.deepStrictEqual(found.map((each) => each.sequence), [1, 2]);
    } finally {
      watch.dispose();
      await rm(folder, { recursive: true, force: true });
    }
  });

  test('a marker is taken as it lands, not at the next look of the timer', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-blender-watch-'));
    let resolveFound: (found: BlenderExport) => void = () => undefined;
    const found = new Promise<BlenderExport>((resolve) => (resolveFound = resolve));
    const watch = watchBlenderExports(folder, async (each) => resolveFound(each), 60_000);

    try {
      await writeFile(path.join(folder, 'done.tmp'), JSON.stringify({ sequence: 1, files: [] }));
      await rename(path.join(folder, 'done.tmp'), path.join(folder, 'done'));
      const taken = await Promise.race([found, new Promise<undefined>((resolve) => setTimeout(resolve, 5000))]);

      assert.strictEqual(taken?.sequence, 1);
    } finally {
      watch.dispose();
      await rm(folder, { recursive: true, force: true });
    }
  });

  test("the bridge exports with each object's modifiers applied, so a Mirror or Subdivision comes back", async () => {
    const script = await readFile(path.resolve(__dirname, '..', '..', '..', 'assets', 'modelBridge', 'bigfs_w3d', 'exchange.py'), 'utf8');

    assert.match(script, /'export_apply': True,/);
  });

  test('a model named to run a command through cmd /c gets work files of a safe name, and such a path is refused', () => {
    const stem = getWorkFileStem('a&ver&.w3d');
    const values = { glb: `C:\\Temp\\bigfs-model-x\\${stem}.glb`, folder: 'C:\\Temp\\bigfs-model-x', out: 'C:\\Temp\\bigfs-model-x\\out' };

    assert.strictEqual(stem, 'a_ver_');
    assert.strictEqual(getWorkFileStem('GUArcher_SKN.w3d'), 'guarcher_skn');
    assert.strictEqual(getWorkFileStem('..w3d'), '_');
    assert.strictEqual(findUnsafeValue('cmd /c echo "{glb}"', values, 'win32'), undefined);
    const hostile = { ...values, glb: 'C:\\Temp\\bigfs-model-x\\a&ver&.glb' };

    assert.deepStrictEqual(findUnsafeValue('cmd /c echo "{glb}"', hostile, 'win32'), { key: 'glb', value: hostile.glb });
    assert.deepStrictEqual(findUnsafeValue('C:\\Windows\\System32\\CMD.EXE /c "{glb}"', hostile, 'win32')?.key, 'glb');
    assert.strictEqual(findUnsafeValue('"C:\\Apps\\tool.exe" "{glb}"', hostile, 'win32'), undefined);
    assert.strictEqual(findUnsafeValue('cmd /c echo "{out}"', hostile, 'win32'), undefined);
    assert.strictEqual(findUnsafeValue('cmd /c echo "{glb}"', hostile, 'linux'), undefined);
  });

  test('a 3D program command line keeps quoted spaces and fills its placeholders', () => {
    assert.deepStrictEqual(
      splitCommandLine('"C:\Program Files\Maya\maya.exe" -file "{glb}" --out={out}  {folder}', { glb: 'W\m.glb', folder: 'W', out: 'W\out' }),
      ['C:\Program Files\Maya\maya.exe', '-file', 'W\m.glb', '--out=W\out', 'W'],
    );
    assert.deepStrictEqual(splitCommandLine('prog ""', { glb: 'g', folder: 'f', out: 'o' }), ['prog', '']);
  });

  test('a script on Windows is refused with how to start it through cmd /c', async function () {
    if (process.platform !== 'win32') {
      this.skip();
    }
    await assert.rejects(launchModelProgram('"C:/Tools/open.cmd" "{glb}"', { glb: 'm.glb', folder: os.tmpdir(), out: os.tmpdir() }), /start it as cmd \/c "C:\/Tools\/open\.cmd" "\{glb\}"/);
  });
});
