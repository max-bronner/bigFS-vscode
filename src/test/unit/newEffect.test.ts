import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { findSageIniProblems } from '../../formats/ini/sageIniProblems';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import { readParticleDef } from '../../formats/particles/particleIni';
import { PARTICLE_TEMPLATES } from '../../formats/particles/particleTemplates';
import { buildComposedEffect, getEffectDefinitionId } from '../../game/fx/composedEffect';
import type { EffectDefinitionKind, EffectFile, EffectLookup } from '../../game/fx/composedEffect';
import { listEffectCategories, listEffectTemplates, writeEffectFromTemplate } from '../../game/fx/effectTemplates';
import type { EffectChoice } from '../../game/fx/effectTemplates';
import { applyDraftAction, planNewEffect, stageDefinitions } from '../../services/fx/draftEffect';
import type { DraftEffectContext } from '../../services/fx/draftEffect';
import { NEW_DEFINITIONS_URI, createFxDraft, writeBlocks } from '../../services/fx/fxDraft';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();
const GAME = 'game/fxparticlesystem.ini';
const SOURCE = [
  'FXList TestBlast',
  '  ParticleSystem',
  '    Name = TestFlash',
  '  End',
  '  Sound',
  '    Name = TestBang',
  '  End',
  'End',
  '',
  'FXParticleSystem TestFlash',
  '  System',
  '    Lifetime = 10 10',
  '  End',
  'End',
];

const load = () => {
  const draft = createFxDraft();
  const toFile = (uri: string, base: readonly string[]): EffectFile => {
    const lines = draft.apply(uri, base);

    return { uri, path: uri, isReadOnly: uri === GAME, isNew: uri === NEW_DEFINITIONS_URI, lines, parsed: parseSageIni(lines, schema) };
  };
  const files = () => [toFile(NEW_DEFINITIONS_URI, []), toFile(GAME, SOURCE)];
  const lookup: EffectLookup = {
    async findDefinition(kind, name) {
      for (const file of files()) {
        const block = file.parsed.blocks.find(
          (each) => each.keyword.toLowerCase() === (kind === 'fxList' ? 'fxlist' : 'fxparticlesystem') && each.name?.toLowerCase() === name.toLowerCase(),
        );

        if (block) {
          return { file, line: block.startLine };
        }
      }
      return undefined;
    },
  };
  const isDefined = (kind: EffectDefinitionKind, name: string) =>
    files().some((file) => file.parsed.blocks.some((each) => each.keyword.toLowerCase() === (kind === 'fxList' ? 'fxlist' : 'fxparticlesystem') && each.name === name));
  const context: DraftEffectContext = {
    draft,
    lookup,
    isDefined,
    isTaken: (name) => isDefined('fxList', name) || isDefined('particleSystem', name),
    prefix: 'Mod',
    openFile: async (uri) => {
      const file = toFile(uri, uri === GAME ? SOURCE : []);

      return { lines: [...file.lines], parsed: file.parsed };
    },
  };
  const build = async (name: string, kind: EffectDefinitionKind = 'fxList') => (await buildComposedEffect({ kind, name }, lookup))!;
  const create = async (choice: EffectChoice, name?: string) => {
    const planned = await planNewEffect(context, choice, name, async (kind, source) => (await build(source, kind)) ?? 'missing');

    assert.ok(typeof planned !== 'string', String(planned));
    await stageDefinitions(draft, planned.definitions);
    return planned;
  };
  const shown = () => draft.apply(NEW_DEFINITIONS_URI, []).join('\n');

  return { draft, context, build, create, shown };
};

const list = (name: string) => getEffectDefinitionId('fxList', name);

