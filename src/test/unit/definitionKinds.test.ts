import * as assert from 'assert';
import { loadSageIniSchema } from './loadSageIniSchema';
import { describeDefinitionKind, listCreatableKinds, listDefinitionKinds } from '../../game/objects/definitionKinds';
import { listPaletteDefinitions } from '../../webview/objectGraph/paletteBlocks';
import { orderPaletteEntries } from '../../webview/shared/plane/palette';

const schema = loadSageIniSchema();

const COMMON = [
  'Object',
  'ChildObject',
  'ObjectReskin',
  'Weapon',
  'Armor',
  'Locomotor',
  'FXList',
  'FXParticleSystem',
  'ObjectCreationList',
  'Upgrade',
  'Science',
  'SpecialPower',
  'CommandButton',
  'CommandSet',
  'CrateData',
  'ModifierList',
  'AudioEvent',
  'Multisound',
  'DamageFX',
  'ExperienceLevel',
  'PlayerTemplate',
  'MappedImage',
  'DialogEvent',
  'MusicTrack',
  'StreamedSound',
  'Rank',
  'AutoResolveArmor',
  'AutoResolveWeapon',
];

suite('Definition kinds', () => {
  test('a new definition is offered only of the kinds the game names, every kind while nothing is indexed', () => {
    const schema = loadSageIniSchema();
    const named = new Set(['weapon', 'upgrade']);
    const creatable = listCreatableKinds(schema, (namespace) => (named.has(namespace.toLowerCase()) ? 3 : 0));

    assert.deepStrictEqual(creatable, ['Upgrade', 'Weapon']);
    assert.deepStrictEqual(listCreatableKinds(schema, () => 0), listDefinitionKinds(schema));
  });

  test('every kind the schema reads at file scope is listed, each with a one-line description', () => {
    const kinds = listDefinitionKinds(schema);

    assert.strictEqual(kinds.length, 132);
    assert.ok(kinds.includes('Weapon') && kinds.includes('MissionObjectiveList'));
    assert.deepStrictEqual(
      kinds.filter((kind) => !describeDefinitionKind(kind).trim() || /\n/.test(describeDefinitionKind(kind))),
      [],
    );
  });

  test('the kinds modders write most say what they are for, the rest where the game keeps them', () => {
    const generic = /^A \S+ block[,;]/;

    assert.deepStrictEqual(
      COMMON.filter((kind) => generic.test(describeDefinitionKind(kind))),
      [],
    );
    assert.strictEqual(describeDefinitionKind('GameData'), 'A GameData block, as the game keeps them in data/ini/gamedata.ini');
    assert.strictEqual(describeDefinitionKind('StrategicHUD'), 'A StrategicHUD block; the inspector fills in its fields');
  });

  test('the palette groups the kinds by the family the plane draws them in, the common ones first in each', () => {
    const listed = listPaletteDefinitions(['Weapon', 'GameData', 'Armor', 'AutoResolveArmor', 'Upgrade', 'AudioEvent', 'Rank']);

    assert.deepStrictEqual(
      listed.map((each) => `${each.family.name}: ${each.keyword}`),
      ['Combat: Armor', 'Combat: AutoResolveArmor', 'Combat: Weapon', 'Upgrades: Rank', 'Upgrades: Upgrade', 'Sounds: AudioEvent', 'Other: GameData'],
    );
  });

  test('a search finds a kind by its keyword first, then by what it is for', () => {
    const entries = listPaletteDefinitions(listDefinitionKinds(schema)).map(({ keyword, family, description }) => ({
      label: keyword,
      detail: description,
      group: family.name,
    }));

    assert.strictEqual(orderPaletteEntries(entries, 'weapon')[0].label, 'Weapon');
    assert.ok(orderPaletteEntries(entries, 'treasure').some((entry) => entry.label === 'CrateData'));
  });
});
