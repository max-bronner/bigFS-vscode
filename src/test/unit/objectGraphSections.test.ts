import * as assert from 'assert';
import { buildObjectGraph, listAddableFields, listNodeSections, toFieldInput } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphFile, GraphNode, GraphPlace, ObjectGraphSource, ResolvedDefinition } from '../../game/objects/objectGraph';
import { planObjectGraphAction } from '../../game/objects/objectGraphEdits';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import { measureGraphNode } from '../../game/objects/objectGraphLayout';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const UNIT = `Object TestUnit
  Draw = W3DScriptedModelDraw ModuleTag_Draw
    ModelConditionState = DAMAGED
      Model = TU_D
    End
    ; the default look
    DefaultModelConditionState
      Model = TU_SKN
    End
    AnimationState = MOVING
      Animation = Walk
        AnimationName = TU_WLKA
      End
    End
  End
  WeaponSet
    Weapon = PRIMARY TestSword
  End
  ReplaceModule ModuleTag_Old
    Behavior = SlowDeathBehavior ModuleTag_New
      DeathTypes = ALL
    End
  End
End
`;

const LIBRARY = `Weapon TestSword
  ProjectileNugget
    WarheadTemplateName = TestSword
  End
  ; the swing
  DamageNugget
    Damage = 40
    DamageType = SLASH
  End
End
`;

const place = (path: string, line = 0): GraphPlace => ({ uri: `file:///${path}`, line, kind: 'looseFile', path, isReadOnly: false });

const read = (text: string) => {
  const lines = text.split('\n');

  return { lines, parsed: parseSageIni(lines, schema) };
};

const unit = read(UNIT);
const library = read(LIBRARY);

