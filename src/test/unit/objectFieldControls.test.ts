import * as assert from 'assert';
import { getFieldLimits } from '../../game/objects/fieldLimits';
import { readCoordText, readColorText, writeColorText, writeCoordText } from '../../game/objects/fieldValueText';
import { readBlockCard } from '../../game/objects/objectBlocks';
import type { FieldInput } from '../../game/objects/objectBlocks';
import { validateFieldValue } from '../../game/objects/validateFieldValue';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const pickInputs = (...fields: string[]): Record<string, FieldInput> => {
  const lines = ['Object Test', ...fields.map((field) => `  ${field}`), 'End'];
  const parsed = parseSageIni(lines, schema);
  const card = readBlockCard(schema, parsed, lines, parsed.blocks[0], () => undefined);

  return Object.fromEntries(card.fields.map((field) => [field.keyword, field.input]));
};

suite('Field controls: what the schema and the game say a field takes', () => {
  test('a colour is a colour, with alpha when the line writes it, and a particle key frame after it is allowed; any other word after it keeps it text', () => {
    const inputs = pickInputs('Color = R:255 G:128 B:0', 'RadarColor = R: 1 G: 2 B: 3 A: 200', 'Color1 = R:255 G:128 B:0 5', 'Color2 = R:255 G:128 B:0 later');

    assert.deepStrictEqual(
      [inputs.Color, inputs.RadarColor, inputs.Color1, inputs.Color2],
      [{ kind: 'color', hasAlpha: false }, { kind: 'color', hasAlpha: true }, { kind: 'color', hasAlpha: false }, { kind: 'text' }],
    );
  });

  test('a coordinate written X, Y and Z is three numbers; anything else stays text', () => {
    const inputs = pickInputs('Offset = X:0 Y:10.5 Z:-5', 'RampControl = X:0 Y:10');

    assert.deepStrictEqual([inputs.Offset, inputs.RampControl], [{ kind: 'coord' }, { kind: 'text' }]);
  });

  test('a number written with % is a percentage, whatever number type the schema gives the field', () => {
    const inputs = pickInputs('DamagePercentToUnits = 50%', 'BackupPercentage = 80');

    assert.strictEqual(inputs.DamagePercentToUnits.kind, 'percent');
    assert.strictEqual(inputs.BackupPercentage.kind, 'number');
  });

  test('a number takes the limits of its field: degrees for an angle, milliseconds for a time, units for a distance', () => {
    const inputs = pickInputs('OrientAngle = 270', 'Duration = 1500', 'AttackRange = 120', 'MaxHealth = 100');

    assert.deepStrictEqual(inputs.OrientAngle, { kind: 'number', isInteger: false, limits: { min: -360, max: 360, step: 1, unit: '°', hasSlider: true } });
    assert.strictEqual((inputs.Duration as { limits?: { unit?: string } }).limits?.unit, 'ms');
    assert.strictEqual((inputs.AttackRange as { limits?: { unit?: string } }).limits?.unit, 'units');
    assert.deepStrictEqual(inputs.MaxHealth, { kind: 'number', isInteger: false });
  });

  test('the limits come from the field name: seconds, radians, 0 to 1 scalars, distances; a time retail writes in seconds is not milliseconds', () => {
    assert.deepStrictEqual(
      [
        getFieldLimits('FadeInTimeSeconds', false)?.unit,
        getFieldLimits('WindAngleChangeMax', false)?.unit,
        getFieldLimits('CreationChance', false)?.max,
        getFieldLimits('AttackRange', false)?.unit,
        getFieldLimits('HeroRespawnNotificationTimeout', false),
        getFieldLimits('NumBeams', true),
        getFieldLimits('FadeIntime', true)?.step,
        getFieldLimits('Radius', false)?.step,
      ],
      ['s', 'rad', 1, 'units', undefined, undefined, 10, 0.1],
    );
  });

  test("a build time is seconds, as the game reads an object's and an upgrade's, while other times stay milliseconds", () => {
    assert.deepStrictEqual([getFieldLimits('BuildTime', false)?.unit, getFieldLimits('ReloadTime', true)?.unit], ['s', 'ms']);
  });
});

