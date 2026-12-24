import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { buildComposedEffect } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect, EffectFile, EffectLookup } from '../../game/fx/composedEffect';
import { chainLineEdits, editLines } from '../../core/lineEdit';
import { readEffectAction } from '../../game/fx/composedEffectEdits';
import type { EffectAction } from '../../game/fx/composedEffectEdits';
import type { FxField } from '../../game/fx/fxField';
import { findModuleKind } from '../../game/fx/particleModuleSlots';
import { previewEffectEdit } from '../../game/fx/previewEffectEdit';
import { createFxEditQueue } from '../../features/fxEditor/createFxEditQueue';
import type { CopyOutcome } from '../../services/definitions/copyDefinitionIntoMod';
import { buildOutline, describeModuleKind, listShownRows } from '../../webview/fxEditor/buildOutline';
import { chooseFieldControl, readCoordValue, readRangeValue } from '../../webview/fxEditor/chooseFieldControl';
import { readFxEditorMessage } from '../../webview/fxEditor/protocol';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const LINES = [
  'FXList TestRoot',
  '  FXListAtBonePos',
  '    FX = TestPart',
  '  End',
  '  Sound',
  '    Name = TestBang',
  '  End',
  '  FXListAtBonePos',
  '    FX = TestPart',
  '  End',
  'End',
  '',
  'FXList TestPart',
  '  ParticleSystem',
  '    Name = TestFire',
  '    InitialDelay = 100 200',
  '  End',
  '  ParticleSystem',
  '    Name = TestSmoke',
  '  End',
  'End',
  '',
  'FXParticleSystem TestFire',
  '  Draw = DefaultDraw',
  '  End',
  '  System',
  '    Lifetime = 10 20',
  '    SlaveSystem = TestSmoke',
  '  End',
  '  EmissionVelocity = OrthoEmissionVelocity',
  '  End',
  'End',
  '',
  'FXParticleSystem TestSmoke',
  '  System',
  '    Lifetime = 30 30',
  '  End',
  'End',
];

const file: EffectFile = { uri: 'mod/fx.ini', path: 'mod/fx.ini', isReadOnly: false, lines: LINES, parsed: parseSageIni(LINES, schema) };

const lookup: EffectLookup = {
  async findDefinition(kind, name) {
    const keywords = kind === 'fxList' ? ['fxlist'] : ['fxparticlesystem'];
    const block = file.parsed.blocks.find((each) => keywords.includes(each.keyword.toLowerCase()) && each.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase());

    return block && { file, line: block.startLine };
  },
};

const build = async (): Promise<BuiltComposedEffect> => {
  const built = await buildComposedEffect({ kind: 'fxList', name: 'TestRoot' }, lookup);

  assert.ok(built);
  return built;
};

suite('FX editor outline', () => {
  test('rows follow file order: nuggets, the definition each starts under it, a system\'s modules by slot, then what it chains', async () => {
    const rows = buildOutline((await build()).effect);

    assert.deepStrictEqual(
      rows.map((row) => `${'  '.repeat(row.depth)}${row.kind} ${row.label}${row.relation ? ` (${row.relation})` : ''}`),
      [
        'definition TestRoot',
        '  nugget FXListAtBonePos',
        '    definition TestPart (nested)',
        '      nugget ParticleSystem',
        '        definition TestFire (started)',
        '          module System',
        '          module Velocity',
        '          module Draw',
        '          definition TestSmoke (slave)',
        '            module System',
        '      nugget ParticleSystem',
        '        link TestSmoke (started)',
        '  nugget Sound TestBang',
        '  nugget FXListAtBonePos',
        '    link TestPart (nested)',
      ],
    );
  });

  test('a definition started twice is shown in full once and as a link after, which names where it is started for Make unique', async () => {
    const rows = buildOutline((await build()).effect);
    const part = rows.filter((row) => row.definition === 'fxList:testpart');

    assert.deepStrictEqual(
      part.filter((row) => row.kind !== 'nugget').map((row) => row.kind),
      ['definition', 'link'],
    );
    assert.deepStrictEqual(part[part.length - 1].via, { definition: 'fxList:testroot', block: 7, field: 'FX', line: 8 });
  });

  test('nuggets carry their place and delay, and a folded row hides only what is under it', async () => {
    const rows = buildOutline((await build()).effect);
    const fire = rows.find((row) => row.kind === 'nugget' && row.definition === 'fxList:testpart' && row.nuggetIndex === 0);

    assert.strictEqual(fire?.block, 13);
    assert.strictEqual(fire?.detail, '100 200 ms');

    const shown = listShownRows(rows, new Set(['fxList:testpart']));

    assert.ok(!shown.some((row) => row.definition === 'particleSystem:testfire'));
    assert.ok(shown.some((row) => row.label === 'Sound TestBang'));
  });

  test('a module kind is named without what its slot says, and not at all when it is the slot\'s default', () => {
    assert.strictEqual(describeModuleKind('EmissionVelocity', 'OrthoEmissionVelocity'), 'Ortho');
    assert.strictEqual(describeModuleKind('EmissionVolume', 'CylinderEmissionVolume'), 'Cylinder');
    assert.strictEqual(describeModuleKind('Color', 'DefaultColor'), undefined);
    assert.strictEqual(describeModuleKind('Event', 'TerrainCollision'), 'TerrainCollision');
  });
});

