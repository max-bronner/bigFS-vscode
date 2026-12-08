import * as assert from 'assert';
import { buildObjectGraph } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphPlace, ObjectGraph, ResolvedDefinition } from '../../game/objects/objectGraph';
import { NO_FACTS } from '../../game/objects/objectFacts';
import { describeNodeSummary } from '../../game/objects/nodeSummary';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const UNIT = `Object SynthUnit
  Side = Men
  Body = ActiveBody ModuleTag_Body
    MaxHealth = 2400
  End
  ArmorSet
    Conditions = None
    Armor = SynthArmor
  End
  LocomotorSet
    Locomotor = SynthLocomotor
    Condition = SET_NORMAL
    Speed = 50
  End
  WeaponSet
    Conditions = None
    Weapon = PRIMARY SynthSword
  End
  Behavior = FXListDie ModuleTag_DieFX
    DeathFX = SynthFX
  End
End
`;

const LIBRARY = `Weapon SynthSword
  AttackRange = 20
  DelayBetweenShots = 1200
  DamageNugget
    Damage = 60
    DamageType = SLASH
  End
  DamageNugget
    Damage = 40
    DamageType = SLASH
  End
End
Armor SynthArmor
  Armor = DEFAULT 100%
  Armor = SLASH 50%
End
Locomotor SynthLocomotor
  Speed = 50
End
FXList SynthFX
  ParticleSystem
    Name = SynthSparks
  End
  Sound
    Name = SynthBang
  End
End
`;

const read = (text: string) => {
  const lines = text.split('\n');

  return { lines, parsed: parseSageIni(lines, schema) };
};

const place = (path: string, line: number): GraphPlace => ({ uri: `file:///${path}`, line, kind: 'looseFile', path, isReadOnly: false });

const build = async (): Promise<ObjectGraph> => {
  const library = read(LIBRARY);
  const resolve = (namespace: string, name: string): Promise<ResolvedDefinition | undefined> => {
    const block = library.parsed.blocks.find(
      (each) => each.keyword.toLowerCase() === namespace.toLowerCase() && each.name?.toLowerCase() === name.toLowerCase(),
    );

    return Promise.resolve(block && { name, keyword: block.keyword, place: place('library.ini', block.startLine), ...library });
  };
  const built = (await buildObjectGraph({
    schema,
    ...read(UNIT),
    line: 0,
    place: place('unit.ini', 0),
    resolveMacro: () => undefined,
    resolve,
    expanded: new Set(),
  })) as BuiltObjectGraph;

  return built.graph;
};

suite('Node summary', () => {
  test('each kind of node is summed up in one short line', async () => {
    const graph = await build();
    const summaries = Object.fromEntries(graph.nodes.map((node) => [node.title, describeNodeSummary(node, graph, NO_FACTS)]));

    assert.deepStrictEqual(
      ['SynthSword', 'ActiveBody', 'SynthLocomotor', 'SynthArmor', 'SynthFX', 'FXListDie', 'SynthUnit', 'WeaponSet', 'ArmorSet', 'LocomotorSet'].map(
        (title) => summaries[title],
      ),
      [
        '100 dmg · SLASH · melee · reach 20 · 1.2 s',
        '2400 health · SynthArmor',
        'Speed 50',
        '2 damage types',
        '2 nuggets',
        'Play effects when killed',
        'Men · 5 blocks',
        'default · SynthSword',
        'default · SynthArmor',
        'SET_NORMAL · Speed 50',
      ],
    );
  });

  test("a weapon reads its damage, range and timing from the Overview's facts when it has them", async () => {
    const graph = await build();
    const sword = graph.nodes.find((node) => node.title === 'SynthSword')!;
    const facts = { ...NO_FACTS, weapons: { synthsword: { damage: '120', nuggets: 2, range: '25', isRanged: false, delay: 1, windUp: 0.5 } } };

    assert.strictEqual(describeNodeSummary(sword, graph, facts), '120 dmg · SLASH · melee · reach 25 · 1.5 s');
  });
});
