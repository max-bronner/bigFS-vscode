import * as assert from 'assert';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { decodeIniText, encodeWindows1252 } from '../../core/windows1252';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { MAX_TEXTURE_CLASSES, describeTextureBudgetRefusal } from '../../formats/map/mapTextureClasses';
import { decodeTga } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { buildGameTree } from '../../game/install/gameView';
import {
  TERRAIN_TEXTURE_SIDES,
  describeTerrainTextureFit,
  fitTerrainTexture,
  suggestTerrainTextureSide,
} from '../../game/terrain/fitTerrainTexture';
import {
  checkTerrainTypeName,
  describeImportRefusal,
  pairNormalMaps,
  planTerrainBlocks,
  readImportedTextures,
  suggestTerrainTypeName,
  writeTerrainBlock,
} from '../../game/terrain/terrainTypeImport';
import type { ImportedTerrainTexture } from '../../game/terrain/terrainTypeImport';
import { requireWithVscode } from './requireWithVscode';

const fill = (width: number, height: number, rgba: [number, number, number, number]): RgbaImage => {
  const pixels = new Uint8Array(width * height * 4);

  for (let at = 0; at < pixels.length; at += 4) {
    pixels.set(rgba, at);
  }
  return { width, height, pixels };
};

const gradient = (width: number, height: number): RgbaImage => {
  const pixels = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.set([x % 256, y % 256, 0, 255], (y * width + x) * 4);
    }
  }
  return { width, height, pixels };
};

const pixelAt = (image: RgbaImage, x: number, y: number) => [...image.pixels.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];

suite('Import textures: an image made a terrain texture', () => {
  test('the sides offered are whole tiles of 64 pixels from one tile to 1024, not only powers of two', () => {
    assert.strictEqual(TERRAIN_TEXTURE_SIDES.length, 16);
    assert.ok(TERRAIN_TEXTURE_SIDES.every((side, index) => side === (index + 1) * 64));
    assert.ok(TERRAIN_TEXTURE_SIDES.includes(384) && TERRAIN_TEXTURE_SIDES.includes(640));
  });

  test('the side suggested is the longer side in whole tiles: nearest when scaled, up when padded, within the limits', () => {
    assert.deepStrictEqual(
      [
        suggestTerrainTextureSide(300, 200, 'scale'),
        suggestTerrainTextureSide(300, 200, 'pad'),
        suggestTerrainTextureSide(10, 10, 'scale'),
        suggestTerrainTextureSide(4096, 4096, 'scale'),
        suggestTerrainTextureSide(256, 256, 'pad'),
      ],
      [320, 320, 64, 1024, 256],
    );
  });

  test('a side that is not whole tiles is refused', () => {
    assert.throws(() => fitTerrainTexture(fill(100, 100, [1, 2, 3, 255]), 100, 'scale'), /64 to 1024 pixels square/);
    assert.throws(() => fitTerrainTexture(fill(100, 100, [1, 2, 3, 255]), 2048, 'scale'), /64 to 1024 pixels square/);
  });

  test('the texture is opaque whatever alpha the image had, and the change is said', () => {
    const fitted = fitTerrainTexture(fill(64, 64, [10, 20, 30, 40]), 64, 'scale');
    const scaled = fitTerrainTexture(fill(100, 80, [10, 20, 30, 0]), 128, 'scale');
    const padded = fitTerrainTexture(fill(100, 80, [10, 20, 30, 0]), 128, 'pad');

    for (const image of [fitted, scaled, padded]) {
      assert.deepStrictEqual(pixelAt(image, 5, 7), [10, 20, 30, 255]);
    }
    assert.ok(describeTerrainTextureFit({ width: 64, height: 64, usesAlpha: true }, 64, 'scale').some((note) => /alpha is dropped/.test(note)));
    assert.deepStrictEqual(describeTerrainTextureFit({ width: 64, height: 64, usesAlpha: false }, 64, 'scale'), []);
  });

  test('scaling down averages the pixels each new one covers, so fine detail does not alias', () => {
    const stripes = fill(256, 256, [0, 0, 0, 255]);

    for (let y = 0; y < 256; y++) {
      for (let x = 3; x < 256; x += 4) {
        stripes.pixels.set([255, 255, 255, 255], (y * 256 + x) * 4);
      }
    }

    const fitted = fitTerrainTexture(stripes, 64, 'scale');

    assert.deepStrictEqual([fitted.width, fitted.height], [64, 64]);
    assert.ok([0, 1000, 4095].every((pixel) => Math.abs(fitted.pixels[pixel * 4] - 64) <= 1));
  });

  test('scaling a non-square image stretches it into the square and says so', () => {
    const fitted = fitTerrainTexture(gradient(256, 64), 128, 'scale');
    const notes = describeTerrainTextureFit({ width: 256, height: 64, usesAlpha: false }, 128, 'scale');

    assert.deepStrictEqual([fitted.width, fitted.height], [128, 128]);
    assert.ok(pixelAt(fitted, 0, 0)[0] < 2 && pixelAt(fitted, 127, 0)[0] > 250);
    assert.ok(notes.some((note) => /Stretched from 256×64/.test(note)));
    assert.ok(notes.some((note) => /Enlarged from 256×64/.test(note)) === false);
  });

  test('padding keeps the pixels one to one: a smaller image repeats, a larger one gives its middle', () => {
    const small = fitTerrainTexture(gradient(100, 90), 128, 'pad');
    const large = fitTerrainTexture(gradient(200, 200), 128, 'pad');

    assert.deepStrictEqual([pixelAt(small, 0, 0), pixelAt(small, 100, 90), pixelAt(small, 105, 3)], [[0, 0, 0, 255], [0, 0, 0, 255], [5, 3, 0, 255]]);
    assert.deepStrictEqual(pixelAt(large, 0, 0), [36, 36, 0, 255]);
    assert.deepStrictEqual(
      describeTerrainTextureFit({ width: 200, height: 90, usesAlpha: false }, 128, 'pad'),
      ['Cut from 200×90 to its middle 128×128', 'Filled out to 128×128 by repeating the image, which shows a seam'],
    );
  });
});

