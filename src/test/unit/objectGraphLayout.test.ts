import * as assert from 'assert';
import { buildObjectGraph } from '../../game/objects/objectGraph';
import type { GraphNode, GraphPort, GraphRow, GraphSection, ObjectGraph } from '../../game/objects/objectGraph';
import {
  HEADER_HEIGHT,
  INPUT_PORT_TOP,
  MAX_PORT_ROWS,
  MAX_VALUE_ROWS,
  NODE_WIDTH,
  ROW_HEIGHT,
  SUMMARY_HEIGHT,
  TITLE_LINE_HEIGHT,
  countTitleLines,
  getTitleWidth,
  layoutObjectGraph,
  measureGraphNode,
  placeNewNodes,
  reflowColumn,
  splitTitle,
} from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const isUnfolded = () => false;

const makeRow = (keyword: string, line: number, names: string[]): GraphRow =>
  ({
    keyword,
    value: names.join(' '),
    line,
    input: { kind: 'text' },
    ports: names.map((name, at) => ({ id: `${line}:${at}`, name, namespaces: ['Weapon'], line, start: 0, end: 0, targetKey: name }) as GraphPort),
  }) as GraphRow;

const makeSection = (id: string, rows: GraphRow[]): GraphSection =>
  ({ id, keyword: 'WeaponSet', line: rows[0].line - 1, rows, sections: [], nestedCount: 0, includeCount: 0, addableBlocks: [], context: 'WeaponSet', isClosed: true, isOpenByDefault: false }) as GraphSection;

const makeNode = (title: string, rows: GraphRow[], sections: GraphSection[] = []): GraphNode =>
  ({ id: title, kind: 'definition', keyword: 'Weapon', namespace: 'Weapon', title, rows, slots: [], sections, summaries: [], nestedCount: 0, includeCount: 0, addableBlocks: [], isClosed: true, depth: 1 }) as GraphNode;

const makeTexts = (blocks: number) => {
  const unit = ['Object TestUnit', '  CommandSet = TestSet', '  Body = ActiveBody ModuleTag_Body', '    MaxHealth = 10', '  End'];
  const library = ['CommandSet TestSet', '  1 = Command_1', '  2 = Command_2', 'End'];

  for (let at = 0; at < blocks; at++) {
    unit.push(
      `  Behavior = FireWeaponWhenDeadBehavior ModuleTag_Death${at}`,
      `    DeathWeapon = TestWeapon${at % 12}`,
      ...(at % 3 ? [] : ['    StartsActive = Yes', '    TriggeredBy = Upgrade_A Upgrade_B']),
      '  End',
    );
  }
  unit.push('End');
  for (let at = 0; at < 12; at++) {
    library.push(`Weapon TestWeapon${at}`, `  FireFX = FX_Fire${at % 4}`, '  PrimaryDamage = 10', 'End');
  }
  library.push('Upgrade Upgrade_A', 'End', 'Upgrade Upgrade_B', 'End', 'FXList FX_Fire0', 'End', 'FXList FX_Fire1', 'End');
  return { unit, library };
};

const buildMidSized = (expanded: string[] = []) => {
  const { unit, library } = makeTexts(24);
  const parsedLibrary = parseSageIni(library, schema);

  return buildObjectGraph({
    schema,
    parsed: parseSageIni(unit, schema),
    lines: unit,
    line: 0,
    place: { uri: 'file:///unit.ini', line: 0, kind: 'thisFile', path: 'unit.ini', isReadOnly: false },
    resolveMacro: () => undefined,
    resolve: (namespace, name) => {
      const block = parsedLibrary.blocks.find(
        (each) => each.keyword === namespace && each.name === name,
      );

      return Promise.resolve(
        block && {
          name,
          keyword: namespace,
          place: { uri: 'file:///library.ini', line: block.startLine, kind: 'looseFile', path: 'library.ini', isReadOnly: false },
          parsed: parsedLibrary,
          lines: library,
        },
      );
    },
    expanded: new Set(expanded),
  }).then((built) => built!.graph);
};

const findOverlaps = (graph: ObjectGraph, positions: Record<string, Point>) => {
  const boxes = graph.nodes.map((node: GraphNode) => ({
    id: node.id,
    ...positions[node.id],
    height: measureGraphNode(node, false).height,
  }));

  return boxes.flatMap((a, at) =>
    boxes
      .slice(at + 1)
      .filter(
        (b) =>
          a.x < b.x + NODE_WIDTH && b.x < a.x + NODE_WIDTH && a.y < b.y + b.height && b.y < a.y + a.height,
      )
      .map((b) => `${a.id} covers ${b.id}`),
  );
};

