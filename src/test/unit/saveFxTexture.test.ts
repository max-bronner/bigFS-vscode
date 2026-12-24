import * as assert from 'assert';
import { decodeDds } from '../../formats/texture/textureTools';
import { buildGameTree } from '../../game/install/gameView';
import { renderFxTexture } from '../../game/fxTextures/renderFxTexture';
import type * as ParticleTexturesModule from '../../services/fx/particleTextures';
import type * as SaveModule from '../../services/fx/saveFxTexture';
import type { WriteTarget, WriteTargetStore } from '../../services/archives/writeTargets';
import { requireWithVscode } from './requireWithVscode';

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

  static from({ scheme, path }: { scheme: string; path: string }) {
    return new FakeUri(scheme, path);
  }

  static joinPath(base: FakeUri, ...parts: string[]) {
    return new FakeUri(base.scheme, [base.path, ...parts].join('/'));
  }

  toString() {
    return `${this.scheme}:${this.path}`;
  }
}

const disk = new Map<string, Uint8Array>();
const warnings: string[] = [];
let warningAnswer: string | undefined;

const vscodeStub = {
  Uri: FakeUri,
  FileType: { File: 1, Directory: 2 },
  EventEmitter: class {
    event = () => ({ dispose: () => undefined });
    fire() {}
    dispose() {}
  },
  Disposable: class {
    dispose() {}
  },
  window: {
    showWarningMessage: async (message: string) => {
      warnings.push(message);
      return warningAnswer;
    },
    showErrorMessage: async () => undefined,
  },
  workspace: {
    fs: {
      stat: async (uri: FakeUri) => {
        if (!disk.has(uri.toString())) {
          throw new Error('not found');
        }
        return { type: 1 };
      },
      writeFile: async (uri: FakeUri, content: Uint8Array) => {
        disk.set(uri.toString(), content);
      },
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { saveFxTexture } = requireWithVscode(vscodeStub, () => require('../../services/fx/saveFxTexture') as typeof SaveModule);
const { listParticleTextures, findParticleTexture } = requireWithVscode(vscodeStub, () => require('../../services/fx/particleTextures') as typeof ParticleTexturesModule);
/* eslint-enable @typescript-eslint/no-require-imports */

const MOD: WriteTarget = { kind: 'folder', fsPath: '/mod', label: 'MyMod', source: { id: 'mod', baseUri: FakeUri.file('/mod') } } as unknown as WriteTarget;

const store: WriteTargetStore = {
  get: () => undefined,
  set: async () => undefined,
  clear: async () => undefined,
  noteCreated: () => undefined,
  takeCreated: () => undefined,
};

const createServices = (readOnly = false) => {
  const written: { uri: string; content: Uint8Array }[] = [];
  let invalidated = 0;
  const services = {
    archives: {
      isReadOnlyUri: () => readOnly,
      writeFiles: async (files: readonly { uri: FakeUri; content: Uint8Array }[]) => {
        written.push(...files.map(({ uri, content }) => ({ uri: uri.toString(), content })));
      },
    },
    gameView: {
      getRoot: async () => buildGameTree([]),
      invalidate: () => {
        invalidated += 1;
      },
    },
    store,
    askTarget: async () => MOD,
  } as unknown as SaveModule.FxTextureSaveServices;

  return { services, written, getInvalidated: () => invalidated };
};

const FROM = FakeUri.file('/mod/data/ini/fxparticlesystem.ini') as never;

suite('Saving FX textures', () => {
  setup(() => {
    disk.clear();
    warnings.length = 0;
    warningAnswer = undefined;
  });

  test('an additive texture is written as DXT1 with mips below its first two letters, the INI naming the .tga (key test)', async () => {
    const { services, getInvalidated } = createServices();
    const settings = { size: 64, shape: { kind: 'glow', core: 0.2, falloff: 2 }, alpha: 'brightness' } as const;
    const image = renderFxTexture(settings);
    const outcome = await saveFxTexture(services, FROM, { stem: 'ExGlow01', settings, isAdditive: true });

    assert.ok('iniName' in outcome, outcome.message);
    assert.deepStrictEqual([outcome.iniName, outcome.gamePath], ['exglow01.tga', 'art/compiledtextures/ex/exglow01.dds']);

    const bytes = disk.get('file:/mod/art/compiledtextures/ex/exglow01.dds');

    assert.ok(bytes, [...disk.keys()].join());

    const decoded = decodeDds(Buffer.from(bytes));

    assert.strictEqual(decoded.format, 'DXT1');
    assert.strictEqual(decoded.levels.length, 7);
    assert.deepStrictEqual([decoded.levels[0].width, decoded.levels[0].height], [64, 64]);

    const dim = image.pixels.findIndex((value, at) => at % 4 === 3 && value > 16 && value < 100) - 3;

    assert.ok(dim >= 0 && decoded.levels[0].pixels[dim] > 0, 'a dim pixel stays lit');
    assert.ok(decoded.levels[0].pixels.every((value, at) => at % 4 !== 3 || value === 255), 'opaque');
    assert.strictEqual(getInvalidated(), 1, 'the game view learns of the loose file');
  });

  test('an alpha texture is DXT5, keeping its alpha, and goes into an archive target through the archive', async () => {
    const { services, written } = createServices();
    const archiveTarget = { ...MOD, kind: 'archive', archive: { root: { entryPath: '', archive: { rootPath: '/mymod.big' } }, archivePath: '/mymod.big' } } as unknown as WriteTarget;
    const settings = { size: 32, shape: { kind: 'ring', radius: 0.5, width: 0.3, softness: 0.5 }, alpha: 'separate', colour: [200, 200, 200] };
    const outcome = await saveFxTexture({ ...services, askTarget: async () => archiveTarget }, FROM, { stem: 'mysmoke', settings, isAdditive: false });

    assert.ok('iniName' in outcome, outcome.message);
    assert.strictEqual(written.length, 1);
    assert.match(written[0].uri, /\/art\/compiledtextures\/my\/mysmoke\.dds$/);

    const decoded = decodeDds(Buffer.from(written[0].content));

    assert.strictEqual(decoded.format, 'DXT5');
    assert.ok(decoded.hasAlpha);
    assert.strictEqual(decoded.levels[0].pixels[3], 0, 'the corner is clear');
  });

  test('a read-only place, a bad name, bad settings or a refused replace writes nothing', async () => {
    const settings = { size: 16, shape: { kind: 'glow', core: 0, falloff: 1 }, alpha: 'brightness' };

    assert.match((await saveFxTexture(createServices(true).services, FROM, { stem: 'exglow01', settings, isAdditive: true })).message, /read-only/);
    assert.match((await saveFxTexture(createServices().services, FROM, { stem: '../x', settings, isAdditive: true })).message, /letters, digits or underscores/);
    assert.match((await saveFxTexture(createServices().services, FROM, { stem: 'exglow01', settings: { ...settings, size: 'big' }, isAdditive: true })).message, /wrong type/);
    assert.strictEqual(disk.size, 0);

    disk.set('file:/mod/art/compiledtextures/ex/exglow01.dds', Uint8Array.from([1]));

    const refused = await saveFxTexture(createServices().services, FROM, { stem: 'exglow01', settings, isAdditive: true });

    assert.ok(!('iniName' in refused));
    assert.strictEqual(warnings.length, 1);
    assert.deepStrictEqual([...disk.get('file:/mod/art/compiledtextures/ex/exglow01.dds')!], [1]);
  });
});

suite('Particle textures of a load order', () => {
  const entry = (entryPath: string) => ({ entryPath, origin: 'test', ref: { kind: 'loose' as const, uri: FakeUri.file(`/game/${entryPath}`) as never } });
  const root = buildGameTree(
    ['art/compiledtextures/ex/exsmoke.dds', 'art/compiledtextures/ex/exfire.tga', 'art/compiledtextures/ex/exused.dds', 'art/compiledtextures/ab/abc.dds', 'art/textures/exelsewhere.dds', 'art/textures/apt_glow.dds'].map(entry),
  );
  const files: Record<string, string[]> = {
    'file:/game/particles.ini': [
      'FXParticleSystem UsesFire',
      '  System',
      '    ParticleName = EXUsed.tga',
      '  End',
      'End',
      'ParticleSystem UsesFire',
      '  ParticleName = exsmoke.tga',
      'End',
      'ParticleSystem Rock',
      '  Type = DRAWABLE',
      '  ParticleName = exused',
      'End',
      'ParticleSystem Missing',
      '  ParticleName = exmissing.tga',
      'End',
    ],
  };
  const definitions: Record<string, Record<string, { line: number; endLine: number }>> = {
    FXParticleSystem: { UsesFire: { line: 0, endLine: 4 } },
    ParticleSystem: { UsesFire: { line: 5, endLine: 7 }, Rock: { line: 8, endLine: 11 }, Missing: { line: 12, endLine: 14 } },
  };
  const uri = FakeUri.file('/game/particles.ini');
  const services = {
    index: {
      getNames: (namespace: string) => Object.keys(definitions[namespace] ?? {}),
      findDefinitions: (namespace: string, name: string) => {
        const place = definitions[namespace]?.[name];

        return place ? [{ uri, ...place }] : [];
      },
    },
    gameView: { getRoot: async () => root },
    locator: { read: async (path: string) => (root && /exsmoke\.dds$/.test(path) ? Buffer.from([1, 2]) : undefined) },
    readLines: async (at: FakeUri) => files[at.toString()] ?? [],
  } as unknown as ParticleTexturesModule.ParticleTextureServices;

  test('the textures the systems name come first, the block form of a name counted once, models and missing names left out (key test)', async () => {
    const listed = await listParticleTextures(services);

    assert.deepStrictEqual(
      listed.map(({ stem, uses }) => [stem, uses]),
      [
        ['exused', 1],
        ['exsmoke', 0],
        ['exfire', 0],
        ['abc', 0],
        ['apt_glow', 0],
      ],
    );
  });

  test('a name finds its file below its first two letters, the .dds first', async () => {
    const found = await findParticleTexture(services, 'EXSmoke.tga', FROM);

    assert.ok('bytes' in found);
    assert.strictEqual(found.path, 'art/compiledtextures/ex/exsmoke.dds');
    assert.ok('missing' in (await findParticleTexture(services, 'exelsewhere.tga', FROM)));
  });
});