const resolve = (namespace: string, name: string): Promise<ResolvedDefinition | undefined> => {
  const block = library.parsed.blocks.find(
    (each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name?.toLowerCase() === name.toLowerCase(),
  );

  return Promise.resolve(block && { name, keyword: block.keyword, place: place('library.ini', block.startLine), ...library });
};

const resolveFile = (file: GraphFile) =>
  Promise.resolve(file.candidates.includes('tu_skn.w3d') ? { ...place(`art/${file.candidates[0]}`), isReadOnly: true } : undefined);

const build = (source: Partial<ObjectGraphSource> = {}) =>
  buildObjectGraph({
    schema,
    ...unit,
    line: 0,
    place: place('unit.ini'),
    resolveMacro: () => undefined,
    resolve,
    resolveFile,
    expanded: new Set(),
    ...source,
  }) as Promise<BuiltObjectGraph>;

const findNode = (built: BuiltObjectGraph, id: string) => built.graph.nodes.find((node) => node.id === id)!;

const findSection = (node: GraphNode, keyword: string) =>
  listNodeSections(node).find((section) => section.keyword.toLowerCase() === keyword.toLowerCase())!;

const plan = (built: BuiltObjectGraph, action: ObjectGraphAction) =>
  planObjectGraphAction(built, action, {
    schema,
    open: (graphPlace) => Promise.resolve(graphPlace.path === 'unit.ini' ? unit : library),
    isDefined: () => true,
    resolveMacro: () => undefined,
    listInheritedTags: () => Promise.resolve([]),
  });

const planText = async (built: BuiltObjectGraph, action: ObjectGraphAction) => {
  const result = await plan(built, action);

  if (typeof result === 'string') {
    return result;
  }
  return result.planned.kind === 'edit' ? result.planned.edit : result.planned.kind === 'refused' ? result.planned.reason : 'stale';
};

suite('Object graph sections', () => {
  test('a field of a nested block is a row of its section and is set on its own line, in a module and in a definition', async () => {
    const built = await build();
    const draw = findNode(built, 'module:tag:moduletag_draw');
    const nugget = findSection(findNode(built, 'def:weapon:testsword'), 'DamageNugget');
    const model = findSection(draw, 'DefaultModelConditionState').rows[0];

    assert.deepStrictEqual(
      [
        await planText(built, { kind: 'object', action: { kind: 'setField', line: model.line, value: 'TU_NEW' } }),
        await planText(built, { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'setField', line: nugget.rows[0].line, value: '55' } }),
      ],
      [
        { line: 7, remove: 1, insert: ['      Model = TU_NEW'] },
        { line: 6, remove: 1, insert: ['    Damage = 55'] },
      ],
    );
  });

  test('a nested block is added where the schema offers it, after the last of its keyword, and removed with the comment above it', async () => {
    const built = await build();
    const draw = findNode(built, 'module:tag:moduletag_draw');
    const nugget = findSection(findNode(built, 'def:weapon:testsword'), 'DamageNugget');

    assert.deepStrictEqual(
      [
        await planText(built, { kind: 'object', action: { kind: 'addNestedBlock', block: draw.place!.line, keyword: 'ModelConditionState', value: 'MOVING' } }),
        await planText(built, { kind: 'object', action: { kind: 'addNestedBlock', block: draw.place!.line, keyword: 'DamageNugget' } }),
        await planText(built, { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'removeNestedBlock', line: nugget.line } }),
        await planText(built, { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'addNestedBlock', block: 0, keyword: 'DamageNugget' } }),
      ],
      [
        { line: 5, remove: 0, insert: ['    ModelConditionState = MOVING', '    End'] },
        'The schema does not offer that block here',
        { line: 4, remove: 5, insert: [] },
        { line: 9, remove: 0, insert: ['  DamageNugget', '  End'] },
      ],
    );
  });

  test("a weapon sums up its first nugget that takes a Damage and a draw module its default state's model, both open and editable", async () => {
    const built = await build();
    const weapon = findNode(built, 'def:weapon:testsword');
    const draw = findNode(built, 'module:tag:moduletag_draw');
    const [damage] = weapon.summaries;
    const [model] = draw.summaries;

    assert.deepStrictEqual(
      [
        damage.label,
        damage.fields.map((field) => [field.keyword, field.row?.value]),
        model.label,
        model.fields.map((field) => [field.keyword, field.row?.value]),
        listNodeSections(draw).map((section) => [section.keyword, section.isOpenByDefault]),
        await planText(built, { kind: 'field', node: weapon.id, action: { kind: 'addField', block: damage.block, keyword: 'Radius', value: '10' } }),
      ],
      [
        'Damage',
        [['Damage', '40'], ['Radius', undefined], ['DamageType', 'SLASH']],
        'Model',
        [['Model', 'TU_SKN']],
        [['ModelConditionState', false], ['DefaultModelConditionState', true], ['AnimationState', false], ['Animation', false]],
        { line: 8, remove: 0, insert: ['    Radius = 10'] },
      ],
    );
  });

  test('a module in a ReplaceModule is the node, noting the wrapper, and removing it removes the wrapper', async () => {
    const built = await build();
    const node = findNode(built, 'module:tag:moduletag_new');

    assert.deepStrictEqual(
      [
        [node.title, node.keyword, node.wrapper, node.rows.map((row) => row.keyword)],
        built.graph.nodes[0].slots.map((slot) => slot.keyword),
        await planText(built, { kind: 'object', action: { kind: 'removeBlock', line: node.wrapper!.line } }),
        await planText(built, { kind: 'object', action: { kind: 'addField', block: node.place!.line, keyword: 'ProbeLength', value: '1' } }),
      ],
      [
        ['SlowDeathBehavior', 'Behavior', { keyword: 'ReplaceModule', name: 'ModuleTag_Old', line: 18 }, ['DeathTypes']],
        ['Draw', 'WeaponSet', 'Behavior'],
        { line: 18, remove: 5, insert: [] },
        'The schema does not offer that field here',
      ],
    );
  });

  test('sections stop at the depth cap, which counts what is deeper and offers nothing to add there', async () => {
    const built = await build({ maxSectionDepth: 1 });
    const state = findSection(findNode(built, 'module:tag:moduletag_draw'), 'AnimationState');

    assert.deepStrictEqual(
      [
        [state.sections.length, state.nestedCount, state.addableBlocks],
        await planText(built, { kind: 'object', action: { kind: 'addNestedBlock', block: state.line, keyword: 'Animation' } }),
        findSection(findNode(await build(), 'module:tag:moduletag_draw'), 'AnimationState').sections.map((section) => section.name),
      ],
      [[0, 1, []], 'The schema does not offer that block here', ['Walk']],
    );
  });

  test("the default state's model is a file leaf where the game reads it; a closed state's waits for +, and a file nowhere is missing", async () => {
    const built = await build();
    const draw = findNode(built, 'module:tag:moduletag_draw');
    const [open, closed] = ['DefaultModelConditionState', 'ModelConditionState'].map((keyword) => findSection(draw, keyword).rows[0].ports[0]);
    const expanded = await build({ expanded: new Set([closed.targetKey]) });
    const missing = findNode(expanded, findGraphTarget(expanded, closed.id)!);

    assert.deepStrictEqual(
      [
        [open.file, open.target, findNode(built, open.target!).place?.path, findNode(built, open.target!).kind],
        closed.target,
        [missing.kind, missing.title],
      ],
      [
        [{ kind: 'model', candidates: ['tu_skn.w3d'] }, 'file:model:tu_skn.w3d', 'art/tu_skn.w3d', 'file'],
        undefined,
        ['missing', 'TU_D'],
      ],
    );
  });

  test('enum values and the fields a block may add are sent once, in tables of the graph, not with every row and section', async () => {
    const built = await build();
    const nugget = findSection(findNode(built, 'def:weapon:testsword'), 'DamageNugget');
    const damageType = nugget.rows.find((row) => row.keyword === 'DamageType')!;
    const sections = built.graph.nodes.flatMap(listNodeSections);

    assert.deepStrictEqual(
      [
        damageType.input,
        toFieldInput(damageType, built.graph.inputValues).kind,
        toFieldInput(damageType, built.graph.inputValues).kind === 'enum' &&
          (toFieldInput(damageType, built.graph.inputValues) as { values: string[] }).values.includes('SLASH'),
        listAddableFields(built.graph, nugget).includes('Radius'),
        sections.some((section) => 'addableFields' in section),
      ],
      [{ kind: 'enum' }, 'enum', true, true, false],
    );
  });

  test("a section's file leaves load as the user left it open or closed, not as it starts", async () => {
    const draw = findNode(await build(), 'module:tag:moduletag_draw');
    const [open, closed] = ['DefaultModelConditionState', 'ModelConditionState'].map((keyword) => findSection(draw, keyword));
    const built = await build({ sections: { [open.id]: false, [closed.id]: true } });
    const ports = ['DefaultModelConditionState', 'ModelConditionState'].map(
      (keyword) => findSection(findNode(built, draw.id), keyword).rows[0].ports[0],
    );

    assert.deepStrictEqual(
      ports.map((port) => port.target),
      [undefined, 'missing:model:tu_d'],
    );
  });

  test("a port in a section has a row of its own on the node's card, which its wire leaves from", async () => {
    const built = await build();
    const draw = findNode(built, 'module:tag:moduletag_draw');
    const port = findSection(draw, 'ModelConditionState').rows[0].ports[0];
    const measure = measureGraphNode(draw, false);
    const row = measure.rows.find((each) => each.port === port)!;

    assert.strictEqual(measure.ports[port.id], row.top + row.height / 2);
  });
});

const findGraphTarget = (built: BuiltObjectGraph, portId: string) =>
  built.graph.wires.find((wire) => wire.from === portId)?.to;