suite('Object graph cards', () => {
  test('a title wraps between the words of its name, and a part too long for a line breaks over the lines it needs', () => {
    assert.deepStrictEqual(
      [
        splitTitle('GondorGandalf_Sword2Mounted'),
        countTitleLines('Sword', 180),
        countTitleLines('GondorGandalfWhiteWizardOnShadowfax', 180),
        countTitleLines('A'.repeat(60), 180),
      ],
      [['Gondor', 'Gandalf_', 'Sword2', 'Mounted'], 1, 2, 3],
    );
  });

  test('a card is its header, as tall as its title wraps, its summary, then one row per port', () => {
    const short = measureGraphNode(makeNode('Sword', [makeRow('FireFX', 4, ['FX_A']), makeRow('Weapon', 5, ['A', 'B'])]), false);
    const long = measureGraphNode(makeNode('GondorGandalfWhiteWizardOnShadowfaxSword', []), false);
    const top = HEADER_HEIGHT + SUMMARY_HEIGHT;

    assert.deepStrictEqual(
      [short.headerHeight, short.rows.map((row) => [row.port?.name, row.top]), short.ports, long.headerHeight],
      [
        HEADER_HEIGHT,
        [
          ['FX_A', top],
          ['A', top + ROW_HEIGHT],
          ['B', top + 2 * ROW_HEIGHT],
        ],
        { '4:0': top + ROW_HEIGHT / 2, '5:0': top + 1.5 * ROW_HEIGHT, '5:1': top + 2.5 * ROW_HEIGHT },
        HEADER_HEIGHT + TITLE_LINE_HEIGHT,
      ],
    );
  });

  test('a folded card leaves every port from its header, and a card of many ports gives each section one row', () => {
    const folded = measureGraphNode(makeNode('Sword', [makeRow('FireFX', 4, ['FX_A'])]), true);
    const names = Array.from({ length: MAX_PORT_ROWS }, (_, at) => `W${at}`);
    const crowded = measureGraphNode(
      makeNode('Gandalf', [makeRow('CommandSet', 2, ['Set'])], [makeSection('a', [makeRow('Weapon', 10, names.slice(0, 6))]), makeSection('b', [makeRow('Weapon', 20, names.slice(6))])]),
      false,
    );

    const states = measureGraphNode(
      makeNode('Draw', [], Array.from({ length: MAX_PORT_ROWS + 1 }, (_, at) => makeSection(`s${at}`, [makeRow('Model', 100 + 10 * at, [`M${at}`])]))),
      false,
    );

    assert.deepStrictEqual(
      [
        folded.rows.length,
        folded.ports['4:0'],
        crowded.rows.map((row) => row.port?.name ?? `${row.section?.id}:${row.portCount}`),
        crowded.ports['20:5'] === crowded.ports['20:0'],
        states.rows.map((row) => `${row.section?.id}:${row.sectionCount}:${row.portCount}`),
      ],
      [0, INPUT_PORT_TOP, ['Set', 'a:6', 'b:6'], true, [`s0:${MAX_PORT_ROWS + 1}:${MAX_PORT_ROWS + 1}`]],
    );
  });

  test('an extended card lists its simple values below its ports, a section named before its values, and its ports stay where they are', () => {
    const value = (keyword: string, line: number, kind: 'bool' | 'number' | 'text'): GraphRow => ({ keyword, value: '1', line, input: kind === 'number' ? { kind, isInteger: false } : { kind }, ports: [] }) as GraphRow;
    const node = makeNode(
      'Sword',
      [makeRow('FireFX', 4, ['FX_A']), value('Damage', 5, 'number'), value('Comment', 6, 'text')],
      [makeSection('a', [value('Active', 11, 'bool')])],
    );
    const compact = measureGraphNode(node, false);
    const extended = measureGraphNode(node, false, true);

    assert.deepStrictEqual(
      [
        extended.rows.slice(compact.rows.length).map((row) => row.value?.keyword ?? row.label),
        extended.height - compact.height,
        extended.ports,
        extended.isExtended,
        compact.isExtended,
        measureGraphNode(node, true, true).rows.length,
      ],
      [['Damage', 'WeaponSet', 'Active'], 3 * ROW_HEIGHT, compact.ports, true, false, 0],
    );
  });

  test('an extended card lists at most MAX_VALUE_ROWS values and counts the rest on a row of its own', () => {
    const values = Array.from({ length: MAX_VALUE_ROWS + 5 }, (_, at) => ({ keyword: `V${at}`, value: '1', line: 10 + at, input: { kind: 'number', isInteger: true }, ports: [] }) as unknown as GraphRow);
    const extended = measureGraphNode(makeNode('Big', values), false, true);
    const last = extended.rows[extended.rows.length - 1];

    assert.deepStrictEqual(
      [extended.rows.filter((row) => row.value).length, last.hiddenCount, extended.height],
      [MAX_VALUE_ROWS, 5, HEADER_HEIGHT + SUMMARY_HEIGHT + (MAX_VALUE_ROWS + 1) * ROW_HEIGHT + 6],
    );
  });

  test('a node with values has one more tool beside its title than one without, so its title wraps in less room', () => {
    const plain = makeNode('Sword', [makeRow('FireFX', 4, ['FX_A'])]);
    const withValues = makeNode('Sword', [{ keyword: 'Damage', value: '1', line: 5, input: { kind: 'number', isInteger: false }, ports: [] } as unknown as GraphRow]);

    assert.strictEqual(getTitleWidth(plain) - getTitleWidth(withValues), 22);
  });

  test('a block or object of a game file has its lock beside its title too, so its title wraps in less room', () => {
    const place = (isReadOnly: boolean) => ({ uri: 'file:///unit.ini', line: 0, kind: 'thisFile', path: 'unit.ini', isReadOnly }) as GraphNode['place'];
    const module = (isReadOnly: boolean) => ({ ...makeNode('SlowDeathBehavior', []), kind: 'module', place: place(isReadOnly) }) as GraphNode;
    const object = (isReadOnly: boolean) => ({ ...makeNode('GondorFighter', []), kind: 'object', place: place(isReadOnly) }) as GraphNode;

    assert.deepStrictEqual(
      [getTitleWidth(module(false)) - getTitleWidth(module(true)), getTitleWidth(object(false)) - getTitleWidth(object(true))],
      [22, 22],
    );
  });
});

