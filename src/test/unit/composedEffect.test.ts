import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { buildComposedEffect, getEffectDefinitionId } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect, EffectDefinitionKind, EffectLookup, EffectFile } from '../../game/fx/composedEffect';
import { mergeLineEdits } from '../../core/lineEdit';
import { isDefaultValue, planEffectEdit, planEffectWire, writeEffectTemplate } from '../../game/fx/composedEffectEdits';
import type { EffectContentAction, EffectWire } from '../../game/fx/composedEffectEdits';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const LISTS = [
  'FXList TestBlast',
  '  ParticleSysBone = B_SMOKE TestBoneSmoke FollowBone:Yes',
  '  ParticleSystem',
  '    Name = TestFlash',
  '    Count = 2',
  '  End',
  '  ; then the sound',
  '  Sound',
  '    Name = TestBang',
  '  End',
  '  FXListAtBonePos',
  '    FX = TestSparkle',
  '    BoneName = B_TOP',
  '  End',
  'End',
  '',
  'FXList TestSparkle',
  '  ParticleSystem',
  '    Name = TestMissing',
  '  End',
  'End',
  '',
  'FXList TestLoopA',
  '  FXListAtBonePos',
  '    FX = TestLoopB',
  '  End',
  'End',
  '',
  'FXList TestLoopB',
  '  FXListAtBonePos',
  '    FX = TestLoopA',
  '  End',
  'End',
];

const SYSTEMS = [
  'FXParticleSystem TestFlash',
  '  System',
  '    Lifetime = 10 10',
  '    SlaveSystem = TestSlave',
  '    PerParticleAttachedSystem = TestAttached',
  '  End',
  '  Color = DefaultColor',
  '    Color1 = R:255 G:255 B:255 0',
  '    Color2 = R:0 G:0 B:0 10',
  '  End',
  '  Update = DefaultUpdate',
  '    SizeRate = 1 2',
  '    AngleZ = 0 1',
  '    AngleXY = 0 1',
  '  End',
  '  Draw = DefaultDraw',
  '  End',
  '  Event = TerrainCollision',
  '    EventFX = TestSparkle',
  '  End',
  'End',
  '',
  'FXParticleSystem TestSlave',
  '  System',
  '  End',
  'End',
  '',
  'FXParticleSystem TestAttached',
  '  System',
  '  End',
  'End',
  '',
  'FXParticleSystem TestBoneSmoke',
  '  System',
  '  End',
  'End',
  '',
  'ParticleSystem TestFlat',
  '  Lifetime = 5 5',
  '  SlaveSystem = TestSlave',
  'End',
];

const toFile = (uri: string, lines: string[], isReadOnly = false): EffectFile => ({
  uri,
  path: uri,
  isReadOnly,
  lines,
  parsed: parseSageIni(lines, schema),
});

const createLookup = (files: EffectFile[], sounds: string[] = []): EffectLookup => ({
  async findDefinition(kind, name) {
    const keywords = kind === 'fxList' ? ['fxlist'] : ['fxparticlesystem', 'particlesystem'];

    for (const keyword of keywords) {
      for (const file of files) {
        const block = file.parsed.blocks.find(
          (each) => each.keyword.toLowerCase() === keyword && each.name?.split(/\s+/)[0].toLowerCase() === name.toLowerCase(),
        );

        if (block) {
          return { file, line: block.startLine };
        }
      }
    }
    return undefined;
  },
  isDefined: (references, name) => (references === 'audioEvent' ? sounds.includes(name) : undefined),
});

const FILES = [toFile('mod/fxlist.ini', LISTS), toFile('game/fxparticlesystem.ini', SYSTEMS, true)];

const build = async (kind: EffectDefinitionKind, name: string, limits?: { depth?: number; definitions?: number }) => {
  const built = await buildComposedEffect({ kind, name }, createLookup(FILES, ['TestBang']), limits);

  assert.ok(built);
  return built;
};