suite('FX editor field controls', () => {
  const systemField = (name: string): FxField => findModuleKind('System', undefined)!.fields.find((each) => each.name === name)!;

  test('each kind of field gets its control: numbers and pairs with their unit\'s scale, colours, keys, enums, flags, references and textures', () => {
    assert.deepStrictEqual(chooseFieldControl(systemField('SystemLifetime')), { kind: 'number', isInteger: true, min: 0, max: 300, step: 1 });
    assert.deepStrictEqual(chooseFieldControl(systemField('Size')), { kind: 'range', isInteger: false, min: 0, max: 200, step: 0.5 });
    assert.strictEqual(chooseFieldControl(systemField('SlavePosOffset')).kind, 'coord');
    assert.strictEqual((chooseFieldControl(systemField('SlavePosOffset')) as { min: number }).min, -200);
    assert.deepStrictEqual(chooseFieldControl(systemField('SlaveSystem')), { kind: 'reference', references: 'particleSystem' });
    assert.deepStrictEqual(chooseFieldControl(systemField('ParticleName')), { kind: 'texture' });
    assert.deepStrictEqual(chooseFieldControl(systemField('IsOneShot')), { kind: 'flag' });
    assert.strictEqual(chooseFieldControl(systemField('Shader')).kind, 'enum');
    assert.deepStrictEqual(chooseFieldControl({ name: 'Color', kind: 'color' }), { kind: 'colour' });
    assert.deepStrictEqual(chooseFieldControl({ name: 'Color1', kind: 'colorKey' }), { kind: 'key', keyKind: 'Color' });
    assert.deepStrictEqual(chooseFieldControl({ name: 'Alpha1', kind: 'alphaKey' }), { kind: 'key', keyKind: 'Alpha' });
    assert.deepStrictEqual(chooseFieldControl({ name: 'Odd', kind: 'enum' }), { kind: 'text' });
    assert.deepStrictEqual(chooseFieldControl({ name: 'Odd', kind: 'text' }), { kind: 'text' });
  });

  test('written values are read as the controls show them', () => {
    assert.deepStrictEqual(readRangeValue('3'), [3, 3]);
    assert.deepStrictEqual(readRangeValue('1 2.5'), [1, 2.5]);
    assert.strictEqual(readRangeValue('a b'), undefined);
    assert.deepStrictEqual(readCoordValue('X:1 Z:-2.5', ['X', 'Y', 'Z']), [1, 0, -2.5]);
  });
});