suite('Import textures: names, normal maps, blocks and the budget', () => {
  test('a _nrm image is the normal map of the image of its stem, matched without casing; one without its texture is set aside', () => {
    const { pairs, unpaired } = pairNormalMaps([
      { name: 'Grass01.png' },
      { name: 'grass01_NRM.tga' },
      { name: 'Rock.jpg' },
      { name: 'Mud_nrm.png' },
    ]);

    assert.deepStrictEqual(
      pairs.map((pair) => [pair.texture.name, pair.normal?.name]),
      [
        ['Grass01.png', 'grass01_NRM.tga'],
        ['Rock.jpg', undefined],
      ],
    );
    assert.deepStrictEqual(unpaired, [{ name: 'Mud_nrm.png' }]);
  });

  test('a name is one word, unique against terrain.ini, the textures and the rest of the import', () => {
    const taken = new Set(['grassa']);
    const isTaken = (name: string) => taken.has(name.toLowerCase());

    assert.deepStrictEqual(
      [
        suggestTerrainTypeName('my grass (1).png', isTaken),
        suggestTerrainTypeName('GrassA.png', isTaken),
        checkTerrainTypeName('My Grass', isTaken),
        checkTerrainTypeName('grassA', isTaken),
        checkTerrainTypeName('Mud', isTaken, ['MUD']),
        checkTerrainTypeName('Mud', isTaken, ['Rock']),
      ],
      [
        'my_grass_1',
        'GrassA_2',
        'One word: letters, digits and _',
        'A terrain type or texture named grassA exists already',
        'Another texture of this import has the name Mud',
        undefined,
      ],
    );
  });

  test('a block names its texture under its own name and a Class as shipped types write it', () => {
    assert.deepStrictEqual(writeTerrainBlock('MyGrass', 'Grass'), [
      'Terrain MyGrass',
      '  Texture = MyGrass.tga',
      '  Class = Type Grass NEXT Region Misc_Grassland',
      'End',
    ]);
  });

  test('the blocks go after the mod file\'s last line, or after the whole game file a new one starts as', () => {
    const blocks = [writeTerrainBlock('A', 'Misc'), writeTerrainBlock('B', 'Rock')];
    const created = planTerrainBlocks({ kind: 'create', uri: 'file:/mod/data/ini/terrain.ini', lines: ['Terrain Old', '  Texture = Old.tga', 'End', ''], holdsDefinition: false }, blocks);
    const appended = planTerrainBlocks({ kind: 'append', uri: 'file:/mod/data/ini/terrain.ini', version: 3, lines: ['Terrain Mine', 'End'] }, blocks);

    assert.deepStrictEqual(created, {
      kind: 'create',
      uri: 'file:/mod/data/ini/terrain.ini',
      lines: ['Terrain Old', '  Texture = Old.tga', 'End', '', ...blocks[0], '', ...blocks[1]],
    });
    assert.deepStrictEqual(appended, {
      kind: 'edit',
      uri: 'file:/mod/data/ini/terrain.ini',
      version: 3,
      edit: { line: 1, remove: 1, insert: ['End', '', ...blocks[0], '', ...blocks[1]] },
    });
  });

  test('an import past the tile budget or the class limit is refused with the message Add texture gives', () => {
    const classes: MapTextureClass[] = [{ firstTile: 0, tileCount: 3000, width: 0, name: 'Big' }];
    const many: MapTextureClass[] = Array.from({ length: 198 }, (_, index) => ({ firstTile: index, tileCount: 1, width: 1, name: `T${index}` }));

    assert.deepStrictEqual(
      [describeImportRefusal(classes, [4, 4]), describeImportRefusal(classes, [4, 4, 4, 4, 4, 4]), describeImportRefusal(many, [1, 1])],
      [undefined, 'This texture needs 16 tiles: 3,080 of 3,095 are used', 'This map holds 199 texture classes, the most the game takes is 199'],
    );
  });

  test('textures a page sends are read as untrusted: a side that is not whole tiles, a short image or a repeated name is refused', () => {
    const image = fill(64, 64, [1, 2, 3, 255]);

    assert.strictEqual((readImportedTextures([{ name: 'A', classType: 'Grass', image }]) as ImportedTerrainTexture[]).length, 1);
    assert.deepStrictEqual(
      [
        readImportedTextures([{ name: 'A', classType: 'Grass', image: fill(100, 100, [0, 0, 0, 255]) }]),
        readImportedTextures([{ name: 'A', classType: 'Grass', image: { width: 64, height: 64, pixels: new Uint8Array(10) } }]),
        readImportedTextures([{ name: 'A', classType: 'Grass', image, normal: fill(128, 128, [0, 0, 0, 255]) }]),
        readImportedTextures([{ name: 'A', classType: 'Lava', image }]),
        readImportedTextures([
          { name: 'A', classType: 'Grass', image },
          { name: 'a', classType: 'Grass', image },
        ]),
        readImportedTextures([]),
      ],
      [
        'A did not arrive as a terrain texture',
        'A did not arrive as a terrain texture',
        'A did not arrive as a terrain texture',
        'A did not arrive as a terrain texture',
        'Another texture of this import has the name a',
        'An import brings in 1 to 32 textures',
      ],
    );
  });
});

