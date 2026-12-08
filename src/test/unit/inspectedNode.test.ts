import * as assert from 'assert';
import { buildObjectGraph } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphPlace, ObjectGraph, ResolvedDefinition } from '../../game/objects/objectGraph';
import { NO_FACTS } from '../../game/objects/objectFacts';
import { readInspectedNode } from '../../game/objects/inspectedNode';
import type { InspectedField, InspectedSection } from '../../game/objects/inspectedNode';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const CHILD = `ChildObject SynthChild SynthUnit
  Side = Elves
  Body = ActiveBody ModuleTag_Body
    MaxHealth = 300
  End
  WeaponSet
    Conditions = None
    Weapon = PRIMARY SynthSword
  End
End
`;

const LIBRARY = `Object SynthUnit
  Side = Men
  VisionRange = 100
  BuildCost = 300
End
Weapon SynthSword
  AttackRange = 20
  DamageNugget
    Damage = 60
    DamageType = SLASH
  End
End
`;

const read = (text: string) => {
  const lines = text.split('\n');

  return { lines, parsed: parseSageIni(lines, schema) };
};

const place = (path: string, line: number, isReadOnly: boolean): GraphPlace => ({ uri: `file:///${path}`, line, kind: 'looseFile', path, isReadOnly });

const build = async (): Promise<ObjectGraph> => {
  const library = read(LIBRARY);
  const resolve = (namespace: string, name: string): Promise<ResolvedDefinition | undefined> => {
    const block = library.parsed.blocks.find(
      (each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name?.toLowerCase() === name.toLowerCase(),
    );

    return Promise.resolve(block && { name, keyword: block.keyword, place: place('game.ini', block.startLine, true), ...library });
  };
  const built = (await buildObjectGraph({
    schema,
    ...read(CHILD),
    line: 0,
    place: place('unit.ini', 0, false),
    resolveMacro: () => undefined,
    resolve,
    expanded: new Set(),
  })) as BuiltObjectGraph;

  return built.graph;
};

const describeField = ({ row, value, description }: InspectedField) =>
  `${row.keyword} = ${row.value.trim()} (${value.origin === 'inherited' ? `from ${value.owner}` : 'own'}${value.isReadOnly ? ', locked' : ''})${description ? `: ${description}` : ''}`;

const describeSections = (sections: readonly InspectedSection[]): string[] =>
  sections.flatMap(({ section, fields, sections: inner }) => [`${section.keyword}: ${fields.map(describeField).join('; ')}`, ...describeSections(inner)]);

suite('Inspected node', () => {
  test('the object lists every field it writes, described, then the top fields only its parent writes', async () => {
    const graph = await build();
    const inspected = readInspectedNode(graph.nodes[0], graph, NO_FACTS, () => [{ name: 'side', description: 'one of Men, Elves and 2 more' }]);
    const weaponSet = graph.nodes.find((node) => node.kind === 'module' && node.keyword === 'WeaponSet')!;

    assert.deepStrictEqual(
      [
        inspected.fields.filter((field) => !field.row.isHeader).map(describeField),
        inspected.inherited.map(describeField),
        readInspectedNode(weaponSet, graph, NO_FACTS, () => undefined).fields.map(describeField),
      ],
      [
        ['Side = Elves (own): one of Men, Elves and 2 more'],
        ['VisionRange = 100 (from SynthUnit, locked)', 'BuildCost = 300 (from SynthUnit, locked)'],
        ['Conditions = None (own)', 'Weapon = PRIMARY SynthSword (own)'],
      ],
    );
  });

  test("a definition lists its fields and the blocks inside it, each field locked in the game's files", async () => {
    const graph = await build();
    const sword = graph.nodes.find((node) => node.title === 'SynthSword')!;
    const inspected = readInspectedNode(sword, graph, NO_FACTS, () => undefined);

    assert.deepStrictEqual(
      [inspected.fields.map(describeField), describeSections(inspected.sections), inspected.inherited],
      [['AttackRange = 20 (own, locked)'], ['DamageNugget: Damage = 60 (own, locked); DamageType = SLASH (own, locked)'], []],
    );
  });
});