suite('FX editor protocol', () => {
  test('messages the editor takes are read with their fields checked; anything else is dropped', () => {
    assert.deepStrictEqual(readFxEditorMessage({ kind: 'ready', extra: 1 }), { kind: 'ready' });
    const copy = { source: 'existing', effectKind: 'fxList', name: 'TestBlast', isSharing: false };

    assert.deepStrictEqual(readFxEditorMessage({ kind: 'createEffect', choice: copy, name: 'FX_New' }), { kind: 'createEffect', choice: copy, name: 'FX_New' });
    assert.deepStrictEqual(readFxEditorMessage({ kind: 'sampleEffect', choice: { source: 'template', template: 'fire' }, token: 3 }), {
      kind: 'sampleEffect',
      choice: { source: 'template', template: 'fire' },
      token: 3,
    });
    assert.strictEqual(readFxEditorMessage({ kind: 'createEffect', choice: { source: 'existing', effectKind: 'object', name: 'A' } }), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'createEffect', choice: { source: 'template', template: '' } }), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'createEffect', choice: { source: 'empty' }, name: 7 }), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'sampleEffect', choice: { source: 'empty' }, token: -1 }), undefined);
    assert.deepStrictEqual(readFxEditorMessage({ kind: 'previewField', definition: 'particleSystem:a', block: 3, field: 'Size', value: '1 2', other: true }), {
      kind: 'previewField',
      definition: 'particleSystem:a',
      block: 3,
      field: 'Size',
      value: '1 2',
    });
    assert.strictEqual(readFxEditorMessage({ kind: 'previewField', definition: 'a', block: -1, field: 'Size' }), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'names', references: 'everything' }), undefined);
    assert.deepStrictEqual(readFxEditorMessage({ kind: 'names', references: 'texture' }), { kind: 'names', references: 'texture' });
    assert.strictEqual(readFxEditorMessage({ kind: 'previewKeys', definition: 'a', keyKind: 'Color', keys: [{ rgb: [1, 2], frame: 0 }] }), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'reveal', definition: 'a', line: 1.5 }), undefined);
    assert.strictEqual(readFxEditorMessage('ready'), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'deleteEverything' }), undefined);
  });

  test('an edit is read only with a revision and an action readEffectAction takes', () => {
    const action = { kind: 'moveNugget', definition: 'fxList:a', line: 3, index: 0 };

    assert.deepStrictEqual(readFxEditorMessage({ kind: 'edit', revision: 2, action }), { kind: 'edit', revision: 2, action });
    assert.strictEqual(readFxEditorMessage({ kind: 'edit', action }), undefined);
    assert.strictEqual(readFxEditorMessage({ kind: 'edit', revision: 2, action: { ...action, line: 'x' } }), undefined);
  });
});

suite('FX editor edit queue', () => {
  const applied: CopyOutcome = { kind: 'applied', text: 'written', edits: [], flash: { uri: 'a', line: 0 } };
  const action: EffectAction = { kind: 'removeNugget', definition: 'fxList:testroot', line: 4 };

  test('edits run one after another, each reported and its effect shown before the next starts', async () => {
    const built = await build();
    const log: string[] = [];
    let release: () => void = () => {};
    const queue = createFxEditQueue({
      findShown: () => built,
      apply: async (_, asked) => {
        log.push(`apply ${asked.kind}`);
        if (log.length === 1) {
          await new Promise<void>((resolve) => (release = resolve));
        }
        return { outcome: applied, built };
      },
      report: async (outcome) => log.push(`report ${outcome.kind}`),
      show: async () => log.push('show'),
      refresh: async () => log.push('refresh'),
    });
    const first = queue.run(1, action);
    const second = queue.run(1, { ...action, line: 7 });

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepStrictEqual(log, ['apply removeNugget']);
    release();
    await Promise.all([first, second]);
    assert.deepStrictEqual(log, ['apply removeNugget', 'report applied', 'show', 'apply removeNugget', 'report applied', 'show']);
  });

  test('an edit asked of a revision no longer kept is stale: nothing is applied and the effect is read again', async () => {
    const log: string[] = [];
    const queue = createFxEditQueue({
      findShown: () => undefined,
      apply: async () => {
        log.push('apply');
        return { outcome: applied };
      },
      report: async (outcome) => log.push(`report ${outcome.kind}`),
      show: async () => log.push('show'),
      refresh: async () => log.push('refresh'),
    });

    await queue.run(9, action);
    assert.deepStrictEqual(log, ['report stale', 'refresh']);
  });

  test('an edit not written, refused or cancelled, sends the effect again even unchanged, so a dragged value is not left showing', async () => {
    const built = await build();

    for (const outcome of [{ kind: 'cancelled' }, { kind: 'refused', reason: 'no' }] as const) {
      const log: string[] = [];
      const queue = createFxEditQueue({
        findShown: () => built,
        apply: async () => ({ outcome, built }),
        report: async (reported) => log.push(`report ${reported.kind}`),
        show: async () => log.push('show'),
        refresh: async (isForced) => log.push(`refresh ${isForced}`),
      });

      await queue.run(1, action);
      assert.deepStrictEqual(log, [`report ${outcome.kind}`, 'refresh true'], outcome.kind);
    }
  });

  test('a failed edit fails its own run but not the edits after it', async () => {
    const built = await build();
    let calls = 0;
    const queue = createFxEditQueue({
      findShown: () => built,
      apply: async () => {
        calls += 1;
        if (calls === 1) {
          throw new Error('broken');
        }
        return { outcome: applied };
      },
      report: async () => {},
      show: async () => {},
      refresh: async () => {},
    });

    await assert.rejects(queue.run(1, action), /broken/);
    await queue.run(1, action);
    assert.strictEqual(calls, 2);
  });
});

