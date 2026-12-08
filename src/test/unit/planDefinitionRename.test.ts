import * as assert from 'assert';
import type { FileEdit } from '../../core/fileEdits';
import { checkNewName, findHeaderName, planDefinitionRename } from '../../game/objects/planDefinitionRename';

const WEAPONS = ['Weapon TestSword ; the sword', '  AttackRange = 10', 'End'];
const UNIT = ['Object TestUnit', '  WeaponSet', '    Weapon = PRIMARY TestSword', '    Weapon = SECONDARY testsword', '  End', 'End'];

const apply = (lines: readonly string[], edits: FileEdit[], uri: string) =>
  edits
    .filter((each) => each.uri === uri && each.kind === 'edit')
    .reduce((text, each) => {
      const { line, remove, insert } = (each as Extract<FileEdit, { kind: 'edit' }>).edit;

      return [...text.slice(0, line), ...insert, ...text.slice(line + remove)];
    }, [...lines]);

suite('planDefinitionRename', () => {
  test('renames the header and every reference, whatever its case, leaving the rest of each line as written', () => {
    const edits = planDefinitionRename(
      [
        { uri: 'weapon', version: 1, lines: WEAPONS, names: [findHeaderName(WEAPONS, 0)!] },
        {
          uri: 'unit',
          version: 4,
          lines: UNIT,
          names: [
            { line: 2, start: 21, end: 30 },
            { line: 3, start: 23, end: 32 },
          ],
        },
      ],
      'TestSword',
      'TestBlade',
    );

    assert.ok(Array.isArray(edits), String(edits));
    assert.deepStrictEqual(apply(WEAPONS, edits as FileEdit[], 'weapon')[0], 'Weapon TestBlade ; the sword');
    assert.deepStrictEqual(apply(UNIT, edits as FileEdit[], 'unit').slice(2, 4), ['    Weapon = PRIMARY TestBlade', '    Weapon = SECONDARY TestBlade']);
  });

  test('refuses a reference that no longer reads as the old name', () => {
    const moved = planDefinitionRename([{ uri: 'unit', version: 4, lines: UNIT, names: [{ line: 2, start: 4, end: 10 }] }], 'TestSword', 'TestBlade');

    assert.strictEqual(typeof moved, 'string');
  });

  test('takes the old name in another case, but no name another definition has', () => {
    const isTaken = (name: string) => ['testsword', 'otherblade'].includes(name.toLowerCase());

    assert.deepStrictEqual(
      [
        checkNewName('Testsword', 'TestSword', 'Weapon', isTaken),
        checkNewName('OtherBlade', 'TestSword', 'Weapon', isTaken),
        checkNewName('Two words', 'TestSword', 'Weapon', isTaken),
      ].map((problem) => problem === undefined),
      [true, false, false],
    );
  });
});
