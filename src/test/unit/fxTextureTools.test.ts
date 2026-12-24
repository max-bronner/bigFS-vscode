import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { buildComposedEffect } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect, EffectFile, EffectLookup } from '../../game/fx/composedEffect';
import type { EffectAction } from '../../game/fx/composedEffectEdits';
import { planFxTextureSave } from '../../game/fxTextures/planFxTextureSave';
import type { ParticleTexture } from '../../game/fxTextures/rankParticleTextures';
import { readFxTextureSettings } from '../../game/fxTextures/readFxTextureSettings';
import { saveCreatedTexture } from '../../features/fxEditor/saveCreatedTexture';
import type { FxTextureSaveRequest } from '../../services/fx/saveFxTexture';
import { listTextureSections } from '../../webview/fxEditor/listTextureSections';
import { readFxEditorMessage } from '../../webview/fxEditor/protocol';
import type { SaveTextureMessage } from '../../webview/fxEditor/protocol';
import { createSaveTextureMessage, createTextureDraft } from '../../webview/fxEditor/textureDraft';
import { createSystemTextureState } from '../../webview/fxEditor/createSystemTextureState';
import type { ParticleDef } from '../../formats/particles/particleDef';
import type { CopyOutcome } from '../../services/definitions/copyDefinitionIntoMod';
import { loadSageIniSchema } from './loadSageIniSchema';

const texture = (stem: string, uses = 0): ParticleTexture => {
  const group = ['exs', 'exl', 'exc', 'exf', 'exe', 'exw'].find((prefix) => stem.startsWith(prefix));

  return { stem, path: `art/compiledtextures/${stem.slice(0, 2)}/${stem}.dds`, name: `${stem}.tga`, uses, ...(group && { group }) };
};

const LISTING = [texture('exfire01', 9), texture('exsmoke02', 3), texture('exsmoke01'), texture('exlglow'), texture('exfflame'), texture('exfcinder'), texture('exwsplash'), texture('exodd'), texture('cbdecal')];

suite('FX texture picker sections', () => {
  test('sections run in use, then the FX groups in order, other FX names and the rest', () => {
    assert.deepStrictEqual(
      listTextureSections(LISTING, '').map((section) => [section.id, section.textures.map((each) => each.stem)]),
      [
        ['used', ['exfire01', 'exsmoke02']],
        ['exs', ['exsmoke01']],
        ['exl', ['exlglow']],
        ['exf', ['exfflame', 'exfcinder']],
        ['exw', ['exwsplash']],
        ['ex', ['exodd']],
        ['other', ['cbdecal']],
      ],
    );
  });

  test('a search finds a name, or every texture of a group by its label; each word must match', () => {
    const find = (query: string) => listTextureSections(LISTING, query).flatMap((section) => section.textures.map((each) => each.stem));

    assert.deepStrictEqual(find('fire'), ['exfire01', 'exfflame', 'exfcinder']);
    assert.deepStrictEqual(find('SMOKE'), ['exsmoke02', 'exsmoke01']);
    assert.deepStrictEqual(find('fire cinder'), ['exfcinder']);
    assert.deepStrictEqual(find('nothing'), []);
  });
});