const definitionOf = (built: BuiltComposedEffect, kind: EffectDefinitionKind, name: string) => {
  const found = built.effect.definitions.find((each) => each.id === getEffectDefinitionId(kind, name));

  assert.ok(found, name);
  return found;
};

type UnaddressedAction = EffectContentAction extends infer Action ? (Action extends unknown ? Omit<Action, 'definition'> : never) : never;

const isDefined = (_: EffectDefinitionKind, name: string) => name.startsWith('Test') && name !== 'TestMissing';

const runEdit = async (lines: string[], name: string, kind: EffectDefinitionKind, action: UnaddressedAction) => {
  const file = toFile('edited.ini', lines);
  const built = await buildComposedEffect({ kind, name }, createLookup([file]));
  const id = getEffectDefinitionId(kind, name);
  const planned = planEffectEdit({ lines, parsed: file.parsed }, built!.snapshots[id], { ...action, definition: id } as EffectContentAction, isDefined);

  assert.strictEqual(planned.kind, 'edit', JSON.stringify(planned));

  const out = [...lines];

  if (planned.kind === 'edit') {
    out.splice(planned.edit.line, planned.edit.remove, ...planned.edit.insert);
  }
  return out;
};

const blockOf = (lines: string[], header: string) => {
  const start = lines.indexOf(header);

  return lines.slice(start, lines.indexOf('  End', start) + 1);
};

