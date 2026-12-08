import * as assert from 'assert';
import { DEFAULT_BASE_HEIGHT, DEFAULT_BORDER, buildNewMap } from '../../formats/map/mapBuilder';
import { applyMapEdit, type MapEdit } from '../../formats/map/mapEdit';
import { parseMap, type MapFile } from '../../formats/map/mapFile';
import { findScriptReferences } from '../../formats/map/mapScriptRefs';
import { getPlayerName } from '../../formats/map/mapSides';
import { createAwaitedEdits } from '../../webview/map/awaitedEdits';
import { buildAddPlayer, buildRemovePlayer, describeRemoval, getNextPlayerNumber, getPlayableExtent, pickStartSpot } from '../../webview/map/playerEdits';
import type { MapView } from '../../webview/map/protocol';

const FACTIONS = [{ faction: 'FactionMen', side: 'Men' }];

const buildSkirmishMap = (players: number): MapFile =>
  parseMap(
    buildNewMap({
      width: 120,
      height: 100,
      border: DEFAULT_BORDER,
      baseTexture: { name: 'GrassTest01', width: 4 },
      baseHeight: DEFAULT_BASE_HEIGHT,
      players,
      weather: 0,
      mapName: 'Map:Test',
      factions: FACTIONS,
      factionSides: new Map([['factionmen', 'Men']]),
    }),
  );

const toView = (map: MapFile): MapView =>
  ({
    sides: map.sides.map((side) => side.entries.map(({ key, value }) => ({ key, value }))),
    teams: map.teams.map((team) => team.entries.map(({ key, value }) => ({ key, value }))),
    objects: map.objects.map((object) => ({
      index: object.index,
      x: object.x,
      y: object.y,
      z: object.z,
      angle: object.angle,
      flags: object.flags,
      template: object.template,
      properties: object.properties.entries.map(({ key, value }) => ({ key, value })),
    })),
    scriptReferences: findScriptReferences(map),
    scripts: map.scripts,
  }) as MapView;

const listStarts = (map: MapFile) =>
  map.objects.flatMap((object) => {
    const name = String(object.properties.entries.find((entry) => entry.key === 'waypointName')?.value.value ?? '');

    return /_Start$/.test(name) ? [name] : [];
  });

suite('Add player', () => {
  test('the playable area runs from 0 to the boundary, or over the whole map without one', () => {
    assert.deepStrictEqual(getPlayableExtent({ width: 120, height: 100, border: 30, boundaries: [[60, 40]] }), [0, 0, 600, 400]);
    assert.deepStrictEqual(getPlayableExtent({ width: 11, height: 11, border: 1, boundaries: [] }), [-10, -10, 90, 90]);
  });

  test('a new start stands in the middle of an empty map, else as far from the others as the area allows', () => {
    assert.deepStrictEqual(pickStartSpot([0, 0, 1000, 800], []), [500, 400]);
    assert.deepStrictEqual(pickStartSpot([0, 0, 1000, 800], [[200, 200]]), [800, 600]);
  });

  test('adds the next Player_<n> with its team and its start, as one batch', () => {
    const map = buildSkirmishMap(2);
    const view = toView(map);

    assert.strictEqual(getNextPlayerNumber(view), 3);

    const added = buildAddPlayer(view, [0, 0, 600, 400], FACTIONS);

    assert.ok(!('refusal' in added));
    assert.strictEqual(added.batch.label, 'Add player Player_3');

    const after = applyMapEdit(map, { kind: 'batch', edits: added.batch.edits } as MapEdit);

    assert.deepStrictEqual(after.problems, []);
    assert.ok(after.sides.some((side) => getPlayerName(side.entries) === 'Player_3'));
    assert.ok(after.teams.some((team) => team.entries.some((entry) => entry.key === 'teamName' && entry.value.value === 'teamPlayer_3')));
    assert.deepStrictEqual(listStarts(after), ['Player_1_Start', 'Player_2_Start', 'Player_3_Start']);

    const start = after.objects[after.objects.length - 1];

    assert.deepStrictEqual([start.x, start.y], added.spot);
  });

  test('refuses a ninth player, as the game reads eight starts', () => {
    const view = toView(buildSkirmishMap(8));

    assert.deepStrictEqual(buildAddPlayer(view, [0, 0, 600, 400], FACTIONS), {
      refusal: 'The game reads 8 skirmish players at most, Player_1 to Player_8',
    });
  });

  test('Remove after Add gives the players and starts back', () => {
    const map = buildSkirmishMap(3);
    const removed = buildRemovePlayer(toView(map), map.sides.findIndex((side) => getPlayerName(side.entries) === 'Player_1'));

    assert.ok(!('refusal' in removed));

    const after = applyMapEdit(map, removed.edit as MapEdit);

    assert.deepStrictEqual(listStarts(after), ['Player_1_Start', 'Player_2_Start']);
    assert.deepStrictEqual(removed.renamed, [
      ['Player_2', 'Player_1'],
      ['Player_3', 'Player_2'],
    ]);
    assert.strictEqual(getNextPlayerNumber(toView(after)), 3);
  });
});

suite('Remove player notice', () => {
  test('what the page says waits for the editor: it runs once the edit is answered, with the refusal, and once only', () => {
    const awaited = createAwaitedEdits();
    const said: (string | undefined)[] = [];
    const first = awaited.add((error) => said.push(error ?? 'applied'));
    const second = awaited.add((error) => said.push(error ?? 'applied'));

    assert.deepStrictEqual(said, []);
    assert.ok(first < 0 && second < 0 && first !== second);
    assert.strictEqual(awaited.settle(second, 'There is no such player'), true);
    assert.strictEqual(awaited.settle(first), true);
    assert.strictEqual(awaited.settle(first), false);
    assert.strictEqual(awaited.settle(1), false);
    assert.deepStrictEqual(said, ['There is no such player', 'applied']);
  });

  test('the notice says the scripts that went with the player and the ones turned off', () => {
    assert.deepStrictEqual(describeRemoval(0, 0), []);
    assert.deepStrictEqual(describeRemoval(3, 1), [
      'its 3 scripts went with it',
      '1 script was turned off because it named the removed player, its start or its teams',
    ]);
    assert.deepStrictEqual(describeRemoval(0, 2), ['2 scripts were turned off because they named the removed player, its start or its teams']);
  });
});