suite('FX texture creator Save message', () => {
  test('the message the page posts reads back as the editor reads it, the settings as the host renders them', () => {
    const draft = createTextureDraft(true);

    draft.kind = 'star';
    draft.stem = '  ExlStar07 ';
    draft.hasFlipbook = true;

    const read = readFxEditorMessage(JSON.parse(JSON.stringify(createSaveTextureMessage(draft, 4, 'particleSystem:testfire'))));

    assert.ok(read?.kind === 'saveTexture');
    assert.strictEqual(read.stem, 'exlstar07');
    assert.strictEqual(read.revision, 4);
    assert.strictEqual(read.definition, 'particleSystem:testfire');

    const settings = readFxTextureSettings(read.settings);

    assert.ok(typeof settings !== 'string', String(settings));
    assert.strictEqual(settings.shape.kind, 'star');
    assert.strictEqual(settings.alpha, 'brightness');
    assert.deepStrictEqual(settings.colour, [255, 200, 120]);
    assert.strictEqual(settings.flipbook?.frames, 16);
  });

  test('greyscale leaves the colour out, no flipbook leaves it out, and an alpha system starts with the shape in alpha', () => {
    const draft = createTextureDraft(false);

    draft.isGreyscale = true;

    const settings = readFxTextureSettings(createSaveTextureMessage(draft, 1, 'x').settings);

    assert.ok(typeof settings !== 'string');
    assert.strictEqual(settings.colour, undefined);
    assert.strictEqual(settings.flipbook, undefined);
    assert.strictEqual(settings.alpha, 'separate');
  });

  test('a thumbnail request is read up to its cap', () => {
    const names = (count: number) => Array.from({ length: count }, (_, at) => `ex${at}.tga`);

    assert.strictEqual(readFxEditorMessage({ kind: 'textureThumbnails', names: names(64) })?.kind, 'textureThumbnails');
    assert.strictEqual(readFxEditorMessage({ kind: 'textureThumbnails', names: names(65) }), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'textureThumbnails', names: [3] }), undefined);
  });

  test('a message without a stem or revision is not read', () => {
    assert.strictEqual(readFxEditorMessage({ kind: 'saveTexture', revision: 1, definition: 'x', settings: {} }), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'saveTexture', revision: -1, definition: 'x', stem: 'exa', settings: {} }), undefined);
  });
});

const schema = loadSageIniSchema();

const LINES = [
  'FXList TestRoot',
  '  ParticleSystem',
  '    Name = TestGlow',
  '  End',
  'End',
  '',
  'FXParticleSystem TestGlow',
  '  System',
  '    ParticleName = exlold.tga',
  '  End',
  'End',
  '',
  'FXParticleSystem TestSmoke',
  '  System',
  '    Shader = ALPHA',
  '  End',
  'End',
  '',
  'ParticleSystem TestFlat',
  '  Shader = ALPHA',
  'End',
];

const file: EffectFile = { uri: 'mod/fx.ini', path: 'mod/fx.ini', isReadOnly: false, lines: LINES, parsed: parseSageIni(LINES, schema) };

const lookup: EffectLookup = {
  async findDefinition(kind, name) {
    const keywords = kind === 'fxList' ? ['fxlist'] : ['fxparticlesystem', 'particlesystem'];
    const block = file.parsed.blocks.find((each) => keywords.includes(each.keyword.toLowerCase()) && each.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase());

    return block && { file, line: block.startLine };
  },
};

const runSave = async (
  system: string,
  outcome: { iniName?: string; message: string } = { iniName: 'exlglow01.tga', message: 'Wrote it.' },
  revision = 1,
  edited: CopyOutcome = { kind: 'applied', text: 'set', edits: [], flash: { uri: '', line: 0 } },
) => {
  const built = await buildComposedEffect({ kind: 'particleSystem', name: system }, lookup);

  assert.ok(built);

  const saves: FxTextureSaveRequest[] = [];
  const edits: [number, EffectAction][] = [];
  const said: [string, boolean][] = [];
  const announced: string[] = [];
  let failures = 0;
  const message: SaveTextureMessage = { kind: 'saveTexture', revision: 1, definition: `particleSystem:${system.toLowerCase()}`, stem: 'exlglow01', settings: {} };

  await saveCreatedTexture(
    {
      findShown: (asked) => (asked === revision ? (built as BuiltComposedEffect) : undefined),
      save: async (request) => {
        saves.push(request);
        return outcome.iniName ? { iniName: outcome.iniName, gamePath: 'art/compiledtextures/ex/exlglow01.dds', message: outcome.message } : { message: outcome.message };
      },
      edit: async (asked, action) => {
        edits.push([asked, action]);
        return edited;
      },
      say: (text, isError) => said.push([text, isError]),
      announce: (name) => announced.push(name),
      announceFailure: () => (failures += 1),
    },
    message,
  );
  return { saves, edits, said, announced, failures };
};