class FakeUri {
  private constructor(
    readonly scheme: string,
    readonly path: string,
  ) {}

  get fsPath() {
    return this.path;
  }

  static file(fsPath: string) {
    return new FakeUri('file', fsPath.replace(/\\/g, '/'));
  }

  static from({ scheme, path: at }: { scheme: string; path: string }) {
    return new FakeUri(scheme, at);
  }

  static parse(value: string) {
    const [, scheme, at] = /^([a-z]+):(.*)$/.exec(value)!;

    return new FakeUri(scheme, at);
  }

  static joinPath(base: FakeUri, ...parts: string[]) {
    return new FakeUri(base.scheme, [base.path, ...parts].join('/'));
  }

  toString() {
    return `${this.scheme}:${this.path}`;
  }
}

const readable = new Map<string, Uint8Array>();
const created = new Map<string, string>();
const said: string[] = [];

const vscodeStub = {
  Uri: FakeUri,
  FileType: { File: 1, Directory: 2 },
  WorkspaceEdit: class {
    files: [FakeUri, Uint8Array][] = [];

    createFile(uri: FakeUri, options: { contents: Uint8Array }) {
      this.files.push([uri, options.contents]);
    }
  },
  window: {
    showWarningMessage: async () => undefined,
    showErrorMessage: async (message: string) => void said.push(`error: ${message}`),
    showInformationMessage: async (message: string) => void said.push(`info: ${message}`),
  },
  workspace: {
    textDocuments: [],
    workspaceFolders: [],
    asRelativePath: (uri: FakeUri) => uri.path,
    fs: {
      readFile: async (uri: FakeUri) => {
        const bytes = readable.get(uri.toString());

        if (!bytes) {
          throw new Error(`${uri.toString()} is not there`);
        }
        return bytes;
      },
      stat: async () => Promise.reject(new Error('not there')),
    },
    applyEdit: async (edit: { files: [FakeUri, Uint8Array][] }) => {
      edit.files.forEach(([uri, contents]) => created.set(uri.toString(), decodeIniText(contents)));
      return true;
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { writeTerrainTypes, saveNewTerrainTexture } = requireWithVscode(vscodeStub, () => ({
  ...(require('../../features/map/importTerrainTextures') as typeof import('../../features/map/importTerrainTextures')),
  ...(require('../../features/map/newTerrainTexture') as typeof import('../../features/map/newTerrainTexture')),
}));
/* eslint-enable @typescript-eslint/no-require-imports */

const GAME_TERRAIN = ['; the game\'s terrain types', 'Terrain GrassA', '  Texture = TGrass01.tga', '  Class = Type Grass NEXT Region The_Shire', 'End'];

const createImport = (modFolder: string, isFolderLoaded: boolean) => {
  const game = { id: 'rotwk', label: 'ROTWK', kind: 'rotwk', base: true, external: true, baseUri: FakeUri.file('/games/rotwk') };
  const mod = { id: 'mymod', label: 'MyMod', kind: 'mod', base: false, external: false, baseUri: FakeUri.file(modFolder) };
  const iniArchive = { archivePath: '/games/rotwk/ini.big', sourceId: 'rotwk', pathInSource: 'ini.big', rootPath: '/rotwk/ini.big' };
  const iniPath = isFolderLoaded ? 'data/ini/terrain/terrain.ini' : 'data/ini/terrain.ini';
  const legend = isFolderLoaded
    ? 'LoadSubsystem TheTerrainTypes\r\n  InitPath = Data\\INI\\Terrain\r\nEnd\r\n'
    : 'LoadSubsystem TheTerrainTypes\r\n  InitFile = Data\\INI\\Default\\Terrain.ini\r\n  InitFile = Data\\INI\\Terrain.ini\r\nEnd\r\n';
  const entry = (entryPath: string) => ({ entryPath, origin: 'ini.big', ref: { kind: 'entry', node: { archive: { ...iniArchive, root: undefined }, entryPath } } });
  const gameIniUri = FakeUri.from({ scheme: 'bigfs', path: `/rotwk/ini.big/${iniPath}` });

  readable.clear();
  created.clear();
  said.length = 0;
  readable.set(gameIniUri.toString(), encodeWindows1252(GAME_TERRAIN.join('\r\n') + '\r\n'));
  readable.set('bigfs:/rotwk/ini.big/data/ini/default/subsystemlegend.ini', encodeWindows1252(legend));

  const isInIniArchive = (uri: FakeUri) => uri.scheme === 'bigfs' && uri.path.startsWith('/rotwk/ini.big/');
  const archives = {
    getSources: () => [mod, game],
    getArchivesOf: () => [],
    getArchiveByPath: () => undefined,
    isReadOnlyUri: (uri: FakeUri) => isInIniArchive(uri),
    resolveUri: (uri: FakeUri) => (isInIniArchive(uri) ? { archive: iniArchive, entryPath: uri.path.slice('/rotwk/ini.big/'.length) } : undefined),
    loadOrder: {
      findSource: (uri: FakeUri) => (uri.path.startsWith(modFolder) ? mod : game),
      getStack: () => [mod, game],
      describeOrigin: () => 'ROTWK › ini.big',
    },
  };
  const gameView = {
    getRoot: async () => buildGameTree([entry(iniPath), entry('data/ini/default/subsystemlegend.ini'), { ...entry('art/terrain/tgrass01.tga'), origin: 'terrain.big' }]),
    invalidate: () => undefined,
  };
  const index = {
    whenReady: async () => undefined,
    getNames: () => ['GrassA'],
    findDefinitions: (_namespace: string, name: string) => (name.toLowerCase() === 'grassa' ? [{ uri: gameIniUri, line: 1 }] : []),
    readFile: async () => undefined,
  };
  const targets = { get: () => undefined, set: async () => undefined, clear: async () => undefined, noteCreated: () => undefined, takeCreated: () => undefined };

  return { archives, gameView, index, targets } as never;
};

suite('Import textures: what is written into the mod', () => {
  let modFolder: string;

  setup(() => {
    modFolder = mkdtempSync(path.join(os.tmpdir(), 'bigfs-terrain-import-')).replace(/\\/g, '/');
  });
  teardown(() => rmSync(modFolder, { recursive: true, force: true }));

  const textures: ImportedTerrainTexture[] = [
    { name: 'MyGrass', classType: 'Grass', image: fill(128, 128, [40, 120, 30, 255]), normal: fill(128, 128, [128, 128, 250, 255]) },
    { name: 'MyRock', classType: 'Rock', image: fill(64, 64, [90, 90, 90, 255]) },
  ];
  const map = () => FakeUri.file(`${modFolder}/maps/test/test.map`);

  test('terrain.ini loaded by name: the mod gets the whole winning file with the new blocks after it, and each texture as a 24-bit TGA', async () => {
    const written = await writeTerrainTypes(createImport(modFolder, false), map() as never, textures, { kind: 'folder', fsPath: modFolder });

    assert.deepStrictEqual(written, {
      kind: 'written',
      textures: [FakeUri.file(`${modFolder}/art/terrain/MyGrass.tga`), FakeUri.file(`${modFolder}/art/terrain/MyRock.tga`)],
      label: 'MyMod',
      iniPath: 'data/ini/terrain.ini',
      isIniUnsaved: false,
    });
    assert.deepStrictEqual([...created.keys()], [`file:${modFolder}/data/ini/terrain.ini`]);
    assert.deepStrictEqual(created.get(`file:${modFolder}/data/ini/terrain.ini`)!.split('\r\n'), [
      ...GAME_TERRAIN,
      '',
      ...writeTerrainBlock('MyGrass', 'Grass'),
      '',
      ...writeTerrainBlock('MyRock', 'Rock'),
      '',
    ]);

    const texture = decodeTga(readFileSync(`${modFolder}/art/terrain/MyGrass.tga`));

    assert.deepStrictEqual([texture.levels[0].width, texture.format, pixelAt(texture.levels[0], 3, 3)], [128, 'TGA 24-bit', [40, 120, 30, 255]]);
    assert.ok(existsSync(`${modFolder}/art/terrain/MyGrass_nrm.tga`));
    assert.ok(existsSync(`${modFolder}/art/terrain/MyRock.tga`) && !existsSync(`${modFolder}/art/terrain/MyRock_nrm.tga`));
  });

  test('terrain.ini in a folder the game reads in full: a file of its own beside the original, holding the new blocks alone', async () => {
    const written = await writeTerrainTypes(createImport(modFolder, true), map() as never, textures.slice(1), { kind: 'folder', fsPath: modFolder });

    assert.deepStrictEqual(written, {
      kind: 'written',
      textures: [FakeUri.file(`${modFolder}/art/terrain/MyRock.tga`)],
      label: 'MyMod',
      iniPath: 'data/ini/terrain/MyRock.ini',
      isIniUnsaved: false,
    });
    assert.deepStrictEqual(created.get(`file:${modFolder}/data/ini/terrain/MyRock.ini`)!.split('\r\n'), [...writeTerrainBlock('MyRock', 'Rock'), '']);
  });

  test('a name terrain.ini or art\\terrain holds already is refused before anything is written', async () => {
    const services = createImport(modFolder, false);
    const byType = await writeTerrainTypes(services, map() as never, [{ ...textures[1], name: 'grassa' }], { kind: 'folder', fsPath: modFolder });
    const byTexture = await writeTerrainTypes(services, map() as never, [{ ...textures[1], name: 'TGrass01' }], { kind: 'folder', fsPath: modFolder });

    assert.deepStrictEqual(
      [byType, byTexture],
      [
        { kind: 'refused', reason: 'grassa already exists in terrain.ini' },
        { kind: 'refused', reason: 'TGrass01 already exists in art/terrain/' },
      ],
    );
    assert.deepStrictEqual([created.size, existsSync(`${modFolder}/art`)], [0, false]);
  });
});

suite('New terrain texture: the first save goes through the import', () => {
  let modFolder: string;
  let draftFolder: string;

  setup(() => {
    modFolder = mkdtempSync(path.join(os.tmpdir(), 'bigfs-terrain-new-')).replace(/\\/g, '/');
    draftFolder = mkdtempSync(path.join(os.tmpdir(), 'bigfs-terrain-draft-'));
  });
  teardown(() => {
    rmSync(modFolder, { recursive: true, force: true });
    rmSync(draftFolder, { recursive: true, force: true });
  });

  const createHost = (classes: MapTextureClass[]) => {
    const applied: unknown[] = [];
    const added: string[][] = [];
    const host = {
      services: createImport(modFolder, false),
      files: { readTerrainBlock: async () => undefined, findUri: async () => undefined },
      getMap: () => ({
        near: FakeUri.file(`${modFolder}/maps/test/test.map`),
        classes,
        tryEdit: () => undefined,
        applyEdit: (edit: unknown) => void applied.push(edit),
      }),
      onAdded: (result: { names: string[] }) => void added.push(result.names),
    };

    return { host: host as never, applied, added };
  };

  test('the draft becomes a TGA under art/terrain and a Terrain block in the mod, its class added to the map; the editor moves onto the TGA', async () => {
    const { host, applied, added } = createHost([{ firstTile: 0, tileCount: 4, width: 2, name: 'GrassA' }]);
    const saved = await saveNewTerrainTexture(host, { name: 'MyMeadow', classType: 'Grass', draftFolder }, fill(100, 100, [10, 200, 30, 128]), { kind: 'folder', fsPath: modFolder });

    assert.deepStrictEqual(saved, FakeUri.file(`${modFolder}/art/terrain/MyMeadow.tga`));
    assert.deepStrictEqual(created.get(`file:${modFolder}/data/ini/terrain.ini`)!.split('\r\n').slice(GAME_TERRAIN.length + 1, -1), writeTerrainBlock('MyMeadow', 'Grass'));

    const texture = decodeTga(readFileSync(`${modFolder}/art/terrain/MyMeadow.tga`)).levels[0];

    assert.deepStrictEqual([texture.width, texture.height, pixelAt(texture, 5, 5)], [128, 128, [10, 200, 30, 255]]);
    assert.deepStrictEqual(applied, [
      { kind: 'batch', label: 'Import texture MyMeadow', edits: [{ kind: 'textureClassAdd', name: 'MyMeadow', width: 2 }] },
    ]);
    assert.deepStrictEqual(added, [['MyMeadow']]);
    assert.ok(said.some((message) => message.startsWith('info: Imported MyMeadow into MyMod')), said.join('; '));
    assert.ok(!existsSync(draftFolder), 'the draft is gone once saved');
  });

  test('a map past its classes is refused before anything is written, and the draft stays', async () => {
    const full = Array.from({ length: MAX_TEXTURE_CLASSES }, (_, at): MapTextureClass => ({ firstTile: at, tileCount: 1, width: 1, name: `Type${at}` }));
    const { host, applied, added } = createHost(full);
    const saved = await saveNewTerrainTexture(host, { name: 'MyMeadow', classType: 'Grass', draftFolder }, fill(64, 64, [1, 2, 3, 255]), { kind: 'folder', fsPath: modFolder });

    assert.deepStrictEqual([saved, applied, added, created.size, existsSync(`${modFolder}/art`)], [undefined, [], [], 0, false]);
    assert.deepStrictEqual(said, [`error: MyMeadow was not made a terrain type: ${describeTextureBudgetRefusal(full.length, full.length, 2)}`]);
    assert.ok(existsSync(draftFolder));
  });

  test('a name terrain.ini holds already is refused, and so is a map that was closed', async () => {
    const { host, applied } = createHost([]);
    const taken = await saveNewTerrainTexture(host, { name: 'GrassA', classType: 'Grass', draftFolder }, fill(64, 64, [1, 2, 3, 255]), { kind: 'folder', fsPath: modFolder });
    const closed = await saveNewTerrainTexture(
      { ...(host as object), getMap: () => 'its map was closed' } as never,
      { name: 'MyMeadow', classType: 'Grass', draftFolder },
      fill(64, 64, [1, 2, 3, 255]),
      { kind: 'folder', fsPath: modFolder },
    );

    assert.deepStrictEqual([taken, closed, applied, created.size], [undefined, undefined, [], 0]);
    assert.deepStrictEqual(said, ['error: GrassA was not made a terrain type: GrassA already exists in terrain.ini', 'error: MyMeadow was not made a terrain type: its map was closed']);
  });
});
