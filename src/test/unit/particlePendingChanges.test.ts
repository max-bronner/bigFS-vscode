import * as assert from 'assert';
import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import {
  NO_PENDING_CHANGES,
  applyPendingChanges,
  listPendingFields,
  planPendingChanges,
  prunePendingChanges,
  readKeyValues,
  reducePendingChanges,
} from '../../formats/particles/particlePendingChanges';
import { findNumericFields } from '../../formats/particles/particleValueEdits';

const LINES = [
  'FXParticleSystem Glow',
  '  System',
  '    Lifetime = 20 30',
  '  End',
  '  Color = DefaultColor',
  '    Color1 = R:255 G:0 B:0 0',
  '    Color2 = R:0 G:0 B:255 30',
  '  End',
  '  EmissionVolume = SphereEmissionVolume',
  '    Radius = 50%',
  '  End',
  'End',
];

const FLAT = ['ParticleSystem Mist', '  Lifetime = 20 30', '  Color1 = R:255 G:0 B:0 0', 'End'];

const fieldOf = (lines: readonly string[], keyword: string, part: string) =>
  findNumericFields(findParticleDefinitions(lines.join('\n'))[0]).find((field) => field.keyword === keyword && field.part === part)!;

const THREE_KEYS = [
  { rgb: [255, 0, 0] as [number, number, number], frame: 0 },
  { rgb: [0, 255, 0] as [number, number, number], frame: 10 },
  { rgb: [0, 0, 255] as [number, number, number], frame: 30 },
];

suite('Particle preview: pending changes', () => {
  test('keys and values are planned as one edit of the lines that differ, keeping the X: prefix and %', () => {
    const changes = {
      values: new Map([
        [fieldOf(LINES, 'Lifetime', 'max').id, 40],
        [fieldOf(LINES, 'Radius', '').id, 75],
        [fieldOf(LINES, 'Color1', 'G').id, 128],
      ]),
      keys: {},
    };

    assert.deepStrictEqual(planPendingChanges(LINES, 0, changes), {
      line: 2,
      remove: 8,
      insert: [
        '    Lifetime = 20 40',
        '  End',
        '  Color = DefaultColor',
        '    Color1 = R:255 G:128 B:0 0',
        '    Color2 = R:0 G:0 B:255 30',
        '  End',
        '  EmissionVolume = SphereEmissionVolume',
        '    Radius = 75%',
      ],
    });

    const keyed = planPendingChanges(LINES, 0, { values: new Map([[fieldOf(LINES, 'Lifetime', 'min').id, 25]]), keys: { Color: THREE_KEYS } })!;

    assert.deepStrictEqual(keyed.insert.filter((line) => /Lifetime|Color\d/.test(line)), [
      '    Lifetime = 25 30',
      '    Color1 = R:255 G:0 B:0 0',
      '    Color2 = R:0 G:255 B:0 10',
      '    Color3 = R:0 G:0 B:255 30',
    ]);
  });

  test('a CRLF text keeps its line ends, and a flat ParticleSystem takes keys and values in place', () => {
    const crlf = applyPendingChanges(LINES.join('\r\n'), 0, { values: new Map([[fieldOf(LINES, 'Lifetime', 'max').id, 40]]), keys: {} })!;

    assert.strictEqual(crlf.text, LINES.join('\r\n').replace('Lifetime = 20 30', 'Lifetime = 20 40'));

    const flat = applyPendingChanges(FLAT.join('\n'), 0, { values: new Map([[fieldOf(FLAT, 'Lifetime', 'min').id, 5]]), keys: { Color: THREE_KEYS.slice(0, 2) } })!;

    assert.strictEqual(flat.text, ['ParticleSystem Mist', '  Lifetime = 5 30', '  Color1 = R:255 G:0 B:0 0', '  Color2 = R:0 G:255 B:0 10', 'End'].join('\n'));
  });

  test('a value that formats to the text written and keys as written are no change, and a value of a gone field is counted', () => {
    const lifetime = fieldOf(LINES, 'Lifetime', 'min');
    const changes = {
      values: new Map([
        [lifetime.id, 20.000001],
        ['system#0/nosuchfield#0:0', 1],
      ]),
      keys: { Color: [{ rgb: [255, 0, 0] as [number, number, number], frame: 0 }, { rgb: [0, 0, 255] as [number, number, number], frame: 30 }] },
    };

    assert.strictEqual(planPendingChanges(LINES, 0, { values: new Map([[lifetime.id, 20.000001]]), keys: {} }), undefined);

    const pruned = prunePendingChanges(LINES.join('\n'), 0, changes);

    assert.strictEqual(pruned.gone, 1);
    assert.deepStrictEqual(pruned.changes, NO_PENDING_CHANGES);
  });

  test('keys replace the values pending on their lines, and forgetting them forgets the values set on the renumbered keys', () => {
    const text = LINES.join('\n');
    const lifetime = fieldOf(LINES, 'Lifetime', 'max');
    let changes = reducePendingChanges(NO_PENDING_CHANGES, { kind: 'set', id: fieldOf(LINES, 'Color2', 'R').id, value: 9 }, text, 0)!;

    changes = reducePendingChanges(changes, { kind: 'set', id: lifetime.id, value: 40 }, text, 0)!;
    changes = reducePendingChanges(changes, { kind: 'keys', keyKind: 'Color', keys: THREE_KEYS }, text, 0)!;

    assert.deepStrictEqual([...changes.values.keys()], [lifetime.id]);

    const third = listPendingFields(text, 0, changes).find((field) => field.keyword === 'Color3' && field.part === 'R')!;

    changes = reducePendingChanges(changes, { kind: 'set', id: third.id, value: 50 }, text, 0)!;
    changes = reducePendingChanges(changes, { kind: 'resetKeys', keyKind: 'Color' }, text, 0)!;

    assert.deepStrictEqual(changes.keys, {});
    assert.deepStrictEqual([...changes.values.keys()], [lifetime.id]);
  });

  test('a key list is taken only with at most eight keys of the kind and every number finite', () => {
    assert.deepStrictEqual(readKeyValues('Alpha', [{ min: 0, max: 1, frame: 0 }]), [{ min: 0, max: 1, frame: 0 }]);
    assert.strictEqual(readKeyValues('Color', Array.from({ length: 9 }, () => THREE_KEYS[0])), undefined);
    assert.strictEqual(readKeyValues('Color', [{ rgb: [1, 2], frame: 0 }]), undefined);
    assert.strictEqual(readKeyValues('Color', [{ rgb: [1, 2, Number.NaN], frame: 0 }]), undefined);
    assert.strictEqual(readKeyValues('Alpha', [{ min: 0, max: 1 }]), undefined);
    assert.strictEqual(readKeyValues('Alpha', [{ rgb: [1, 2, 3], frame: 0 }]), undefined);
    assert.strictEqual(reducePendingChanges(NO_PENDING_CHANGES, { kind: 'keys', keyKind: 'Color', keys: 'many' }, LINES.join('\n'), 0), undefined);
  });
});