suite('FX texture creator save in the editor', () => {
  test('an additive system, its Shader not written, saves colour on black and sets ParticleName on its line', async () => {
    const { saves, edits, announced } = await runSave('TestGlow');

    assert.strictEqual(saves.length, 1);
    assert.strictEqual(saves[0].isAdditive, true);
    assert.strictEqual(saves[0].stem, 'exlglow01');
    assert.strictEqual((planFxTextureSave('exlglow01', { alpha: 'brightness' }, saves[0].isAdditive) as { format: string }).format, 'DXT1');
    assert.deepStrictEqual(edits, [[1, { kind: 'setField', definition: 'particleSystem:testglow', block: 7, field: 'ParticleName', line: 8, value: 'exlglow01.tga' }]]);
    assert.deepStrictEqual(announced, ['exlglow01.tga']);
  });

  test('an alpha system saves the shape in alpha and adds the ParticleName line it lacks', async () => {
    const { saves, edits } = await runSave('TestSmoke');

    assert.strictEqual(saves[0].isAdditive, false);
    assert.strictEqual((planFxTextureSave('exlglow01', { alpha: 'brightness' }, saves[0].isAdditive) as { format: string }).format, 'DXT5');
    assert.deepStrictEqual(edits[0][1], { kind: 'setField', definition: 'particleSystem:testsmoke', block: 13, field: 'ParticleName', line: undefined, value: 'exlglow01.tga' });
  });

  test('a refused save writes no ParticleName and says why', async () => {
    const { edits, said, announced } = await runSave('TestGlow', { message: 'A texture name starting with apt_ is refused' });

    assert.deepStrictEqual(edits, []);
    assert.deepStrictEqual(announced, []);
    assert.deepStrictEqual(said, [['A texture name starting with apt_ is refused', true]]);
  });

  test('a ParticleName edit refused after the texture was written says so, keeps the reason and announces no texture', async () => {
    const { edits, said, announced, failures } = await runSave('TestGlow', undefined, 1, { kind: 'refused', reason: 'The file is read-only' });

    assert.strictEqual(edits.length, 1);
    assert.deepStrictEqual(announced, []);
    assert.strictEqual(failures, 1);
    assert.deepStrictEqual(said, [['art/compiledtextures/ex/exlglow01.dds was written, but ParticleName was not set to exlglow01.tga: The file is read-only', true]]);
  });

  test('a stale revision and a flat system are refused before anything is saved', async () => {
    const stale = await runSave('TestGlow', undefined, 2);
    const flat = await runSave('TestFlat');

    for (const { saves, edits, said, failures } of [stale, flat]) {
      assert.deepStrictEqual(saves, []);
      assert.deepStrictEqual(edits, []);
      assert.strictEqual(said[0][1], true);
      assert.strictEqual(failures, 1);
    }
  });
});

suite('FX texture shown on a system before it is written', () => {
  const own = { name: 'TestGlow', particleName: 'exlold.tga' } as ParticleDef;
  const create = () => {
    let systems = new Map([['testglow', own]]);
    const texture = createSystemTextureState(
      () => systems,
      (system) => (system === 'testglow' ? own : undefined),
    );

    return {
      texture,
      drawn: () => systems.get('testglow')!.particleName,
      takeAgain: (particleName = 'exlold.tga') => {
        systems = new Map([['testglow', { ...own, particleName }]]);
        texture.takeEffect();
      },
    };
  };

  test('a shown texture stays over the definitions taken again until it ends', () => {
    const { texture, drawn, takeAgain } = create();

    texture.show('TestGlow', 'exnew.tga');
    assert.strictEqual(drawn(), 'exnew.tga');
    takeAgain();
    assert.strictEqual(drawn(), 'exnew.tga');
    texture.end();
    assert.strictEqual(drawn(), 'exlold.tga');
  });

  test('a written texture is dropped once the effect comes back, unless another is shown first', () => {
    const { texture, drawn, takeAgain } = create();

    texture.show('TestGlow', 'exnew.tga');
    texture.endOnNextEffect();
    takeAgain('exnew.tga');
    takeAgain();
    assert.strictEqual(drawn(), 'exlold.tga');

    texture.show('TestGlow', 'exa.tga');
    texture.endOnNextEffect();
    texture.show('TestGlow', 'exb.tga');
    takeAgain();
    assert.strictEqual(drawn(), 'exb.tga');
  });
});
