import * as assert from 'assert';
import {
  checkCopyName,
  countNamingDefinitions,
  deriveModPrefix,
  describePlacement,
  isNameInLines,
  listCopyPlacements,
  planDefinitionCopy,
  suggestCopyName,
} from '../../game/objects/planDefinitionCopy';
import type { DefinitionCopyRequest } from '../../game/objects/planDefinitionCopy';

const WEAPONS = ['Weapon TestSpear', '  AttackRange = 10', 'End', '', 'Weapon TestSword', '  AttackRange = 20', '  DamageType = SLASH', 'End', ''];
const SWORD = { lines: WEAPONS, startLine: 4, endLine: 7 };
const UNIT = ['Object TestUnit', '  WeaponSet', '    Weapon = PRIMARY TestSword SECONDARY TestSword', '  End', 'End', ''];
const UNIT_PORTS = [
  { line: 2, start: 21, end: 30, name: 'TestSword' },
  { line: 2, start: 41, end: 50, name: 'TestSword' },
];

const request = (overrides: Partial<DefinitionCopyRequest>): DefinitionCopyRequest => ({
  mode: 'copy',
  name: 'MyMod_TestSword',
  definition: SWORD,
  target: { kind: 'create', uri: 'file:///mod/data/ini/weapon.ini', lines: WEAPONS, holdsDefinition: true },
  rewired: [{ uri: 'file:///mod/unit.ini', version: 3, lines: UNIT, ports: UNIT_PORTS }],
  ...overrides,
});

