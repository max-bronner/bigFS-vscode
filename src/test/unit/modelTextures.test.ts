import * as assert from 'assert';
import type { Uri } from 'vscode';
import { createToolRegistry } from '../../core/toolRegistry';
import { createTextureChangeFeed } from '../../features/preview/createTextureChangeFeed';
import type { LooseFileChange, TextureChangeSources } from '../../features/preview/createTextureChangeFeed';
import { createTextureReloads } from '../../features/preview/createTextureReloads';
import { findTextureSources, findTextureUri } from '../../features/preview/findTextureSources';
import type { TextureFileLookup } from '../../features/preview/findTextureSources';
import { runTextureAction } from '../../features/preview/runTextureAction';
import { encodeTga } from '../../formats/texture/textureEncode';
import { buildW3dScene } from '../../formats/w3d/w3dScene';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import { loadSceneTexture } from '../../formats/w3d/w3dSceneDraws';
import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';
import { createDecodeCache } from '../../node/decodeCache';
import { decodePng } from '../../node/png';
import { layOutTextureList } from '../../webview/preview/createTextureList';
import type { TextureListLine } from '../../webview/preview/createTextureList';
import type { TextureSource } from '../../webview/preview/protocol';
import { fxMaterials, fxText, textureTable, triangleMesh } from './textureModelFixtures';
import { concatBytes, encodeFloats } from './w3dSynth';

const tga = (red: number, green = 0, blue = 0) =>
  Buffer.from(encodeTga({ width: 1, height: 1, pixels: new Uint8Array([red, green, blue, 255]) }, true));

const buildYard = () =>
  concatBytes(
    triangleMesh(
      'WALL',
      fxMaterials('NormalMapped.fx', [1, 'DiffuseTexture', fxText('Brick.tga')], [1, 'NormalMap', fxText('Brick_NRM.tga')], [2, 'BumpScale', encodeFloats(1)]),
      true,
    ),
    triangleMesh('SHED', textureTable('BRICK.TGA'), false),
    triangleMesh('FENCE', textureTable('Wood.tga'), false),
  );

const getName = (path: string) => path.slice(path.lastIndexOf('/') + 1).toLowerCase();

const toUri = (path: string) => ({ path, toString: () => path }) as unknown as Uri;

const createLoadOrder = () => {
  const game = new Map<string, Uint8Array>();
  const mod = new Map<string, Uint8Array>();
  let winners = new Map<string, string>();
  const findPath = (fileName: string): string | undefined => {
    const name = getName(fileName);

    if (!winners.has(name)) {
      const path = mod.has(name) ? `/mod/art/textures/${name}` : game.has(name) ? `/game/textures.big/art/textures/${name}` : '';

      winners.set(name, path);
    }
    return winners.get(name) || undefined;
  };

  return {
    game,
    mod,
    dropGameView: () => {
      winners = new Map();
    },
    read: async (fileName: string): Promise<Uint8Array | undefined> => {
      const path = findPath(fileName);

      return path ? (path.startsWith('/mod/') ? mod : game).get(getName(path)) : undefined;
    },
    lookup: {
      findUri: async (fileName: string) => {
        const path = findPath(fileName);

        return path ? toUri(path) : undefined;
      },
      isGameFile: (uri: Uri) => uri.path.startsWith('/game/'),
      describe: (uri: Uri) => ({
        container: uri.path.startsWith('/game/') ? 'textures.big' : 'mod (loose)',
        detail: uri.path,
      }),
    } satisfies TextureFileLookup,
  };
};

const createSources = (onInvalidate: () => void) => {
  const listeners = { loose: [] as ((change: LooseFileChange) => void)[], archive: [] as ((change: { entries?: readonly string[] }) => void)[], scan: [] as (() => void)[] };
  const subscribe =
    <T>(list: T[]) =>
    (listener: T) => {
      list.push(listener);
      return { dispose: () => list.splice(list.indexOf(listener), 1) };
    };
  const sources: TextureChangeSources = {
    onDidChangeLooseFile: subscribe(listeners.loose) as TextureChangeSources['onDidChangeLooseFile'],
    onDidChangeArchive: subscribe(listeners.archive) as TextureChangeSources['onDidChangeArchive'],
    onDidChangeLoadOrder: subscribe(listeners.scan) as unknown as TextureChangeSources['onDidChangeLoadOrder'],
    invalidateGameView: onInvalidate,
  };

  return {
    sources,
    changeLooseFile: (path: string, isAddedOrRemoved = false) => listeners.loose.forEach((listener) => listener({ path, isAddedOrRemoved })),
    changeArchive: (entries?: readonly string[]) => listeners.archive.forEach((listener) => listener({ entries })),
    scan: () => listeners.scan.forEach((listener) => listener()),
  };
};

