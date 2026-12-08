import * as assert from 'assert';
import { isGraphActionStillDrawn } from '../../game/objects/isActionStillDrawn';
import type { ObjectBlockAction } from '../../game/objects/objectBlockEdits';
import type { ObjectGraph } from '../../game/objects/objectGraph';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';

const drawUnit = (ownFields: string[]): ObjectGraph => {
  const bodyLine = 1 + ownFields.length;

  return {
    nodes: [
      { id: 'object', kind: 'object', place: { line: 0 }, rows: ownFields.map((keyword, at) => ({ line: 1 + at, keyword, ports: [] })), sections: [] },
      {
        id: 'module:body',
        kind: 'module',
        place: { line: bodyLine },
        rows: [
          { line: bodyLine + 1, keyword: 'MaxHealth', ports: [] },
          { line: bodyLine + 2, keyword: 'InitialHealth', ports: [] },
        ],
        sections: [],
      },
    ],
  } as unknown as ObjectGraph;
};

const drawWeaponSet = (weapons: number): ObjectGraph =>
  ({
    nodes: [
      {
        id: 'object',
        kind: 'object',
        place: { line: 0 },
        rows: [],
        sections: [
          {
            id: 'object/weaponset',
            keyword: 'WeaponSet',
            line: 1,
            rows: Array.from({ length: weapons }, (_, at) => ({ line: 2 + at, keyword: 'Weapon', ports: [] })),
            sections: [],
          },
        ],
      },
    ],
  }) as unknown as ObjectGraph;

const object = (action: ObjectBlockAction): ObjectGraphAction => ({ kind: 'object', action });

const drawGraph = (weaponLine: number, fieldLines: number[]): ObjectGraph =>
  ({
    nodes: [
      { id: 'object', kind: 'object', place: { line: 0 }, rows: [], sections: [] },
      {
        id: 'def:weapon:testsword',
        kind: 'definition',
        place: { line: weaponLine },
        sections: [],
        rows: fieldLines.map((line, at) => ({
          line,
          keyword: 'FireFX',
          ports: [{ id: `def:weapon:testsword/field${at}#0/0`, line }],
        })),
      },
    ],
  }) as unknown as ObjectGraph;

suite('isActionStillDrawn', () => {
  test('a field edit of the object still means the same after another field of it changed', () => {
    assert.strictEqual(isGraphActionStillDrawn(object({ kind: 'setField', line: 4, value: '50' }), drawUnit(['VoicePriority']), drawUnit(['VoicePriority'])), true);
  });

  test('a field edit of the object no longer means the same once a line above moved the field', () => {
    const before = drawUnit(['VoicePriority']);
    const after = drawUnit(['BuildCost', 'VoicePriority']);

    assert.deepStrictEqual(
      [
        isGraphActionStillDrawn(object({ kind: 'setField', line: 4, value: '50' }), before, after),
        isGraphActionStillDrawn(object({ kind: 'removeBlock', line: 2 }), before, after),
      ],
      [false, false],
    );
  });

  test('a field edit of the object no longer means the same once a field of the same keyword moved onto its line', () => {
    assert.strictEqual(isGraphActionStillDrawn(object({ kind: 'removeField', line: 3 }), drawWeaponSet(3), drawWeaponSet(2)), false);
  });

  test('a definition edit or unwire follows its node only while its lines stay put', () => {
    const before = drawGraph(10, [11, 12]);
    const field = { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'removeField', line: 12 } } as const;
    const unwire = { kind: 'unwire', port: 'def:weapon:testsword/field1#0/0' } as const;

    assert.deepStrictEqual(
      [
        isGraphActionStillDrawn(field, before, drawGraph(10, [11, 12])),
        isGraphActionStillDrawn(field, before, drawGraph(11, [12, 13])),
        isGraphActionStillDrawn(unwire, before, drawGraph(10, [11, 12])),
        isGraphActionStillDrawn(unwire, before, drawGraph(11, [12, 13])),
      ],
      [true, false, true, false],
    );
  });

  test('an edit in a section follows it only while the section stays on its line', () => {
    const field = { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'removeField', line: 13 } } as const;
    const nested = { kind: 'field', node: 'def:weapon:testsword', action: { kind: 'removeNestedBlock', line: 12 } } as const;
    const before = drawSections(12);

    assert.deepStrictEqual(
      [
        isGraphActionStillDrawn(field, before, drawSections(12)),
        isGraphActionStillDrawn(field, before, drawSections(13)),
        isGraphActionStillDrawn(nested, before, drawSections(12)),
        isGraphActionStillDrawn(nested, before, drawSections(13)),
      ],
      [true, false, true, false],
    );
  });

  test('a move of a wrapper follows it only while the wrapper stays on its line', () => {
    const move = { kind: 'object', action: { kind: 'moveBlock', line: 3, direction: 'up' } } as const;
    const before = drawWrapped(3);

    assert.deepStrictEqual(
      [isGraphActionStillDrawn(move, before, drawWrapped(3)), isGraphActionStillDrawn(move, before, drawWrapped(4))],
      [true, false],
    );
  });
});

function drawSections(sectionLine: number): ObjectGraph {
  const shift = sectionLine - 12;

  return {
    nodes: [
      {
        id: 'def:weapon:testsword',
        kind: 'definition',
        place: { line: 10 },
        rows: [{ line: 11, keyword: 'AttackRange', ports: [] }],
        sections: [
          {
            id: 'def:weapon:testsword/nugget0',
            keyword: 'DamageNugget',
            line: sectionLine,
            rows: [{ line: 13 + shift, keyword: 'Damage', ports: [] }],
            sections: [],
          },
        ],
      },
    ],
  } as unknown as ObjectGraph;
}

function drawWrapped(wrapperLine: number): ObjectGraph {
  return {
    nodes: [
      { id: 'object', kind: 'object', place: { line: 0 }, rows: [], sections: [] },
      {
        id: 'module:body',
        kind: 'module',
        place: { line: wrapperLine + 1 },
        wrapper: { keyword: 'AddModule', line: wrapperLine },
        rows: [],
        sections: [],
      },
    ],
  } as unknown as ObjectGraph;
}