suite('planDefinitionCopy', () => {
  test('suggests the prefixed name, numbered past every name taken', () => {
    const taken = new Set(['mymod_testsword', 'mymod_testsword_2']);

    assert.deepStrictEqual(
      [
        suggestCopyName('TestSword', 'MyMod', () => false),
        suggestCopyName('TestSword', 'MyMod', (name) => taken.has(name.toLowerCase())),
        suggestCopyName('MyMod_TestSword', 'MyMod', (name) => taken.has(name.toLowerCase())),
      ],
      ['MyMod_TestSword', 'MyMod_TestSword_3', 'MyMod_TestSword_3'],
    );
  });

  test('refuses a name the namespace has, or one that is not one word', () => {
    const isTaken = (name: string) => name === 'TestSword';

    assert.deepStrictEqual(
      [checkCopyName('TestSword', 'Weapon', isTaken), checkCopyName('My Sword', 'Weapon', isTaken), checkCopyName('MySword', 'Weapon', isTaken)],
      ['A Weapon named TestSword exists already', 'One word: letters, digits, _ . -', undefined],
    );
  });

  test('says where a taken name is defined when that is known', () => {
    const findTaken = (name: string) => (name.toLowerCase() === 'gondorsword' ? 'weapon.ini (game)' : undefined);

    assert.deepStrictEqual(
      [checkCopyName('GondorSword', 'Weapon', findTaken), checkCopyName('MyMod_GondorSword', 'Weapon', findTaken)],
      ['GondorSword already exists in weapon.ini (game)', undefined],
    );
  });

  test('finds a block of a name in lines the index has not read, by its namespace, not a field naming it', () => {
    const lines = ['Weapon GondorSword', '  AttackRange = 10', 'End', 'Object GondorArcher', '  Weapon = PRIMARY GondorBow', 'End', 'ChildObject GondorKnight GondorArcher', 'End'];

    assert.deepStrictEqual(
      [
        isNameInLines(lines, 'Weapon', 'gondorsword'),
        isNameInLines(lines, 'Weapon', 'GondorBow'),
        isNameInLines(lines, 'Armor', 'GondorSword'),
        isNameInLines(lines, 'Object', 'GondorKnight'),
      ],
      [true, false, false, true],
    );
  });

  test('refuses a name Windows keeps for a device only where the copy may become a file named after it', () => {
    const isTaken = () => false;

    assert.deepStrictEqual(
      [
        checkCopyName('CON', 'Object', isTaken, true),
        checkCopyName('com1.Unit', 'Object', isTaken, true),
        checkCopyName('Lpt9', 'Object', isTaken, true),
        checkCopyName('CON', 'Weapon', isTaken),
        checkCopyName('Console', 'Object', isTaken, true),
      ],
      [
        'CON cannot name a file on Windows, which keeps it for a device',
        'com1.Unit cannot name a file on Windows, which keeps it for a device',
        'Lpt9 cannot name a file on Windows, which keeps it for a device',
        undefined,
        undefined,
      ],
    );
  });

  test("says a placement over a game file copies the game's whole file, with its length", () => {
    assert.deepStrictEqual(
      [
        describePlacement('data/ini/weapon.ini', { kind: 'game', lineCount: 22014 }),
        describePlacement('data/ini/weapon.ini', { kind: 'mod' }),
        describePlacement('data/ini/object/mine.ini', { kind: 'none' }),
      ],
      [
        "creates a copy of the game's whole data/ini/weapon.ini (22014 lines), which replaces it from then on",
        "adds to the mod's copy",
        'creates a new file',
      ],
    );
  });

  test('turns a mod folder name into a prefix', () => {
    assert.deepStrictEqual([deriveModPrefix('edain-mod'), deriveModPrefix('MyMod'), deriveModPrefix('--')], ['EdainMod', 'MyMod', 'Mod']);
  });

  test('puts what a file is loaded by name for into the mod copy of that file alone', () => {
    assert.deepStrictEqual(listCopyPlacements({ entryPath: 'data/ini/weapon.ini' }, 'MyMod_TestSword', 'copy', ['data/ini/object/mine.ini']), [
      'data/ini/weapon.ini',
    ]);
  });

  test('offers a copy of what a folder loads in full a file of its own, the original path or a mod file of that folder', () => {
    const source = { entryPath: 'data/ini/object/men/unit.ini', loadingFolder: 'data/ini/object' };

    assert.deepStrictEqual(
      listCopyPlacements(source, 'MyMod_TestUnit', 'copy', ['data/ini/object/mine.ini', 'data/ini/weapon.ini', 'data/ini/object/notes.inc']),
      ['data/ini/object/men/MyMod_TestUnit.ini', 'data/ini/object/men/unit.ini', 'data/ini/object/mine.ini'],
    );
    assert.deepStrictEqual(listCopyPlacements(source, 'TestUnit', 'override', ['data/ini/object/mine.ini']), ['data/ini/object/men/unit.ini']);
  });

  test("creates a missing mod file as the game's whole file plus the copy", () => {
    const edits = planDefinitionCopy(request({}));

    assert.ok(Array.isArray(edits));
    assert.deepStrictEqual(edits[0], {
      kind: 'create',
      uri: 'file:///mod/data/ini/weapon.ini',
      lines: [...WEAPONS.slice(0, 8), '', 'Weapon MyMod_TestSword', '  AttackRange = 20', '  DamageType = SLASH', 'End'],
    });
  });

  test('rewires every port on one line as one edit, at the version the file was read', () => {
    const edits = planDefinitionCopy(request({}));

    assert.ok(Array.isArray(edits));
    assert.deepStrictEqual(edits.slice(1), [
      {
        kind: 'edit',
        uri: 'file:///mod/unit.ini',
        version: 3,
        edit: { line: 2, remove: 1, insert: ['    Weapon = PRIMARY MyMod_TestSword SECONDARY MyMod_TestSword'] },
      },
    ]);
  });

  test("appends to the mod's own copy, and into the file it rewires when that is the one", () => {
    const edits = planDefinitionCopy(
      request({ target: { kind: 'append', uri: 'file:///mod/unit.ini', version: 3, lines: UNIT } }),
    );

    assert.ok(Array.isArray(edits));
    assert.deepStrictEqual(
      edits.map((each) => (each.kind === 'edit' ? each.edit : each)),
      [
        { line: 5, remove: 0, insert: ['', 'Weapon MyMod_TestSword', '  AttackRange = 20', '  DamageType = SLASH', 'End'] },
        { line: 2, remove: 1, insert: ['    Weapon = PRIMARY MyMod_TestSword SECONDARY MyMod_TestSword'] },
      ],
    );
  });

  test('writes a rewire of an unended last line into the append that ends it', () => {
    const unended = UNIT.slice(0, 3);
    const edits = planDefinitionCopy(
      request({
        target: { kind: 'append', uri: 'file:///mod/unit.ini', version: 3, lines: unended },
        rewired: [{ uri: 'file:///mod/unit.ini', version: 3, lines: unended, ports: UNIT_PORTS }],
      }),
    );

    assert.ok(Array.isArray(edits));
    assert.deepStrictEqual(
      edits.map((each) => (each.kind === 'edit' ? each.edit : each)),
      [
        {
          line: 2,
          remove: 1,
          insert: [
            '    Weapon = PRIMARY MyMod_TestSword SECONDARY MyMod_TestSword',
            '',
            'Weapon MyMod_TestSword',
            '  AttackRange = 20',
            '  DamageType = SLASH',
            'End',
          ],
        },
      ],
    );
  });

  test("an override copies the game's file as it is and rewires nothing", () => {
    const edits = planDefinitionCopy(request({ mode: 'override', name: 'TestSword' }));

    assert.deepStrictEqual(edits, [{ kind: 'create', uri: 'file:///mod/data/ini/weapon.ini', lines: WEAPONS.slice(0, 8) }]);
  });

  test('refuses a copy nothing writable would name, and a port that no longer reads as drawn', () => {
    assert.strictEqual(planDefinitionCopy(request({ rewired: [] })), 'Nothing writable names the definition, so a copy would not be used');
    assert.strictEqual(
      planDefinitionCopy(request({ rewired: [{ uri: 'file:///mod/unit.ini', version: 3, lines: ['', '', '    Weapon = PRIMARY TestSpear'], ports: UNIT_PORTS }] })),
      'The file changed since the graph was drawn',
    );
  });

  test('counts the definitions that name something, not its uses', () => {
    const uses = [
      { uri: 'a', line: 2 },
      { uri: 'a', line: 3 },
      { uri: 'a', line: 12 },
      { uri: 'b', line: 2 },
    ];

    assert.strictEqual(countNamingDefinitions(uses, (_uri, line) => (line < 10 ? 0 : 10)), 3);
  });

  test("writes a rewire in a game file into the mod's own version of it, created whole in the same change", () => {
    const planned = planDefinitionCopy(
      request({ rewired: [{ uri: 'file:///mod/data/ini/object/unit.ini', version: 0, lines: UNIT, ports: UNIT_PORTS, isCreated: true }] }),
    );

    assert.deepStrictEqual(planned, [
      { kind: 'create', uri: 'file:///mod/data/ini/weapon.ini', lines: [...WEAPONS.slice(0, -1), '', 'Weapon MyMod_TestSword', '  AttackRange = 20', '  DamageType = SLASH', 'End'] },
      {
        kind: 'create',
        uri: 'file:///mod/data/ini/object/unit.ini',
        lines: ['Object TestUnit', '  WeaponSet', '    Weapon = PRIMARY MyMod_TestSword SECONDARY MyMod_TestSword', '  End', 'End'],
      },
    ]);
  });

  test("rewires and appends to one created file when the port's file is the one the copy goes into", () => {
    const lines = [...UNIT.slice(0, -1), ...WEAPONS];
    const planned = planDefinitionCopy(
      request({
        definition: { lines, startLine: 9, endLine: 12 },
        target: { kind: 'create', uri: 'file:///mod/both.ini', lines, holdsDefinition: true },
        rewired: [{ uri: 'file:///mod/both.ini', version: 0, lines, ports: UNIT_PORTS, isCreated: true }],
      }),
    );

    assert.ok(Array.isArray(planned));
    assert.deepStrictEqual(
      planned.map((each) => (each.kind === 'create' ? [each.uri, each.lines[2], each.lines.at(-4)] : each.kind)),
      [['file:///mod/both.ini', '    Weapon = PRIMARY MyMod_TestSword SECONDARY MyMod_TestSword', 'Weapon MyMod_TestSword']],
    );
  });

  test('writes a pinned copy nothing is rewired to', () => {
    assert.strictEqual(typeof planDefinitionCopy(request({ rewired: [] })), 'string');
    assert.ok(Array.isArray(planDefinitionCopy(request({ rewired: [], isPinned: true }))));
  });
});