suite('FX editor live preview', () => {
  test('a value not yet written is read into the definition the preview plays, the file untouched', async () => {
    const built = await build();
    const fire = built.effect.definitions.find((each) => each.id === 'particleSystem:testfire')!;
    const system = fire.modules.find((module) => module.slot === 'System')!;
    const read = previewEffectEdit(
      built.snapshots[fire.id],
      { kind: 'setField', definition: fire.id, block: system.line, field: 'Lifetime', line: system.fields.find((field) => field.name === 'Lifetime')!.line, value: '40 50' },
      (lines) => parseSageIni(lines, schema),
    );

    assert.ok(read && !('nuggets' in read));
    assert.deepStrictEqual(read.lifetime, { low: 40, high: 50 });
    assert.ok(fire.source.startLine > 0, 'the definition does not open its file, so file lines and its own differ');
    assert.strictEqual(LINES[26], '    Lifetime = 10 20');
  });
});

suite('FX editor new definitions', () => {
  const check = (original: string[], wire: { line: number; remove: number; insert: string[] }, appended: { line: number; remove: number; insert: string[] }) => {
    const combined = chainLineEdits(original, wire, appended);

    assert.deepStrictEqual(editLines(original, combined), editLines(editLines(original, wire), appended));
    return combined;
  };

  test('a wire and the copy appended after it in the same file are one edit of the file as it was', () => {
    const combined = check(['FXList A', '  X = Old', 'End', ''], { line: 1, remove: 1, insert: ['  X = Copy', '  Y = 2'] }, { line: 4, remove: 0, insert: ['FXList Copy', 'End'] });

    assert.strictEqual(combined.line, 1);
  });

  test('a copy placed above the wire is one edit too, starting at the copy', () => {
    const combined = check(['; head', 'FXList A', '  X = Old', 'End'], { line: 2, remove: 1, insert: ['  X = Copy'] }, { line: 1, remove: 0, insert: ['FXList Copy', 'End'] });

    assert.strictEqual(combined.line, 1);
  });
});

suite('FX editor actions read from the page', () => {
  test('an action keeps only its checked fields, and text past the cap drops it', () => {
    assert.deepStrictEqual(readEffectAction({ kind: 'removeNugget', definition: 'fxList:a', line: 3, extra: { huge: true } }), {
      kind: 'removeNugget',
      definition: 'fxList:a',
      line: 3,
    });
    assert.strictEqual(readEffectAction({ kind: 'setField', definition: 'fxList:a', block: 1, field: 'X', value: 'v'.repeat(1001) }), undefined);
    assert.deepStrictEqual(readEffectAction({ kind: 'setKeys', definition: 'd', keyKind: 'Color', keys: [{ rgb: [1, 2], frame: 0 }] }), undefined);
    assert.deepStrictEqual(readEffectAction({ kind: 'setKeys', definition: 'd', keyKind: 'Alpha', keys: [{ min: 0, max: 1, frame: 0, other: 1 }] }), {
      kind: 'setKeys',
      definition: 'd',
      keyKind: 'Alpha',
      keys: [{ min: 0, max: 1, frame: 0 }],
    });
    assert.deepStrictEqual(readEffectAction({ kind: 'createDefinition', definitionKind: 'particleSystem', template: 2 }), {
      kind: 'createDefinition',
      definitionKind: 'particleSystem',
      template: 2,
    });
    assert.strictEqual(readEffectAction({ kind: 'createDefinition', definitionKind: 'particleSystem', wire: { kind: 'nugget', index: 0 } }), undefined);
    assert.ok(readEffectAction({ kind: 'createDefinition', definitionKind: 'particleSystem', template: 1, definition: 'fxList:a', wire: { kind: 'nugget', index: 2 } }));
    assert.strictEqual(readEffectAction({ kind: 'createDefinition', definitionKind: 'object' }), undefined);
    assert.strictEqual(readEffectAction({ kind: 'moveNugget', definition: 'fxList:a', line: -1, index: 0 }), undefined);
    assert.strictEqual(readEffectAction({ kind: 'deleteEverything', definition: 'x' }), undefined);
  });
});