suite('Composed effect model', () => {
  test('the closure holds nested lists, nugget systems, slave, attached and event systems and the list\'s ParticleSysBone systems, nearest first', async () => {
    const built = await build('fxList', 'TestBlast');

    assert.deepStrictEqual(
      built.effect.definitions.map((each) => `${each.depth} ${each.id}`),
      [
        '0 fxList:testblast',
        '1 particleSystem:testbonesmoke',
        '1 particleSystem:testflash',
        '1 fxList:testsparkle',
        '2 particleSystem:testslave',
        '2 particleSystem:testattached',
      ],
    );
    assert.strictEqual(built.effect.root, 'fxList:testblast');
    assert.strictEqual(built.effect.cutoff, undefined);

    const flash = definitionOf(built, 'particleSystem', 'TestFlash');
    const event = flash.modules.find((each) => each.slot === 'Event')!;

    assert.deepStrictEqual(event.fields.find((each) => each.name === 'EventFX')!.references.map((each) => each.target), ['fxList:testsparkle']);
    assert.deepStrictEqual(flash.source, { uri: 'game/fxparticlesystem.ini', path: 'game/fxparticlesystem.ini', startLine: 0, endLine: 20, isReadOnly: true });
    assert.deepStrictEqual(built.snapshots['particleSystem:testslave'], { startLine: 22, lines: SYSTEMS.slice(22, 26) });
  });

  test('nuggets keep file order and kind, modules their slot and kind, and ParticleSysBone names its system by the second value', async () => {
    const built = await build('fxList', 'TestBlast');
    const blast = definitionOf(built, 'fxList', 'TestBlast');
    const flash = definitionOf(built, 'particleSystem', 'TestFlash');
    const sysBone = blast.fields.find((each) => each.name === 'ParticleSysBone')!;

    assert.deepStrictEqual(blast.nuggets.map((each) => `${each.line} ${each.keyword}`), ['2 ParticleSystem', '7 Sound', '10 FXListAtBonePos']);
    assert.deepStrictEqual(flash.modules.map((each) => [each.slot, each.kind, each.isKnown]), [
      ['System', undefined, true],
      ['Color', 'DefaultColor', true],
      ['Update', 'DefaultUpdate', true],
      ['Draw', 'DefaultDraw', true],
      ['Event', 'TerrainCollision', true],
    ]);
    assert.deepStrictEqual(sysBone.references.map(({ name, start, end, target }) => [name, start, end, target]), [
      ['TestBoneSmoke', 28, 41, 'particleSystem:testbonesmoke'],
    ]);
  });

  test('a cycle of lists reads each list once, the name closing the cycle pointing back at the first', async () => {
    const built = await build('fxList', 'TestLoopA');

    assert.deepStrictEqual(built.effect.definitions.map((each) => each.id), ['fxList:testloopa', 'fxList:testloopb']);
    assert.strictEqual(definitionOf(built, 'fxList', 'TestLoopB').nuggets[0].fields.find((each) => each.name === 'FX')!.references[0].target, 'fxList:testloopa');
  });

  test('past the depth cap or the budget, definitions are left out, their names resolved but without a target, and the cutoff says why', async () => {
    const shallow = await build('fxList', 'TestBlast', { depth: 1 });
    const small = await build('fxList', 'TestBlast', { definitions: 2 });
    const flash = definitionOf(shallow, 'particleSystem', 'TestFlash');
    const slave = flash.modules[0].fields.find((each) => each.name === 'SlaveSystem')!.references[0];

    assert.deepStrictEqual([shallow.effect.cutoff, shallow.effect.definitions.length], ['depth', 4]);
    assert.deepStrictEqual([slave.status, slave.target], ['resolved', undefined]);
    assert.deepStrictEqual([small.effect.cutoff, small.effect.definitions.length], ['budget', 2]);
  });

  test('an unwritten field shows its default and no line, a written one its value and line, one the table lacks is kept as text', async () => {
    const lines = ['FXParticleSystem TestOdd', '  System', '    Size = 3 4', '    Wobble = 7', '  End', 'End'];
    const built = await buildComposedEffect({ kind: 'particleSystem', name: 'TestOdd' }, createLookup([toFile('odd.ini', lines)]));
    const fields = built!.effect.definitions[0].modules[0].fields;
    const pick = (name: string) => fields.find((each) => each.name === name)!;

    assert.deepStrictEqual([pick('Size').value, pick('Size').line], ['3 4', 2]);
    assert.deepStrictEqual([pick('Lifetime').value, pick('Lifetime').line, pick('Lifetime').descriptor.defaultValue], [undefined, undefined, '0 0']);
    assert.deepStrictEqual([pick('Wobble').isKnown, pick('Wobble').descriptor.kind, pick('Wobble').value], [false, 'text', '7']);
    assert.ok(isDefaultValue(pick('Lifetime').descriptor, '0'));
    assert.ok(isDefaultValue(pick('Lifetime').descriptor, '0.0 0'));
    assert.ok(!isDefaultValue(pick('Lifetime').descriptor, '0 1'));
  });

  test('a flat ParticleSystem is read for preview with its fields described, and every edit of it is refused', async () => {
    const built = await build('particleSystem', 'TestFlat');
    const flat = built.effect.definitions[0];
    const file = FILES[1];

    assert.strictEqual(flat.form, 'flat');
    assert.deepStrictEqual(flat.fields.map((each) => [each.name, each.isKnown, each.descriptor.kind]), [
      ['Lifetime', true, 'range'],
      ['SlaveSystem', true, 'name'],
    ]);
    assert.ok(built.effect.definitions.some((each) => each.id === 'particleSystem:testslave'));

    const planned = planEffectEdit(
      { lines: [...file.lines], parsed: file.parsed },
      built.snapshots[flat.id],
      { kind: 'setField', definition: flat.id, block: flat.source.startLine, field: 'Lifetime', value: '6 6' },
      isDefined,
    );

    assert.strictEqual(planned.kind, 'refused');
  });

  test('a name that resolves nowhere is marked missing, and the effect goes on without it', async () => {
    const built = await build('fxList', 'TestBlast');
    const sparkle = definitionOf(built, 'fxList', 'TestSparkle');
    const blast = definitionOf(built, 'fxList', 'TestBlast');
    const missing = sparkle.nuggets[0].fields.find((each) => each.name === 'Name')!.references[0];
    const sound = blast.nuggets[1].fields.find((each) => each.name === 'Name')!.references[0];
    const bone = blast.nuggets[2].fields.find((each) => each.name === 'BoneName')!.references[0];

    assert.deepStrictEqual([missing.name, missing.status, missing.target], ['TestMissing', 'missing', undefined]);
    assert.deepStrictEqual([sound.status, bone.status], ['resolved', 'unchecked']);
  });

  test('a definition whose lines changed since they were drawn is refused as stale', async () => {
    const built = await build('fxList', 'TestBlast');
    const changed = [...LISTS];

    changed[4] = '    Count = 3';

    const planned = planEffectEdit(
      { lines: changed, parsed: parseSageIni(changed, schema) },
      built.snapshots['fxList:testblast'],
      { kind: 'setField', definition: 'fxList:testblast', block: 2, field: 'Count', value: '4' },
      isDefined,
    );

    assert.deepStrictEqual(planned, { kind: 'stale' });
  });
});

