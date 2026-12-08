import * as assert from 'assert';
import { applyMapEdit, type MapEdit } from '../../formats/map/mapEdit';
import { findChunk, parseMap, writeMap, type MapFile } from '../../formats/map/mapFile';
import { readMapPositions } from '../../formats/map/mapPositions';
import {
  getRelation,
  listSkirmishSides,
  planSkirmishPlayers,
  readPlayerColour,
  readSidesInput,
  setRelation,
  toPlayerColour,
  type SideProperty,
} from '../../formats/map/mapSides';
import { buildMap } from './mapSynth';

const buildNeutralMap = ({ positions = 8, hasPositions = true } = {}): Uint8Array => {
  const names = ['SidesList', 'playerName', 'Teams', 'teamName', 'teamOwner', 'PlayerScriptsList', 'ScriptList', 'MPPositionList', 'MPPositionInfo'];
  const out: number[] = [];
  const u16 = (value: number) => out.push(value & 255, value >> 8);
  const u32 = (value: number) => out.push(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, value >>> 24);
  const str = (text: string) => {
    u16(text.length);
    out.push(...Array.from(text, (char) => char.charCodeAt(0)));
  };
  const key = (name: string, type: number) => u32(((names.indexOf(name) + 1) << 8) | type);
  const chunk = (name: string, version: number, body: () => void) => {
    u32(names.indexOf(name) + 1);
    u16(version);
    const lengthAt = out.length;

    u32(0);
    const start = out.length;

    body();
    const length = out.length - start;

    out.splice(lengthAt, 4, length & 255, (length >>> 8) & 255, (length >>> 16) & 255, length >>> 24);
  };

  out.push(...Array.from('CkMp', (char) => char.charCodeAt(0)));
  u32(names.length);
  names.forEach((name, index) => {
    out.push(name.length, ...Array.from(name, (char) => char.charCodeAt(0)));
    u32(index + 1);
  });
  chunk('SidesList', 6, () => {
    out.push(1);
    u32(1);
    u16(1);
    key('playerName', 3);
    str('');
    u32(0);
  });
  chunk('Teams', 1, () => {
    u32(1);
    u16(2);
    key('teamName', 3);
    str('team');
    key('teamOwner', 3);
    str('');
  });
  chunk('PlayerScriptsList', 1, () => chunk('ScriptList', 1, () => undefined));
  if (hasPositions) {
    chunk('MPPositionList', 0, () => {
      for (let slot = 0; slot < positions; slot++) {
        chunk('MPPositionInfo', 1, () => out.push(1, 1, 1, 255, 255, 255, 255, 0, 0, 0, 0));
      }
    });
  }
  return Uint8Array.from(out);
};

const FACTIONS = ['Men', 'Elves', 'Dwarves', 'Isengard', 'Mordor', 'Wild'].map((side) => ({ faction: `Faction${side}`, side }));

const describeSide = (entries: readonly SideProperty[]) => entries.map(({ key, value }) => `${key}:${value.type}=${String(value.value)}`).join(' ');

const retailSide = (name: string, faction: string) =>
  `playerName:string=${name} playerIsHuman:bool=false playerDisplayName:wide=${name} playerFaction:string=${faction} playerAllies:string= playerEnemies:string=`;

const apply = (map: MapFile, edit: MapEdit) => parseMap(writeMap(applyMapEdit(map, edit)));

