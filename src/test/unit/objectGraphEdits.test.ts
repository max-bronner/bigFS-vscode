import * as assert from 'assert';
import {
  choosePickedNamespace,
  describeGraphChange,
  markWeaponUses,
  planRewire,
  planUnwire,
  readObjectGraphAction,
} from '../../game/objects/objectGraphEdits';
import type { GraphPort } from '../../game/objects/objectGraph';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const LINES = [
  '; units',
  'ChildObject TestUnit TestParent',
  '\tUpgradeCameo1 = Upgrade_A',
  '\tWeaponSet',
  '\t\tWeapon = PRIMARY  TestSword ; the sword',
  '\tEnd',
  '\tBehavior = AutoHealBehavior ModuleTag_Heal',
  '\t\tTriggeredBy = Upgrade_A Upgrade_B ; either',
  '\tEnd',
  'End',
];

const seen = { startLine: 1, lines: LINES.slice(1) };

const portAt = (line: number, name: string, namespaces: string[], locked?: string): GraphPort => {
  const start = LINES[line].indexOf(name);

  return {
    id: `port-${line}`,
    name,
    namespaces,
    line,
    start,
    end: start + name.length,
    targetKey: name.toLowerCase(),
    locked,
  };
};

const SWORD = portAt(4, 'TestSword', ['Weapon']);

const apply = (result: ReturnType<typeof planRewire>, lines = LINES) => {
  assert.strictEqual(result.kind, 'edit');

  const { line, remove, insert } = (result as Extract<typeof result, { kind: 'edit' }>).edit;

  return [...lines.slice(0, line), ...insert, ...lines.slice(line + remove)];
};

const rewire = (port: GraphPort, name: string, namespace: string, lines = LINES) =>
  planRewire(lines, parseSageIni(lines, schema), seen, port, { name, namespace });

const unwire = (port: GraphPort) =>
  planUnwire(LINES, parseSageIni(LINES, schema), seen, port, schema, () => undefined);

suite('Object graph edits', () => {
  test('a rewire writes only the name, keeping spacing, comment and every other line', () => {
    const expected = [...LINES];

    expected[4] = '\t\tWeapon = PRIMARY  OtherSword ; the sword';
    assert.deepStrictEqual(apply(rewire(SWORD, 'OtherSword', 'Weapon')), expected);
  });

  test('a rewire to a definition of another namespace is refused', () => {
    assert.strictEqual(rewire(SWORD, 'TestArmor', 'Armor').kind, 'refused');
  });

  test('a locked port, such as a macro, is never rewired', () => {
    assert.strictEqual(
      rewire(portAt(4, 'TestSword', ['Weapon'], 'a macro'), 'OtherSword', 'Weapon').kind,
      'refused',
    );
  });

  test('a rewire of a line that changed since the drawing is stale', () => {
    const changed = [...LINES];

    changed[4] = '\t\tWeapon = PRIMARY  NewSword ; the sword';
    assert.strictEqual(rewire(SWORD, 'OtherSword', 'Weapon', changed).kind, 'stale');
  });

  test('an unwire takes one name out of a list and keeps the rest of the line', () => {
    const expected = [...LINES];

    expected[7] = '\t\tTriggeredBy = Upgrade_B ; either';
    assert.deepStrictEqual(apply(unwire(portAt(7, 'Upgrade_A', ['Upgrade']))), expected);
  });

  test('an unwire of a field naming one definition removes the field', () => {
    assert.deepStrictEqual(
      apply(unwire(SWORD)),
      LINES.filter((_, at) => at !== 4),
    );
  });

  test('an unwire of the parent a header names is refused', () => {
    assert.strictEqual(unwire(portAt(1, 'TestParent', ['Object'])).kind, 'refused');
  });

  test('page messages of the wrong shape are not actions', () => {
    assert.deepStrictEqual(
      [
        readObjectGraphAction({ kind: 'rewire', port: 'p', name: '', namespace: 'Weapon' }),
        readObjectGraphAction({ kind: 'field', node: 'n', action: { kind: 'addModule', slot: 'Body', moduleType: 'ActiveBody' } }),
        readObjectGraphAction({ kind: 'unwire', port: 'p' }),
      ],
      [undefined, undefined, { kind: 'unwire', port: 'p' }],
    );
  });

  test('a picked name is written as the asked namespace when it has the name, else as the first of the port that does', () => {
    const port = portAt(7, 'Upgrade_A', ['Upgrade', 'Science']);
    const defined = new Set(['science/upgrade_a', 'upgrade/upgrade_b']);
    const isDefinedAs = (name: string) => (namespace: string) => defined.has(`${namespace}/${name}`.toLowerCase());

    assert.deepStrictEqual(
      [
        choosePickedNamespace('Upgrade', port, isDefinedAs('Upgrade_A')),
        choosePickedNamespace('Upgrade', port, isDefinedAs('Upgrade_B')),
        choosePickedNamespace('Upgrade', port, isDefinedAs('Upgrade_C')),
      ],
      ['Science', 'Upgrade', undefined],
    );
  });

  test('a weapon named as a warhead or a projectile is marked so, a unit weapon is not', () => {
    const fields: Record<string, string[]> = {
      SwordWeapon: ['Weapon'],
      ArrowBlast: ['WarheadTemplateName', 'Weapon'],
      ArrowFlight: ['ProjectileTemplateName'],
    };

    assert.deepStrictEqual(markWeaponUses(Object.keys(fields), (name) => fields[name]), {
      ArrowBlast: 'warhead',
      ArrowFlight: 'projectile',
    });
  });
});

suite('Object graph change words', () => {
  const graph = {
    nodes: [
      {
        id: 'object',
        kind: 'object',
        depth: 0,
        sections: [],
        rows: [
          { line: 3, keyword: 'MaxHealth', value: '2400', isHeader: false, ports: [] },
          { line: 4, keyword: 'Armor', value: 'A', isHeader: false, ports: [] },
          { line: 5, keyword: 'Weapon', value: 'SECONDARY SynthBow', isHeader: false, ports: [{ id: 'bow', name: 'SynthBow', namespaces: ['Weapon'] }] },
        ],
      },
    ],
  } as unknown as Parameters<typeof describeGraphChange>[0];
  const set = (line: number, value: string) =>
    describeGraphChange(graph, { kind: 'object', action: { kind: 'setField', line, value } });

  test('a changed field is worded as the Overview calls it, else by its field', () => {
    assert.deepStrictEqual([set(3, '3000.0'), set(4, 'B')], ['Changed Health to 3000.0', 'Changed Armor to B']);
  });

  test('an unwire says which field the name left, without a line number', () => {
    assert.strictEqual(
      describeGraphChange(graph, { kind: 'unwire', port: 'bow' }),
      'Disconnected SynthBow from the Weapon field',
    );
  });
});