suite('Field controls: the check before a value is written', () => {
  const colour: FieldInput = { kind: 'color', hasAlpha: false };

  test('numbers: a whole number for an Int, any number for a Real', () => {
    const integer: FieldInput = { kind: 'number', isInteger: true };
    const real: FieldInput = { kind: 'number', isInteger: false };

    assert.deepStrictEqual(
      [validateFieldValue(integer, '12'), validateFieldValue(integer, '12.5') !== undefined, validateFieldValue(real, '12.5'), validateFieldValue(real, '1e3') !== undefined, validateFieldValue(real, '') !== undefined],
      [undefined, true, undefined, true, true],
    );
  });

  test('colours: every channel from 0 to 255, each of R, G and B once', () => {
    assert.deepStrictEqual(
      [
        validateFieldValue(colour, 'R:255 G:128 B:0'),
        validateFieldValue(colour, 'R: 255 G: 128 B: 0'),
        validateFieldValue(colour, 'R:256 G:128 B:0'),
        validateFieldValue(colour, 'R:-1 G:128 B:0'),
        validateFieldValue(colour, 'R:1 G:2'),
        validateFieldValue(colour, 'R:1 R:2 B:3'),
        validateFieldValue(colour, '255 128 0'),
        validateFieldValue(colour, 'R:255 G:128 B:0 12'),
        validateFieldValue(colour, 'R:255 G:128 B:0 later'),
      ].map((reason) => reason === undefined),
      [true, true, false, false, false, false, false, true, false],
    );
    assert.match(validateFieldValue(colour, 'R:256 G:128 B:0')!, /256.*0 to 255/);
  });

  test('enums and flags: only the words of the schema, in any casing', () => {
    const enumeration: FieldInput = { kind: 'enum', values: ['PRIMARY', 'SECONDARY'] };
    const flags: FieldInput = { kind: 'flags', values: ['INFANTRY', 'CAVALRY', 'HERO'] };

    assert.deepStrictEqual(
      [validateFieldValue(enumeration, 'primary'), validateFieldValue(enumeration, 'TERTIARY') !== undefined, validateFieldValue(flags, 'INFANTRY hero'), validateFieldValue(flags, 'INFANTRY ARCHER')],
      [undefined, true, undefined, "'ARCHER' is not one of INFANTRY, CAVALRY, HERO"],
    );
  });

  test('coordinates, percentages, Yes and No, and a name of one word', () => {
    assert.deepStrictEqual(
      [
        validateFieldValue({ kind: 'coord' }, 'X:0 Y:-1.5 Z:5') === undefined,
        validateFieldValue({ kind: 'coord' }, 'X:0 Y:1') === undefined,
        validateFieldValue({ kind: 'percent' }, '50%') === undefined,
        validateFieldValue({ kind: 'percent' }, 'fifty%') === undefined,
        validateFieldValue({ kind: 'bool' }, 'yes') === undefined,
        validateFieldValue({ kind: 'bool' }, 'maybe') === undefined,
        validateFieldValue({ kind: 'reference', namespaces: ['Weapon'] }, 'Two Words') === undefined,
        validateFieldValue({ kind: 'text' }, 'anything at all') === undefined,
      ],
      [true, false, true, false, true, false, false, true],
    );
  });
});

suite('Field controls: writing a part back keeps the notation', () => {
  test('a colour keeps its tags, their order and spacing, and a channel written with decimals keeps them', () => {
    const text = 'B: 10 R:255 G:12.5';
    const value = readColorText(text)!;

    assert.strictEqual(writeColorText(text, value, { red: 1, green: 0.5, blue: 0, alpha: 1 }), 'B: 0 R:255 G:127.5');
    assert.strictEqual(writeColorText('R:1 G:2 B:3 A:4', readColorText('R:1 G:2 B:3 A:4')!, { red: 0, green: 0, blue: 0, alpha: 1 }), 'R:0 G:0 B:0 A:255');
    assert.strictEqual(writeColorText('R:1 G:2 B:3 25', readColorText('R:1 G:2 B:3 25')!, { red: 1, green: 1, blue: 1, alpha: 1 }), 'R:255 G:255 B:255 25');
  });

  test('a coordinate keeps its tags and spacing and takes the three numbers', () => {
    assert.deepStrictEqual(readCoordText('X: 1 Y:2.5 Z:-3'), { x: '1', y: '2.5', z: '-3' });
    assert.strictEqual(writeCoordText('X: 1 Y:2.5 Z:-3', { x: '9', y: '8', z: '7' }), 'X: 9 Y:8 Z:7');
  });
});