suite('Map sides', () => {
  test('Add skirmish players gives a fresh map the sides, teams and positions of a shipped 4-player skirmish map', () => {
    const map = parseMap(buildNeutralMap({ hasPositions: false }));
    const plan = planSkirmishPlayers(readSidesInput(map), 4, FACTIONS);

    assert.ok('edit' in plan);
    const after = apply(map, plan.edit);

    assert.deepStrictEqual(after.problems, []);
    assert.deepStrictEqual(after.sides.map((side) => describeSide(side.entries)), [
      'playerName:string= ',
      retailSide('PlyrCivilian', 'FactionCivilian'),
      retailSide('PlyrCreeps', 'FactionCivilian'),
      ...['Men', 'Elves', 'Dwarves', 'Isengard', 'Mordor', 'Wild'].map((side) => retailSide(`Skirmish${side}`, `Faction${side}`)),
      ...[1, 2, 3, 4].map((player) => retailSide(`Player_${player}`, 'FactionCivilian')),
    ].map((line, index) => (index === 0 ? 'playerName:string=' : line)));
    assert.deepStrictEqual(
      after.teams.slice(1).map((team) => describeSide(team.entries)),
      ['PlyrCivilian', 'PlyrCreeps', 'SkirmishMen', 'SkirmishElves', 'SkirmishDwarves', 'SkirmishIsengard', 'SkirmishMordor', 'SkirmishWild', 'Player_1', 'Player_2', 'Player_3', 'Player_4'].map(
        (owner) => `teamName:string=team${owner} teamOwner:string=${owner} teamIsSingleton:bool=true`,
      ),
    );
    assert.strictEqual(findChunk(after.chunks, 'PlayerScriptsList')!.children!.length, after.sides.length);
    assert.strictEqual(after.scripts.length, after.sides.length);

    const positions = findChunk(after.chunks, 'MPPositionList')!;

    assert.strictEqual(positions.version, 0);
    assert.strictEqual(readMapPositions(after)!.count, 8);
    const first = Buffer.from(after.body.subarray(positions.start + 4, positions.start + 21)).toString('hex');

    assert.strictEqual(first, '01000b000000010101ffffffff00000000');
  });

  test('the edit refuses players past 20, and a map holding them keeps them with their properties', () => {
    const map = parseMap(buildNeutralMap());
    const factions = Array.from({ length: 12 }, (_, at) => ({ faction: `Faction${at}`, side: `Side${at}` }));
    const plan = planSkirmishPlayers(readSidesInput(map), 8, factions);

    assert.ok('refusal' in plan && /20/.test(plan.refusal));

    const four = planSkirmishPlayers(readSidesInput(map), 4, FACTIONS);

    assert.ok('edit' in four);
    const after = apply(map, four.edit);
    const again = planSkirmishPlayers(readSidesInput(after), 6, FACTIONS);

    assert.ok('edit' in again);
    assert.deepStrictEqual(again.sides, ['Player_5', 'Player_6']);
    assert.deepStrictEqual(again.teams, ['teamPlayer_5', 'teamPlayer_6']);
    assert.strictEqual(readMapPositions(apply(after, again.edit))!.count, 8);
  });

  test('Add skirmish players on a map with every player changes nothing', () => {
    const map = parseMap(buildNeutralMap());
    const plan = planSkirmishPlayers(readSidesInput(map), 2, FACTIONS);

    assert.ok('edit' in plan);
    const after = applyMapEdit(map, plan.edit);
    const again = planSkirmishPlayers(readSidesInput(after), 2, FACTIONS);

    assert.ok('edit' in again);
    assert.strictEqual(applyMapEdit(after, again.edit), after);
  });

  test('a player whose name is taken without case is refused, as the game matches names so', () => {
    const map = parseMap(buildMap());

    assert.throws(
      () => applyMapEdit(map, { kind: 'sideAdd', properties: [{ key: 'playerName', value: { type: 'string', value: 'GONDOR' } }] }),
      /already/,
    );
    assert.throws(
      () => applyMapEdit(map, { kind: 'sideAdd', properties: [{ key: 'playerName', value: { type: 'string', value: 'Two words' } }] }),
      /without a space/,
    );
  });

  test('a map whose script lists do not pair with its players is given no player', () => {
    const map = parseMap(buildNeutralMap());
    const unpaired: MapFile = { ...map, sides: [...map.sides, map.sides[0]] };

    assert.throws(
      () => applyMapEdit(unpaired, { kind: 'sideAdd', properties: [{ key: 'playerName', value: { type: 'string', value: 'Player_1' } }] }),
      /pair/,
    );
  });

  test('a short positions list is filled to 8 and an unedited save writes the bytes read', () => {
    const bytes = buildNeutralMap({ positions: 3 });
    const map = parseMap(bytes);

    assert.deepStrictEqual(Buffer.from(writeMap(map)), Buffer.from(bytes));
    assert.strictEqual(readMapPositions(apply(map, { kind: 'mpPositions', count: 8 }))!.count, 8);
  });

  test('one skirmish player per side, named for the first template of it, as some ROTWK maps name FactionTutorial', () => {
    const sides = listSkirmishSides(2, [
      { faction: 'FactionTutorial', side: 'Men' },
      { faction: 'FactionMen', side: 'Men' },
      { faction: 'FactionArnor', side: 'Arnor' },
    ]);

    assert.deepStrictEqual(sides.slice(3, 5), [
      { name: 'SkirmishMen', faction: 'FactionTutorial' },
      { name: 'SkirmishArnor', faction: 'FactionArnor' },
    ]);
    assert.deepStrictEqual(sides.slice(5).map((side) => side.name), ['Player_1', 'Player_2']);
  });

  test('relations and colours are read and set by name', () => {
    const side: SideProperty[] = [
      { key: 'playerAllies', value: { type: 'string', value: 'Player_2  Player_3' } },
      { key: 'playerEnemies', value: { type: 'string', value: 'PlyrCreeps' } },
      { key: 'playerColor', value: { type: 'int', value: -10197916 } },
    ];

    assert.strictEqual(getRelation(side, 'player_3'), 'ally');
    assert.strictEqual(getRelation(side, 'PlyrCreeps'), 'enemy');
    assert.strictEqual(getRelation(side, 'Player_4'), 'neutral');
    assert.deepStrictEqual(setRelation(side, 'Player_3', 'enemy'), { playerAllies: 'Player_2', playerEnemies: 'PlyrCreeps Player_3' });
    assert.deepStrictEqual(setRelation(side, 'PlyrCreeps', 'neutral'), { playerAllies: 'Player_2 Player_3', playerEnemies: '' });
    assert.strictEqual(readPlayerColour(side), '#646464');
    assert.strictEqual(toPlayerColour('#ff0000', -10197916), (0xffff0000 | 0) >> 0);
    assert.strictEqual(toPlayerColour('#0000ff'), 255);
  });
});