suite('Object graph layout', () => {
  test('the same object lays out the same, and no two nodes overlap', async () => {
    const first = await buildMidSized();
    const positions = layoutObjectGraph(first, isUnfolded);

    assert.deepStrictEqual(
      [
        first.nodes.length > 40,
        findOverlaps(first, positions),
        layoutObjectGraph(await buildMidSized(), isUnfolded),
      ],
      [true, [], positions],
    );
  });

  test('the object sits left of its blocks, and its blocks left of what they name', async () => {
    const graph = await buildMidSized();
    const positions = layoutObjectGraph(graph, isUnfolded);
    const xs = (kind: GraphNode['kind']) =>
      graph.nodes.filter((node) => node.kind === kind).map((node) => positions[node.id].x);

    assert.ok(Math.max(...xs('object')) < Math.min(...xs('module')));
    assert.ok(Math.max(...xs('module')) < Math.min(...xs('definition')));
  });

  test('nodes added by expanding keep the others in place and cover none of them', async () => {
    const before = await buildMidSized();
    const after = await buildMidSized(['fxlist/fx_fire0', 'fxlist/fx_fire1']);
    const kept: Record<string, Point> = {
      ...layoutObjectGraph(before, isUnfolded),
      'def:weapon:testweapon0': layoutObjectGraph(after, isUnfolded)['def:fxlist:fx_fire0'],
    };
    const positions = placeNewNodes(after, isUnfolded, kept);

    assert.deepStrictEqual(
      [
        before.nodes.every((node) => positions[node.id] === kept[node.id]),
        after.nodes.length > before.nodes.length,
        findOverlaps(after, positions),
      ],
      [true, true, []],
    );
  });

  test('a node that grows pushes the nodes below it in its column down, and no other', () => {
    const positions = { grown: { x: 0, y: 0 }, below: { x: 0, y: 120 }, above: { x: 0, y: -200 }, beside: { x: 460, y: 120 } };

    assert.deepStrictEqual(reflowColumn(positions, 'grown', 100, 180), {
      grown: { x: 0, y: 0 },
      below: { x: 0, y: 200 },
      above: { x: 0, y: -200 },
      beside: { x: 460, y: 120 },
    });
  });
});