suite('New effect', () => {
  test('templates name textures and models the games ship, and write only fields their particle template has', () => {
    for (const template of PARTICLE_TEMPLATES) {
      assert.match(template.body, /ParticleName = \$\{2:EX\w+\.(tga|w3d)\}/, template.id);
    }
    for (const template of listEffectTemplates()) {
      for (const layer of template.layers) {
        if ('particle' in layer) {
          const body = PARTICLE_TEMPLATES.find((each) => each.id === layer.particle)!.body;

          for (const field of Object.keys(layer.values ?? {})) {
            assert.ok(field === 'IsOneShot' || new RegExp(`^ *${field} =`, 'm').test(body), `${template.id}: ${layer.particle} has no ${field}`);
          }
        }
      }
    }
  });

  test('every template writes definitions the schema accepts, its systems naming textures of the games', () => {
    const templates = listEffectTemplates();
    const categories = new Set(listEffectCategories().map(({ id }) => id));

    assert.strictEqual(new Set(templates.map(({ id }) => id)).size, templates.length);
    for (const template of templates) {
      const definitions = writeEffectFromTemplate(template, 'FX_Test', () => false);
      const lines = definitions.flatMap((definition) => definition.lines);
      const systems = definitions.filter(({ kind }) => kind === 'particleSystem');

      assert.ok(categories.has(template.category), template.id);
      assert.ok(systems.length >= 1 && systems.length <= 5, `${template.id} has ${systems.length} systems`);
      assert.deepStrictEqual(findSageIniProblems(parseSageIni(lines, schema), schema), [], template.id);
      for (const system of systems) {
        const [parsed] = findParticleDefinitions(system.lines.join('\n'));

        assert.match(readParticleDef(parsed).particleName ?? '', /^EX\w+\.(tga|w3d)$/, system.name);
      }
    }
  });

  test('a trail emits without end, so its streak lasts while the preview moves it', () => {
    const trails = listEffectTemplates().filter((template) => template.isTrail);

    assert.ok(trails.length >= 3);
    for (const template of trails) {
      for (const system of writeEffectFromTemplate(template, 'FX_Test', () => false).filter(({ kind }) => kind === 'particleSystem')) {
        assert.strictEqual(readParticleDef(findParticleDefinitions(system.lines.join('\n'))[0]).systemLifetime, 0, system.name);
      }
    }
  });

  test('a template is an FX list whose nuggets start the systems written with it, under names nothing has', () => {
    const explosion = listEffectTemplates().find((each) => each.id === 'explosion')!;
    const [root, ...systems] = writeEffectFromTemplate(explosion, 'FX_Test', (name) => name === 'FX_Test_Fire');
    const started = [...root.lines.join('\n').matchAll(/Name = (\S+)/g)].map((match) => match[1]);

    assert.strictEqual(root.kind, 'fxList');
    assert.deepStrictEqual(started, systems.map((each) => each.name));
    assert.ok(started.includes('FX_Test_Fire_2'));
    assert.ok(root.lines.includes('  LightPulse') && root.lines.includes('    Radius = 100'));
    assert.strictEqual(findParticleDefinitions(systems[0].lines.join('\n'))[0].name, systems[0].name);
  });

  test('is made in the draft only, and undone and redone as one change', async () => {
    const { draft, create, shown } = load();

    await create({ source: 'template', template: 'campfire' }, 'FX_Camp');
    assert.strictEqual(draft.count, 5);
    assert.deepStrictEqual(draft.uris, [NEW_DEFINITIONS_URI]);
    assert.ok(draft.isNew('FXList', 'FX_Camp'));
    assert.ok(draft.undo());
    assert.strictEqual(shown(), '');
    assert.ok(draft.redo());
    assert.ok(shown().includes('FXList FX_Camp'));
  });

  test('a copy takes the systems with it under names of their own, or shares them', async () => {
    const own = load();
    const planned = await own.create({ source: 'existing', effectKind: 'fxList', name: 'TestBlast', isSharing: false });

    assert.strictEqual(planned.name, 'Mod_TestBlast');
    assert.deepStrictEqual(planned.definitions.map((each) => each.name), ['Mod_TestBlast', 'Mod_TestFlash']);
    assert.ok(planned.definitions[0].lines.includes('    Name = Mod_TestFlash'));
    assert.ok(planned.definitions[0].lines.includes('    Name = TestBang'), 'the sound is named, not copied');

    const shared = await load().create({ source: 'existing', effectKind: 'fxList', name: 'TestBlast', isSharing: true });

    assert.deepStrictEqual(shared.definitions.map((each) => each.name), ['Mod_TestBlast']);
    assert.ok(shared.definitions[0].lines.includes('    Name = TestFlash'));
  });

  test('a new effect is renamed with what names it, a saved one is not', async () => {
    const { context, build, create, shown } = load();

    await create({ source: 'template', template: 'fire' }, 'FX_Camp');

    const renamed = await applyDraftAction(context, await build('FX_Camp'), {
      kind: 'rename',
      definition: getEffectDefinitionId('particleSystem', 'FX_Camp_Fire'),
      name: 'FX_Blaze',
    });

    assert.strictEqual(renamed.kind, 'applied');
    assert.ok(shown().includes('Name = FX_Blaze') && shown().includes('FXParticleSystem FX_Blaze'));
    assert.ok(!shown().includes('FX_Camp_Fire'));

    const saved = await applyDraftAction(context, await build('TestBlast'), { kind: 'rename', definition: list('TestBlast'), name: 'FX_Other' });

    assert.strictEqual(saved.kind, 'refused');
  });

  test('a layer added from a template or a copy is new in the draft, and goes with its nugget', async () => {
    const { draft, context, build, create, shown } = load();

    await create({ source: 'empty' }, 'FX_Mine');
    await applyDraftAction(context, await build('FX_Mine'), {
      kind: 'createDefinition',
      definitionKind: 'particleSystem',
      template: 0,
      definition: list('FX_Mine'),
      wire: { kind: 'nugget', index: 0 },
    });
    await applyDraftAction(context, await build('FX_Mine'), { kind: 'copyLayer', definition: list('FX_Mine'), name: 'TestFlash', index: 1 });
    assert.ok(shown().includes('FXParticleSystem FX_Mine_Fire') && shown().includes('FXParticleSystem Mod_TestFlash'));

    const built = await build('FX_Mine');
    const mine = built.effect.definitions.find((each) => each.id === list('FX_Mine'))!;

    assert.strictEqual(mine.nuggets.length, 2);
    await applyDraftAction(context, built, { kind: 'removeNugget', definition: mine.id, line: mine.nuggets[0].line });
    assert.ok(!shown().includes('FX_Mine_Fire'), 'the system only the removed nugget started is dropped');
    assert.ok(draft.undo());
    assert.ok(shown().includes('FXParticleSystem FX_Mine_Fire'));
  });

  test('a nugget is duplicated, and made unique it starts a copy of its system', async () => {
    const { context, build, create } = load();

    await create({ source: 'template', template: 'fire' }, 'FX_Twice');

    const nuggets = async () => (await build('FX_Twice')).effect.definitions.find((each) => each.id === list('FX_Twice'))!.nuggets;

    await applyDraftAction(context, await build('FX_Twice'), { kind: 'duplicateNugget', definition: list('FX_Twice'), line: (await nuggets())[0].line });
    assert.strictEqual((await nuggets()).length, 2);

    const [, second] = await nuggets();

    await applyDraftAction(context, await build('FX_Twice'), { kind: 'makeUnique', definition: list('FX_Twice'), block: second.line, field: 'Name', line: second.fields[0].line });

    const built = await build('FX_Twice');
    const names = built.effect.definitions
      .find((each) => each.id === list('FX_Twice'))!
      .nuggets.flatMap((nugget) => nugget.fields.flatMap((field) => field.references.map((reference) => reference.name)));

    assert.strictEqual(new Set(names).size, 2);
  });

  test('new blocks follow the last line of the file they are saved into', () => {
    const block = { uri: NEW_DEFINITIONS_URI, keyword: 'FXList', name: 'A', base: [], lines: ['FXList A', 'End'] };

    assert.deepStrictEqual(writeBlocks(['FXList B', 'End', ''], [{ block, startLine: 3, length: 0 }]), ['FXList B', 'End', '', 'FXList A', 'End']);
  });
});
