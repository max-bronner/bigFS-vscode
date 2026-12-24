import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { buildComposedEffect } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect, ComposedEffect, EffectFile, EffectLookup } from '../../game/fx/composedEffect';
import { planEffectEdit, planEffectWire, readEffectAction } from '../../game/fx/composedEffectEdits';
import type { EffectAction, EffectContentAction } from '../../game/fx/composedEffectEdits';
import { buildEffectNodes, findSelectedNode, getNodeSelection } from '../../webview/fxEditor/buildEffectNodes';
import type { EffectNode, EffectPort } from '../../webview/fxEditor/buildEffectNodes';
import { layoutEffectNodes } from '../../webview/fxEditor/layoutEffectNodes';
import { planNamePick, planWireDrop } from '../../webview/fxEditor/planWireDrop';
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
  '  ParticleSystem',
  '    Name = TestMissing',
  '  End',
  '  FXListAtBonePos',
  '    FX = TestPart',
  '  End',
  '  ViewShake',
  '  End',
  'End',
  '',
  'FXList TestPart',
  '  ParticleSystem',
  '    Name = TestFire',
  '  End',
  '  ParticleSystem',
  '    Name = TestSmoke',
  '  End',
  'End',
  '',
  'FXParticleSystem TestFire',
  '  System',
  '    ParticleName = EXFire.tga',
  '    Shader = ALPHA',
  '    SlaveSystem = TestSmoke',
  '  End',
  '  Color = DefaultColor',
  '    Color1 = R:255 G:128 B:0 0',
  '    Color2 = R:40 G:40 B:40 30',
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

const buildBuilt = async (): Promise<BuiltComposedEffect> => {
  const built = await buildComposedEffect({ kind: 'fxList', name: 'TestRoot' }, lookup);

  assert.ok(built);
  return built;
};

const buildEffect = async (): Promise<ComposedEffect> => (await buildBuilt()).effect;

const findPort = (nodes: readonly EffectNode[], id: string): EffectPort => {
  const port = nodes.flatMap((node) => [...node.rows.flatMap((row) => row.port ?? []), ...node.ports]).find((each) => each.id === id);

  assert.ok(port, `no port ${id}`);
  return port;
};

const writeAction = async (action: EffectAction): Promise<string[]> => {
  const { snapshots } = await buildBuilt();
  const read = readEffectAction(JSON.parse(JSON.stringify(action)));

  assert.ok(read, 'the page action is refused');

  const isDefined = (_: unknown, name: string) => ['testroot', 'testpart', 'testfire', 'testsmoke'].includes(name.toLowerCase());
  const planning = { lines: [...LINES], parsed: file.parsed };
  const planned =
    read.kind === 'createDefinition'
      ? planEffectWire(planning, snapshots[read.definition!], read.wire!, 'TestNew', read.definitionKind)
      : planEffectEdit(planning, snapshots[read.definition], read as EffectContentAction, isDefined);

  assert.strictEqual(planned.kind, 'edit', JSON.stringify(planned));

  const lines = [...LINES];

  if (planned.kind === 'edit') {
    lines.splice(planned.edit.line, planned.edit.remove, ...planned.edit.insert);
  }
  return lines;
};

const findNode = (nodes: readonly EffectNode[], id: string): EffectNode => {
  const node = nodes.find((each) => each.id === id);

  assert.ok(node, `no node ${id}`);
  return node;
};

