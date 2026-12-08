import * as assert from 'assert';
import {
  NAMESPACE_FAMILIES,
  describeNamespace,
  getNamespaceFamily,
} from '../../webview/objectGraph/namespaceStyle';
import { OBJECT_CONCEPTS } from '../../game/objects/objectConcepts';

suite('Namespace style', () => {
  test('weapons, sounds and creation lists, which hashed hues drew alike, fall in families of their own', () => {
    assert.deepStrictEqual(
      ['Weapon', 'AudioEvent', 'ObjectCreationList', 'locomotor', 'Upgrade', 'FXList', 'SpecialPower'].map(
        (namespace) => getNamespaceFamily(namespace).name,
      ),
      ['Combat', 'Sounds', 'Produces', 'Movement', 'Upgrades', 'Look', 'Abilities'],
    );
  });

  test('every family but Other is named as the Overview card it shares a concept with, so the key and the cards say one word', () => {
    const labels = OBJECT_CONCEPTS.map((each) => each.label);

    assert.deepStrictEqual(
      NAMESPACE_FAMILIES.map((family) => family.name).filter((name) => name !== 'Other' && !labels.includes(name)),
      [],
    );
  });

  test('every family is a colour of its own, its hue far enough from the others to tell apart without red and green', () => {
    const greys = NAMESPACE_FAMILIES.filter((family) => family.chroma < 0.5).map((family) => family.chroma);
    const hues = NAMESPACE_FAMILIES.filter((family) => family.chroma >= 0.5).map((family) => family.hue);
    const distances = hues.flatMap((hue, at) =>
      hues.slice(at + 1).map((other) => Math.min(Math.abs(hue - other), 360 - Math.abs(hue - other))),
    );

    assert.deepStrictEqual([new Set(greys).size, Math.min(...distances) >= 45], [greys.length, true]);
  });

  test('a namespace reads as words, a run of capitals kept as one', () => {
    assert.deepStrictEqual(
      ['ObjectCreationList', 'FXList', 'DamageFX', 'ExperienceLevel'].map(describeNamespace),
      ['Object creation list', 'FX list', 'Damage FX', 'Experience level'],
    );
  });
});