const DELAY = 5;
const settle = () => new Promise((resolve) => setTimeout(resolve, DELAY * 6));

const toText = (line: TextureListLine) =>
  line.kind === 'heading' ? `# ${line.text}` : `${line.texture.name} · ${line.detail} · ${line.where}${line.isMissing ? ' [missing]' : ''}`;

suite('Model textures', () => {
  const tools = createToolRegistry();

  test('a scene lists each texture once per role, with the meshes drawing it, and a missing one without an image', async () => {
    const files = new Map([['brick.tga', tga(200)], ['wood.tga', tga(90, 60, 30)]]);
    const scene = await buildW3dScene(buildYard(), async (name) => files.get(getName(name)), tools);

    assert.deepStrictEqual(
      scene.drawnTextures?.map(({ name, stem, role, meshes, passes, texture }) => ({ name, stem, role, meshes, passes, isFound: texture !== undefined })),
      [
        { name: 'Brick.tga', stem: 'brick', role: 'colour', meshes: ['WALL', 'SHED'], passes: [0], isFound: true },
        { name: 'Brick_NRM.tga', stem: 'brick_nrm', role: 'normalMap', meshes: ['WALL'], passes: [0], isFound: false },
        { name: 'Wood.tga', stem: 'wood', role: 'colour', meshes: ['FENCE'], passes: [0], isFound: true },
      ],
    );
    const brick = scene.drawnTextures![0];

    assert.deepStrictEqual([...scene.textures[brick.texture!].pixels], [200, 0, 0, 255]);
  });

  test('the Textures section groups by role and says where the load order finds each, a missing one as missing', async () => {
    const files = new Map([['brick.tga', tga(200)], ['wood.tga', tga(90, 60, 30)]]);
    const scene = await buildW3dScene(buildYard(), async (name) => files.get(getName(name)), tools);
    const order = createLoadOrder();

    order.game.set('brick.tga', tga(200));
    order.mod.set('wood.tga', tga(90, 60, 30));
    const sources = await findTextureSources(scene.drawnTextures!, order.lookup);

    assert.deepStrictEqual(
      sources.map(({ stem, origin }) => `${stem} ${origin}`),
      ['brick game', 'brick_nrm missing', 'wood mod'],
    );
    assert.deepStrictEqual(layOutTextureList(scene.drawnTextures!, new Map(sources.map((source) => [source.stem, source]))).map(toText), [
      '# Colour textures (2)',
      'Brick.tga · WALL, SHED · game · textures.big',
      'Wood.tga · FENCE · mod · mod (loose)',
      '# Normal maps (1)',
      'Brick_NRM.tga · WALL · missing [missing]',
    ]);
    assert.deepStrictEqual(layOutTextureList(scene.drawnTextures!, new Map()).map(toText)[1], 'Brick.tga · WALL, SHED · ');
  });

  test('a texture is read from its DDS before its TGA, as the game looks', async () => {
    const order = createLoadOrder();

    order.game.set('brick.tga', tga(1));
    order.game.set('brick.dds', tga(2));
    const [source] = await findTextureSources([{ stem: 'brick', name: 'Brick.tga' }], order.lookup);

    assert.strictEqual(source.location?.detail, '/game/textures.big/art/textures/brick.dds');
  });

  test('changes to texture files reach the listeners once a burst ends, by stem, or as any for a change that names nothing', async () => {
    const told: (string[] | undefined)[] = [];
    let invalidated = 0;
    const events = createSources(() => invalidated++);
    const feed = createTextureChangeFeed(events.sources, DELAY);

    feed.watch((stems) => told.push(stems && [...stems].sort()));
    events.changeLooseFile('/mod/art/textures/Brick.tga');
    events.changeLooseFile('/mod/art/textures/brick.tga');
    events.changeLooseFile('/mod/data/ini/object.ini');
    events.changeArchive(['art/textures/Wood.dds', 'data/ini/weapon.ini']);
    await settle();
    assert.deepStrictEqual(told, [['brick', 'wood']]);
    assert.strictEqual(invalidated, 0, 'a file changed in place wins nothing new');

    events.changeArchive(undefined);
    await settle();
    events.scan();
    await settle();
    events.changeArchive(['art/textures']);
    await settle();
    assert.deepStrictEqual(told.slice(1), [undefined, undefined, undefined]);
    feed.dispose();
  });

  test('a texture changed outside and a new copy that wins reach the open model as a reload of that stem only', async () => {
    const order = createLoadOrder();
    const cache = createDecodeCache(tools, decodePng);
    const sentImages: [string, number[]][] = [];
    const sentSources: TextureSource[][] = [];
    let rebuilt = 0;

    order.game.set('brick.tga', tga(200));
    order.game.set('wood.tga', tga(90, 60, 30));
    const scene = await buildW3dScene(buildYard(), order.read, cache.tools);
    const reloads = createTextureReloads({
      readTexture: (name) => loadSceneTexture(name, order.read, cache.tools),
      findSources: (textures) => findTextureSources(textures, order.lookup),
      getDigest: (image: SceneTexture) => cache.getDigest(image),
      sendImage: async (stem, image) => {
        sentImages.push([stem, [...image.pixels]]);
      },
      sendSources: async (sources) => {
        sentSources.push(sources);
      },
      rebuildModel: () => rebuilt++,
    });
    const events = createSources(order.dropGameView);
    const feed = createTextureChangeFeed(events.sources, DELAY);

    feed.watch((stems) => void reloads.reloadChanged(stems));
    reloads.note(scene as ModelScene);
    await settle();
    sentSources.length = 0;

    order.game.set('brick.tga', tga(10, 200, 10));
    events.changeArchive(['art/textures/brick.tga']);
    await settle();
    assert.deepStrictEqual(sentImages, [['brick', [10, 200, 10, 255]]]);
    assert.deepStrictEqual(sentSources.flat().map((source) => source.stem), ['brick']);

    sentImages.length = 0;
    sentSources.length = 0;
    order.mod.set('wood.tga', tga(0, 0, 250));
    events.changeLooseFile('/mod/art/textures/Wood.tga', true);
    await settle();
    assert.deepStrictEqual(sentImages, [['wood', [0, 0, 250, 255]]]);
    assert.deepStrictEqual(sentSources.flat().map(({ stem, origin }) => `${stem} ${origin}`), ['wood mod']);

    sentImages.length = 0;
    events.scan();
    await settle();
    assert.deepStrictEqual(sentImages, []);

    order.mod.set('brick_nrm.tga', tga(128, 128, 255));
    events.changeLooseFile('/mod/art/textures/Brick_NRM.tga', true);
    await settle();
    assert.strictEqual(rebuilt, 1);
    assert.ok(reloads.draws('brick') && reloads.draws('brick_nrm') && !reloads.draws('stone'));
    feed.dispose();
  });

  test('Edit Texture… runs the picked action on the file the load order reads the texture from', async () => {
    const order = createLoadOrder();
    const model = toUri('/mod/art/w3d/yard.w3d');
    const run: string[] = [];
    const errors: string[] = [];
    const host = {
      findTextureUri: (name: string) => findTextureUri(name, order.lookup.findUri),
      executeCommand: async (command: string, ...args: unknown[]) => {
        run.push([command, ...args.map((arg) => (typeof arg === 'string' ? arg : (arg as Uri).path))].join(' '));
      },
      showError: (message: string) => errors.push(message),
    };

    order.game.set('brick.tga', tga(1));
    order.mod.set('brick.dds', tga(2));
    await runTextureAction('editImage', 'Brick.tga', model, host);
    await runTextureAction('normalMap', 'Brick.tga', model, host);
    await runTextureAction('upscale', 'Brick.tga', model, host);
    await runTextureAction('upscale', 'Stone.tga', model, host);
    await runTextureAction('normalMap', 'Stone_NRM.tga', model, host);

    assert.deepStrictEqual(run, [
      'bigfs.editImage /mod/art/textures/brick.dds',
      'bigfs.modelNormalMap /mod/art/w3d/yard.w3d /mod/art/textures/brick.dds',
      'bigfs.upscaleTextures /mod/art/textures/brick.dds',
      'bigfs.modelNormalMap /mod/art/w3d/yard.w3d Stone_NRM.tga',
    ]);
    assert.deepStrictEqual(errors, ['Stone.tga is not in any archive or folder']);
  });
});