suite('FX editor nodes', () => {
  test('one node per definition, a shared one once, a leaf per sound and a dashed stub per missing name', async () => {
    const { nodes, wires } = buildEffectNodes(await buildEffect());

    assert.deepStrictEqual(
      nodes.map((node) => `${node.kind} ${node.label}`),
      ['fxList TestRoot', 'fxList TestPart', 'particleSystem TestFire', 'particleSystem TestSmoke', 'sound TestBang', 'stub TestMissing'],
    );
    assert.deepStrictEqual(findNode(nodes, 'stub:particleSystem:testmissing').stub, { references: 'particleSystem', reason: 'missing' });
    assert.strictEqual(wires.filter((wire) => wire.to === 'fxList:testpart').length, 2);
    assert.deepStrictEqual(
      wires.filter((wire) => wire.to === 'particleSystem:testsmoke').map((wire) => wire.from),
      ['fxList:testpart', 'particleSystem:testfire'],
    );
    assert.deepStrictEqual(
      wires.filter((wire) => wire.isMissing).map((wire) => wire.to),
      ['stub:particleSystem:testmissing'],
    );
  });

  test('an FXList node lists its nuggets in file order, a port on each that names something', async () => {
    const root = findNode(buildEffectNodes(await buildEffect()).nodes, 'fxList:testroot');

    assert.deepStrictEqual(
      root.rows.map((row) => [row.nuggetIndex, row.keyword, row.port?.field, row.port?.references, row.port?.name]),
      [
        [0, 'FXListAtBonePos', 'FX', 'fxList', 'TestPart'],
        [1, 'Sound', 'Name', 'audioEvent', 'TestBang'],
        [2, 'ParticleSystem', 'Name', 'particleSystem', 'TestMissing'],
        [3, 'FXListAtBonePos', 'FX', 'fxList', 'TestPart'],
        [4, 'ViewShake', undefined, undefined, undefined],
      ],
    );
    assert.deepStrictEqual(root.rows.map((row) => row.block), [1, 4, 7, 10, 13]);
  });

  test('a system node shows its texture and shader and has its chaining fields as ports, a free one unwired', async () => {
    const fire = findNode(buildEffectNodes(await buildEffect()).nodes, 'particleSystem:testfire');

    assert.strictEqual(fire.texture, 'EXFire.tga');
    assert.strictEqual(fire.shader, 'ALPHA');
    assert.deepStrictEqual(fire.textureField, { block: 27, field: 'ParticleName', line: 28 });
    assert.deepStrictEqual(
      fire.ports.map((port) => [port.field, port.name, port.target, port.place.block]),
      [
        ['SlaveSystem', 'TestSmoke', 'particleSystem:testsmoke', 27],
        ['PerParticleAttachedSystem', undefined, undefined, 27],
      ],
    );
    assert.strictEqual(findNode(buildEffectNodes(await buildEffect()).nodes, 'particleSystem:testsmoke').shader, 'ADDITIVE');
  });

  test('the layout runs left to right by depth, each column in the order its nodes are first reached', async () => {
    const graph = buildEffectNodes(await buildEffect());
    const sizes = new Map(graph.nodes.map((node) => [node.id, { width: 100, height: 50 }]));
    const at = layoutEffectNodes(graph, sizes);
    const column = (id: string) => at.get(id)!.x;

    assert.strictEqual(column('fxList:testroot'), 0);
    assert.ok(column('fxList:testpart') > 0);
    assert.strictEqual(column('sound:testbang'), column('fxList:testpart'));
    assert.strictEqual(column('stub:particleSystem:testmissing'), column('fxList:testpart'));
    assert.ok(column('particleSystem:testfire') > column('fxList:testpart'));
    assert.strictEqual(column('particleSystem:testsmoke'), column('particleSystem:testfire'));
    const middle = ['fxList:testpart', 'sound:testbang', 'stub:particleSystem:testmissing'].map((id) => at.get(id)!.y);

    assert.ok(middle[0] < middle[1] && middle[1] < middle[2] && middle[1] - middle[0] >= 50, middle.join(' '));
  });

  test('the layout ends at a cycle and puts a node no wire reaches in a last column', () => {
    const at = layoutEffectNodes({
      root: 'a',
      nodes: ['a', 'b', 'c'].map((id) => ({ id, kind: 'fxList', label: id, isReadOnly: false, isEditable: true, rows: [], ports: [] })),
      wires: [
        { id: 'a>b', from: 'a', to: 'b', isMissing: false },
        { id: 'b>a', from: 'b', to: 'a', isMissing: false },
      ],
    });

    assert.deepStrictEqual([at.get('a')!.x < at.get('b')!.x, at.get('b')!.x < at.get('c')!.x], [true, true]);
  });

  test('a press on a node selects its definition, on a leaf or stub the nugget naming it, on the empty plane nothing', async () => {
    const graph = buildEffectNodes(await buildEffect());

    assert.deepStrictEqual(getNodeSelection(graph, 'particleSystem:testfire'), { definition: 'particleSystem:testfire' });
    assert.deepStrictEqual(getNodeSelection(graph, 'sound:testbang'), { definition: 'fxList:testroot', block: 4 });
    assert.deepStrictEqual(getNodeSelection(graph, 'stub:particleSystem:testmissing'), { definition: 'fxList:testroot', block: 7 });
    assert.strictEqual(getNodeSelection(graph, 'sound:nothing'), undefined);
  });

  test('the plane marks the node of the page\'s selection, whatever block is selected in it, and none for a name it lacks', async () => {
    const graph = buildEffectNodes(await buildEffect());

    assert.strictEqual(findSelectedNode(graph, { definition: 'fxList:testpart', block: 18 }), 'fxList:testpart');
    assert.strictEqual(findSelectedNode(graph, { definition: 'particleSystem:gone' }), undefined);
    assert.strictEqual(findSelectedNode(graph, undefined), undefined);
  });

  suite('wire drops written', () => {
    test('a port dropped on a system names it, the line rewritten', async () => {
      const { nodes } = buildEffectNodes(await buildEffect());
      const outcome = planWireDrop(findPort(nodes, 'fxList:testroot@7:name:8'), findNode(nodes, 'particleSystem:testfire'));

      assert.ok(outcome.kind === 'edit');
      assert.strictEqual((await writeAction(outcome.action))[8], '    Name = TestFire');
    });

    test('a sound port dropped on a sound writes the name', async () => {
      const { nodes } = buildEffectNodes(await buildEffect());
      const sound: EffectNode = { id: 'sound:testboom', kind: 'sound', label: 'TestBoom', isReadOnly: false, isEditable: false, rows: [], ports: [] };
      const outcome = planWireDrop(findPort(nodes, 'fxList:testroot@4:name:5'), sound);

      assert.ok(outcome.kind === 'edit');
      assert.strictEqual((await writeAction(outcome.action))[5], '    Name = TestBoom');
    });

    test('a free port given an existing name adds its line', async () => {
      const { nodes } = buildEffectNodes(await buildEffect());
      const action = planNamePick(findPort(nodes, 'particleSystem:testfire@27:perparticleattachedsystem:'), 'TestSmoke');

      assert.ok(action);
      assert.ok((await writeAction(action)).slice(27, 34).includes('    PerParticleAttachedSystem = TestSmoke'));
    });

    test('a new system from the menu is named in the port, and Unwire removes the line', async () => {
      const { nodes } = buildEffectNodes(await buildEffect());
      const outcome = planWireDrop(findPort(nodes, 'particleSystem:testfire@27:slavesystem:30'), undefined);

      assert.ok(outcome.kind === 'choose');

      const [template] = outcome.choices;
      const unwire = outcome.choices[outcome.choices.length - 1];

      assert.ok(template.kind === 'edit' && unwire.kind === 'edit');
      assert.strictEqual((await writeAction(template.action))[30], '    SlaveSystem = TestNew');
      assert.ok(!(await writeAction(unwire.action)).some((line) => line.includes('SlaveSystem')));
    });
  });

  suite('wire drops', () => {
    const slave: EffectPort = {
      id: 'particleSystem:testfire@27:slavesystem:30',
      definition: 'particleSystem:testfire',
      definitionName: 'TestFire',
      place: { block: 27, field: 'SlaveSystem', line: 30 },
      references: 'particleSystem',
      field: 'SlaveSystem',
      name: 'TestSmoke',
      target: 'particleSystem:testsmoke',
      isEditable: true,
    };
    const node = (kind: EffectNode['kind'], label: string): EffectNode => ({ id: `${kind}:${label}`, kind, label, isReadOnly: false, isEditable: true, rows: [], ports: [] });

    test('onto a node of the kind the port names sets the reference; onto the one it names does nothing', () => {
      assert.deepStrictEqual(planWireDrop(slave, node('particleSystem', 'TestFire')), {
        kind: 'edit',
        action: { kind: 'setReference', definition: 'particleSystem:testfire', name: 'TestFire', block: 27, field: 'SlaveSystem', line: 30 },
      });
      assert.deepStrictEqual(planWireDrop(slave, node('particleSystem', 'testsmoke')), { kind: 'none' });
    });

    test('onto a node of another kind is refused, and a sound port writes the sound as a field', () => {
      assert.strictEqual(planWireDrop(slave, node('fxList', 'TestPart')).kind, 'refused');
      assert.deepStrictEqual(planNamePick({ ...slave, references: 'audioEvent', field: 'Name', place: { block: 4, field: 'Name', line: 5 }, definition: 'fxList:testroot' }, 'Boom'), {
        kind: 'setField',
        definition: 'fxList:testroot',
        value: 'Boom',
        block: 4,
        field: 'Name',
        line: 5,
      });
    });

    test('into empty space offers a system per template wired into the port, an existing name and unwiring', () => {
      const outcome = planWireDrop(slave, undefined);

      assert.ok(outcome.kind === 'choose');

      const [first] = outcome.choices;

      assert.deepStrictEqual(first.kind === 'edit' && first.action, {
        kind: 'createDefinition',
        definitionKind: 'particleSystem',
        template: 0,
        definition: 'particleSystem:testfire',
        wire: { kind: 'field', block: 27, field: 'SlaveSystem', line: 30 },
      });
      assert.deepStrictEqual(outcome.choices.slice(-2).map((choice) => (choice.kind === 'edit' ? choice.action : choice.references)), [
        'particleSystem',
        { kind: 'setField', definition: 'particleSystem:testfire', block: 27, field: 'SlaveSystem', line: 30 },
      ]);
    });

    test('onto a stub of the kind the port names says why it cannot be named', () => {
      const stub = (reason: 'missing' | 'cutoff'): EffectNode => ({ ...node('stub', 'TestGone'), stub: { references: 'particleSystem', reason } });
      const missing = planWireDrop(slave, stub('missing'));
      const cutoff = planWireDrop(slave, stub('cutoff'));

      assert.ok(missing.kind === 'refused' && /not defined/.test(missing.reason), JSON.stringify(missing));
      assert.ok(cutoff.kind === 'refused' && /past what the editor follows/.test(cutoff.reason), JSON.stringify(cutoff));
      assert.ok(/names/.test((planWireDrop(slave, { ...stub('missing'), stub: { references: 'fxList', reason: 'missing' } }) as { reason: string }).reason));
    });

    test('a free port offers no unwiring, and a flat system refuses every drop', () => {
      const free = planWireDrop({ ...slave, name: undefined, target: undefined }, undefined);

      assert.ok(free.kind === 'choose' && free.choices[free.choices.length - 1].kind === 'pickName');
      const flat = planWireDrop({ ...slave, isEditable: false }, node('particleSystem', 'TestFire'));

      assert.ok(flat.kind === 'refused' && /^TestFire .*flat form/.test(flat.reason), JSON.stringify(flat));
    });
  });
});