suite('Composed effect edits', () => {
  test('setting a written field replaces its value, an unwritten one adds its line, the default removes it', async () => {
    const set = await runEdit(LISTS, 'TestBlast', 'fxList', { kind: 'setField', block: 2, field: 'Count', value: '5' });
    const added = await runEdit(LISTS, 'TestBlast', 'fxList', { kind: 'setField', block: 2, field: 'Radius', value: '4 8' });
    const reset = await runEdit(LISTS, 'TestBlast', 'fxList', { kind: 'setField', block: 2, field: 'Count', value: '1' });

    assert.strictEqual(set[4], '    Count = 5');
    assert.deepStrictEqual(added.slice(4, 7), ['    Count = 2', '    Radius = 4 8', '  End']);
    assert.deepStrictEqual(reset.slice(2, 5), ['  ParticleSystem', '    Name = TestFlash', '  End']);
  });

  test('a value the field\'s kind does not take is refused', async () => {
    const file = toFile('edited.ini', SYSTEMS);
    const built = await buildComposedEffect({ kind: 'particleSystem', name: 'TestFlash' }, createLookup([file]));
    const planned = planEffectEdit(
      { lines: [...SYSTEMS], parsed: file.parsed },
      built!.snapshots['particleSystem:testflash'],
      { kind: 'setField', definition: 'particleSystem:testflash', block: 1, field: 'Shader', value: 'GLOWING' },
      isDefined,
    );

    assert.strictEqual(planned.kind, 'refused');
  });

  test('a nugget is added at a position among the nuggets, before the comment of the one it goes before', async () => {
    const lines = await runEdit(LISTS, 'TestBlast', 'fxList', { kind: 'addNugget', nugget: 'lightpulse', index: 1 });

    assert.deepStrictEqual(lines.slice(5, 11), ['  End', '  LightPulse', '    Color = R:255 G:170 B:80', '    Radius = 60', '    IncreaseTime = 0', '    DecreaseTime = 600']);
    assert.deepStrictEqual(lines.slice(11, 13), ['  End', '  ; then the sound']);
  });

  test('a nugget is removed with the comment above it', async () => {
    const lines = await runEdit(LISTS, 'TestBlast', 'fxList', { kind: 'removeNugget', line: 7 });

    assert.deepStrictEqual(lines.slice(5, 8), ['  End', '  FXListAtBonePos', '    FX = TestSparkle']);
  });

  test('a nugget moves to a position among the nuggets, keeping its comment', async () => {
    const lines = await runEdit(LISTS, 'TestBlast', 'fxList', { kind: 'moveNugget', line: 7, index: 0 });

    assert.deepStrictEqual(lines.slice(2, 6), ['  ; then the sound', '  Sound', '    Name = TestBang', '  End']);
    assert.strictEqual(lines.length, LISTS.length);
  });

  test('a module is added after the slots ordered before it, and a second of a slot is refused', async () => {
    const lines = await runEdit(SYSTEMS, 'TestFlash', 'particleSystem', { kind: 'addModule', slot: 'Alpha' });

    assert.deepStrictEqual(lines.slice(9, 12), ['  End', '  Alpha = DefaultAlpha', '  End']);

    const file = toFile('edited.ini', SYSTEMS);
    const built = await buildComposedEffect({ kind: 'particleSystem', name: 'TestFlash' }, createLookup([file]));

    assert.strictEqual(
      planEffectEdit({ lines: [...SYSTEMS], parsed: file.parsed }, built!.snapshots['particleSystem:testflash'], {
        kind: 'addModule',
        definition: 'particleSystem:testflash',
        slot: 'Color',
      }, isDefined).kind,
      'refused',
    );
  });

  test('a module of another kind keeps the fields the new kind has and drops the rest', async () => {
    const lines = await runEdit(SYSTEMS, 'TestFlash', 'particleSystem', { kind: 'changeModuleKind', line: 10, moduleKind: 'RenderObjectUpdate' });

    assert.deepStrictEqual(lines.slice(10, 13), ['  Update = RenderObjectUpdate', '    AngleZ = 0 1', '  End']);
  });

  test('a module is removed', async () => {
    const lines = await runEdit(SYSTEMS, 'TestFlash', 'particleSystem', { kind: 'removeModule', line: 15 });

    assert.deepStrictEqual(lines.slice(14, 16), ['  End', '  Event = TerrainCollision']);
  });

  test('colour keys are added and removed as one edit, renumbered', async () => {
    const added = await runEdit(SYSTEMS, 'TestFlash', 'particleSystem', {
      kind: 'setKeys',
      keyKind: 'Color',
      keys: [{ rgb: [255, 255, 255], frame: 0 }, { rgb: [255, 0, 0], frame: 5 }, { rgb: [0, 0, 0], frame: 10 }],
    });
    const removed = await runEdit(SYSTEMS, 'TestFlash', 'particleSystem', { kind: 'setKeys', keyKind: 'Color', keys: [{ rgb: [0, 0, 0], frame: 10 }] });
    const alpha = await runEdit(SYSTEMS, 'TestFlash', 'particleSystem', { kind: 'setKeys', keyKind: 'Alpha', keys: [{ min: 1, max: 1, frame: 0 }] });

    assert.deepStrictEqual(blockOf(added, '  Color = DefaultColor').slice(1, 4), ['    Color1 = R:255 G:255 B:255 0', '    Color2 = R:255 G:0 B:0 5', '    Color3 = R:0 G:0 B:0 10']);
    assert.deepStrictEqual(blockOf(removed, '  Color = DefaultColor'), ['  Color = DefaultColor', '    Color1 = R:0 G:0 B:0 10', '  End']);
    assert.ok(alpha.includes('    Alpha1 = 1.00 1.00 0'));
  });

  test('a reference is pointed at another definition of its kind; a name not defined is refused', async () => {
    const lines = await runEdit(LISTS, 'TestBlast', 'fxList', { kind: 'setReference', block: 2, field: 'Name', name: 'TestSlave' });
    const sysBone = await runEdit(LISTS, 'TestBlast', 'fxList', { kind: 'setReference', block: 0, field: 'ParticleSysBone', name: 'TestSlave' });
    const file = toFile('edited.ini', LISTS);
    const built = await buildComposedEffect({ kind: 'fxList', name: 'TestBlast' }, createLookup([file]));

    assert.strictEqual(lines[3], '    Name = TestSlave');
    assert.strictEqual(sysBone[1], '  ParticleSysBone = B_SMOKE TestSlave FollowBone:Yes');
    assert.strictEqual(
      planEffectEdit({ lines: [...LISTS], parsed: file.parsed }, built!.snapshots['fxList:testblast'], {
        kind: 'setReference',
        definition: 'fxList:testblast',
        block: 2,
        field: 'Name',
        name: 'TestMissing',
      }, isDefined).kind,
      'refused',
    );
  });

  test('a new system is written from a template and wired in as a new nugget or into a field', async () => {
    const template = writeEffectTemplate('particleSystem', 'TestNew', 0);
    const plain = writeEffectTemplate('fxList', 'TestNewList');
    const file = toFile('edited.ini', LISTS);
    const built = await buildComposedEffect({ kind: 'fxList', name: 'TestBlast' }, createLookup([file]));
    const wire = (place: EffectWire, kind: EffectDefinitionKind) => {
      const planned = planEffectWire({ lines: [...LISTS], parsed: file.parsed }, built!.snapshots['fxList:testblast'], place, 'TestNew', kind);

      assert.strictEqual(planned.kind, 'edit', JSON.stringify(planned));
      return planned.kind === 'edit' ? planned.edit : undefined;
    };

    assert.strictEqual(template[0], 'FXParticleSystem TestNew');
    assert.strictEqual(template[template.length - 1], 'End');
    assert.ok(template.some((line) => /^\s+ParticleName = \w+\.tga$/.test(line)), 'the texture tab stop is written as its default');
    assert.ok(parseSageIni(template, schema).blocks[0].isClosed);
    assert.deepStrictEqual(plain, ['FXList TestNewList', 'End']);
    assert.deepStrictEqual(wire({ kind: 'nugget', index: 3 }, 'particleSystem'), { line: 14, remove: 0, insert: ['  ParticleSystem', '    Name = TestNew', '  End'] });
    assert.deepStrictEqual(wire({ kind: 'nugget', index: 0 }, 'fxList')?.insert, ['  FXListAtBonePos', '    FX = TestNew', '  End']);

    const systems = toFile('systems.ini', SYSTEMS);
    const slave = await buildComposedEffect({ kind: 'particleSystem', name: 'TestSlave' }, createLookup([systems]));
    const field = planEffectWire({ lines: [...SYSTEMS], parsed: systems.parsed }, slave!.snapshots['particleSystem:testslave'], { kind: 'field', block: 23, field: 'SlaveSystem' }, 'TestNew', 'particleSystem');

    assert.deepStrictEqual(field, { kind: 'edit', edit: { line: 24, remove: 0, insert: ['    SlaveSystem = TestNew'] } });
  });

  test('making a reference unique writes the copy\'s name over the one name, leaving the rest of the line', async () => {
    const file = toFile('edited.ini', LISTS);
    const built = await buildComposedEffect({ kind: 'fxList', name: 'TestBlast' }, createLookup([file]));
    const planned = planEffectWire(
      { lines: [...LISTS], parsed: file.parsed },
      built!.snapshots['fxList:testblast'],
      { kind: 'field', block: 10, field: 'FX', line: 11 },
      'Mod_TestSparkle',
      'fxList',
    );
    const wrongKind = planEffectWire({ lines: [...LISTS], parsed: file.parsed }, built!.snapshots['fxList:testblast'], { kind: 'field', block: 10, field: 'FX' }, 'X', 'particleSystem');

    assert.deepStrictEqual(planned, { kind: 'edit', edit: { line: 11, remove: 1, insert: ['    FX = Mod_TestSparkle'] } });
    assert.strictEqual(wrongKind.kind, 'refused');
  });

  test('several line edits merge into the one edit they make together', () => {
    const lines = ['a', 'b', 'c', 'd'];
    const merged = mergeLineEdits(lines, [{ line: 1, remove: 1, insert: ['B', 'B2'] }, { line: 3, remove: 1, insert: [] }]);

    assert.deepStrictEqual(merged, { line: 1, remove: 3, insert: ['B', 'B2', 'c'] });
  });
});
