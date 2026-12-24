import * as assert from 'assert';
import type { Uri } from 'vscode';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { createFxDraft } from '../../services/fx/fxDraft';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const LINES = [
  'FXParticleSystem TestFlame',
  '  System',
  '    Lifetime = 10 10',
  '  End',
  'End',
  '',
  'FXParticleSystem TestSmoke',
  '  System',
  '    Lifetime = 30 30',
  '    SlaveSystem = TestFlame',
  '  End',
  'End',
];

const URI = { path: '/mod/data/ini/fxparticlesystem.ini', toString: () => 'file:///mod/data/ini/fxparticlesystem.ini' } as unknown as Uri;

const load = () => {
  const disk = { text: LINES.join('\n') };
  const vscode = {
    workspace: { textDocuments: [], fs: { readFile: async () => Buffer.from(disk.text) } },
    FileType: { File: 1, Directory: 2 },
    EventEmitter: class {},
  };
  const loaded = requireWithVscode(vscode, () => ({
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    files: require('../../services/fx/createFxFiles') as typeof import('../../services/fx/createFxFiles'),
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    effects: require('../../services/fx/composedEffects') as typeof import('../../services/fx/composedEffects'),
  }));
  const documents = { getSchema: async () => loadSageIniSchema() } as unknown as SageIniDocuments;
  const draft = createFxDraft();

  return { disk, loaded, documents, draft, files: loaded.files.createFxFiles({ documents, draft }) };
};

const stageSmoke = (draft: ReturnType<typeof createFxDraft>, insert: string[], remove = 1) =>
  draft.stage(URI.toString(), { startLine: 6, lines: LINES.slice(6) }, { line: 8, remove, insert });

suite('FX editor files', () => {
  test('parses only the block asked for, its lines those of the file', async () => {
    const { files } = load();
    const file = await files.read(URI);
    const parsed = await file.parseAt(6);

    assert.deepStrictEqual(
      parsed.blocks.map((block) => [block.name, block.startLine, block.endLine]),
      [['TestSmoke', 6, 11]],
    );
    assert.strictEqual(parsed.blocks[0].children[0].startLine, 7);
    assert.strictEqual(parsed.statements.find((each) => each.keyword.text === 'SlaveSystem')?.line, 9);
  });

  test('the lookup of the composed effect parses only the definition it finds', async () => {
    const { loaded, documents, draft } = load();
    const index = { findDefinitions: () => [{ uri: URI, line: 6 }] } as unknown as SageIniIndex;
    const archives = { resolveUri: () => ({ entryPath: 'data/ini/fxparticlesystem.ini' }), isReadOnlyUri: () => false } as unknown as ArchiveModel;
    const found = await loaded.effects.createEffectLookup({ archives, index, documents, draft }, URI).findDefinition('particleSystem', 'TestSmoke');

    assert.strictEqual(found?.line, 6);
    assert.deepStrictEqual(found.file.parsed.blocks.map((block) => block.name), ['TestSmoke']);
  });

  test('keeps the lines of an unchanged file, and moves the definitions after an unsaved block that grew', async () => {
    const { files, draft } = load();
    const first = await files.read(URI);

    files.expire();
    assert.strictEqual((await files.read(URI)).lines, first.lines);

    draft.stage(URI.toString(), { startLine: 0, lines: LINES.slice(0, 5) }, { line: 2, remove: 1, insert: ['    Lifetime = 20 20', '    Priority = ALWAYS_RENDER'] });

    const shown = await files.read(URI);

    assert.strictEqual(draft.apply(URI.toString(), first.lines), shown.lines);
    assert.strictEqual(shown.findHeader('FXParticleSystem', 'testsmoke')?.startLine, 7);
    assert.strictEqual(shown.findDefinition('FXParticleSystem', 'TestSmoke')?.lines[0].line, 9);
    draft.undo();
    assert.strictEqual((await files.read(URI)).findHeader('FXParticleSystem', 'TestSmoke')?.startLine, 6);
  });

  test('lists the same catalogue while no effect changed what it names', async () => {
    const { files, draft } = load();
    const first = (await files.read(URI)).catalogue();

    stageSmoke(draft, ['    Lifetime = 40 40']);
    assert.strictEqual((await files.read(URI)).catalogue(), first);

    stageSmoke(draft, ['    Lifetime = 40 40', '    PerParticleAttachedSystem = TestEmber']);

    const changed = (await files.read(URI)).catalogue();

    assert.notStrictEqual(changed, first);
    assert.ok(changed[1].effect.uses.some((each) => each.name === 'TestEmber'));
  });
});
