import * as assert from 'assert';
import { findSageIniProblems } from '../../formats/ini/sageIniProblems';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { writeLightObjectTemplate } from '../../game/objects/definitionTemplates';
import { getFieldLimits } from '../../game/objects/fieldLimits';
import { createLight, createPointLight, fillPointLight, getLightLevel, readLightField } from '../../game/objects/lightDraw';
import { readObjectScene } from '../../game/objects/objectScene';
import { getEffectStateAt, readFxEffect } from '../../formats/particles/fxEffects';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const readScene = (lines: string[]) =>
  readObjectScene(parseSageIni(lines, schema), schema, () => false, () => false, lines);

suite('W3DLightDraw', () => {
  test('a new light object reads back as one warm flickering light', () => {
    const scene = readScene(writeLightObjectTemplate('TestFire'));
    const [light] = scene?.lights ?? [];

    assert.ok(light);
    assert.strictEqual(light.draw, 'ModuleTag_02');
    assert.deepStrictEqual(light.diffuse, [255, 100, 30]);
    assert.strictEqual(light.radius, 100);
    assert.strictEqual(light.intensity, 2);
    assert.strictEqual(light.flickerAmplitude, 0.5);
    assert.strictEqual(light.flickerFrequency, 2);
  });

  test('the light object template has no unknown field or bad value for either game', () => {
    for (const game of ['rotwk', 'bfme2'] as const) {
      const gameSchema = loadSageIniSchema(game);
      const lines = writeLightObjectTemplate('Mod_Light');
      const parsed = parseSageIni(lines, gameSchema);

      assert.deepStrictEqual(findSageIniProblems(parsed, gameSchema).map((each) => each.message), [], game);
      assert.deepStrictEqual(parsed.statements.filter((each) => !each.isKnown).map((each) => each.keyword.text), [], game);
    }
  });

  test('every field of the module is read, a channel left out keeps its value', () => {
    const light = createLight('Tag');
    const lines: [string, string[]][] = [
      ['ambient', ['R:10', 'G:20', 'B:30']],
      ['specular', ['R:1', 'G:2', 'B:3']],
      ['diffuse', ['R:200']],
      ['pulseamplitude', ['0.25']],
      ['pulsefrequency', ['3']],
      ['attachtoboneinanothermodule', ['BONE01']],
      ['modelname', ['Locator']],
    ];

    assert.ok(lines.every(([key, values]) => readLightField(light, key, values)));
    assert.deepStrictEqual(light.ambient, [10, 20, 30]);
    assert.deepStrictEqual(light.specular, [1, 2, 3]);
    assert.deepStrictEqual(light.diffuse, [200, 255, 255]);
    assert.strictEqual(light.pulseAmplitude, 0.25);
    assert.strictEqual(light.bone, 'BONE01');
    assert.strictEqual(readLightField(light, 'nonsense', ['1']), false);
  });

  test('the level holds at 1 without movement, and flickers and pulses the same each time asked', () => {
    const still = createLight('A');
    const moving = createLight('B');

    moving.flickerAmplitude = 0.5;
    moving.flickerFrequency = 2;
    moving.pulseAmplitude = 0.3;
    moving.pulseFrequency = 1;
    assert.strictEqual(getLightLevel(still, 7.3), 1);

    const levels = Array.from({ length: 40 }, (_, at) => getLightLevel(moving, at * 0.1));

    assert.deepStrictEqual(levels, Array.from({ length: 40 }, (_, at) => getLightLevel(moving, at * 0.1)));
    assert.ok(Math.max(...levels) - Math.min(...levels) > 0.3, 'the light moves');
    assert.ok(levels.every((level) => level >= 0 && level <= 1.8 + 1e-9), 'within the amplitudes');
    assert.ok(getLightLevel({ ...moving, flickerAmplitude: 0 }, 0.25) > 1.29);

    const flickering = { ...moving, pulseAmplitude: 0 };
    const flicker = Array.from({ length: 40 }, (_, at) => getLightLevel(flickering, at * 0.1));

    assert.ok(Math.max(...flicker) - Math.min(...flicker) > 0.4, 'the flicker moves the light');
    assert.ok(flicker.every((level) => level >= 0.5 - 1e-9 && level <= 1.5 + 1e-9));
  });

  test('a point light is filled in place with colour scaled by intensity and level', () => {
    const light = createLight('A');

    light.diffuse = [255, 0, 0];
    light.intensity = 2;
    light.radius = 80;

    const out = createPointLight();
    const same = fillPointLight(out, light, 0, 1, 2, 3);

    assert.strictEqual(same, out);
    assert.deepStrictEqual(out.position, [1, 2, 3]);
    assert.deepStrictEqual(out.diffuse, [2, 0, 0]);
    assert.strictEqual(out.radius, 80);
  });

  test('the inspector gets sliders with units for the light fields', () => {
    assert.deepStrictEqual(getFieldLimits('FlickerFrequency', false)?.unit, '/s');
    assert.strictEqual(getFieldLimits('Intensity', false)?.hasSlider, true);
    assert.strictEqual(getFieldLimits('PulseAmplitude', false)?.max, 1);
    assert.strictEqual(getFieldLimits('Radius', false)?.unit, 'units');
  });

  test('a LightPulse carries its radius and its level to light the scene', () => {
    const fields = new Map([
      ['color', [{ text: 'R:255' }, { text: 'G:0' }, { text: 'B:0' }]],
      ['radius', [{ text: '60' }]],
      ['increasetime', [{ text: '100' }]],
      ['decreasetime', [{ text: '100' }]],
    ]) as unknown as Parameters<typeof readFxEffect>[2];
    const pulse = readFxEffect('LightPulse', 0, fields, Number);
    const peak = getEffectStateAt([pulse], 3, 30).flash;

    assert.ok(peak);
    assert.strictEqual(peak.radius, 60);
    assert.ok(Math.abs(peak.level - 1) < 1e-9);
    assert.strictEqual(getEffectStateAt([pulse], 30, 30).flash, undefined);
  });
});
