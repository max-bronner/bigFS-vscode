import * as assert from 'assert';
import { DEFAULT_BASE_HEIGHT, DEFAULT_BORDER, buildNewMap } from '../../formats/map/mapBuilder';
import { applyMapEdit, type MapEdit } from '../../formats/map/mapEdit';
import { parseMap, type MapFile } from '../../formats/map/mapFile';
import { findScriptReferences } from '../../formats/map/mapScriptRefs';
import type { MapView } from '../../webview/map/protocol';
import { buildAddTeam, buildDeleteTeam } from '../../webview/map/teamEdits';
import { buildScriptedMap, text } from './mapScriptSynth';

const TEAM = 3;
const WAYPOINT = 7;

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
  }) as MapView;

const readMap = () =>
  parseMap(
    buildScriptedMap({
      waypoints: ['Gate'],
      owned: ['North/Raiders', 'North/teamNorth', 'South/Raiders', 'NORTH/raiders', 'Raiders', 'scouts'],
      sides: ['', 'North', 'South'],
      teams: [
        { name: 'team', owner: '' },
        { name: 'teamNorth', owner: 'North' },
        { name: 'Raiders', owner: 'North' },
        { name: 'Raiders', owner: 'South' },
        { name: 'Scouts', owner: 'North' },
      ],
      slots: [[], [{ script: 'Send', actions: [{ name: 'MOVE_TEAM_TO', parameters: [text(TEAM, 'Raiders'), text(WAYPOINT, 'Gate')] }] }], []],
    }),
  );

const listTeams = (map: MapFile) =>
  map.teams.map((team) => team.entries.filter((entry) => entry.key === 'teamOwner' || entry.key === 'teamName').map((entry) => String(entry.value.value)).join('/'));

const listOwners = (map: MapFile) =>
  map.objects.flatMap((object) => object.properties.entries.filter((entry) => entry.key === 'originalOwner').map((entry) => String(entry.value.value)));

suite('Map team edits', () => {
  test("deleting a team moves the objects it starts with to its player's default team, and counts the scripts naming it", () => {
    const map = readMap();
    const deleted = buildDeleteTeam(toView(map), 2);

    assert.ok(!('refusal' in deleted));
    assert.strictEqual(deleted.batch.label, 'Delete team Raiders');
    assert.strictEqual(deleted.scripts, 1);

    const after = applyMapEdit(map, deleted.batch);

    assert.deepStrictEqual(after.problems, []);
    assert.deepStrictEqual(listTeams(after), ['team/', 'teamNorth/North', 'Raiders/South', 'Scouts/North']);
    assert.deepStrictEqual(listOwners(after), ['North/teamNorth', 'North/teamNorth', 'South/Raiders', 'North/teamNorth', 'Raiders', 'scouts']);
  });

  test('a bare team names the one team of its name, in any case', () => {
    const map = readMap();
    const deleted = buildDeleteTeam(toView(map), 4);

    assert.ok(!('refusal' in deleted));
    assert.deepStrictEqual(listOwners(applyMapEdit(map, deleted.batch)).slice(-1), ['North/teamNorth']);
  });

  test("a player's default team stays, and a player without one hands the objects to the neutral player", () => {
    const view = toView(readMap());

    assert.deepStrictEqual(buildDeleteTeam(view, 1), {
      refusal: 'The default team of North keeps its name: the game finds it as teamNorth.',
    });

    const south = buildDeleteTeam(view, 3);

    assert.ok(!('refusal' in south));
    assert.deepStrictEqual(
      (south.batch as Extract<MapEdit, { kind: 'batch' }>).edits.slice(1),
      [{ kind: 'property', owner: { object: 3 }, key: 'originalOwner', value: { type: 'string', value: '/team' } }],
    );
  });

  test('a new team needs a plain name no team has, in any case', () => {
    const view = toView(readMap());

    assert.deepStrictEqual(buildAddTeam(view, 'North', 'raiders'), { refusal: 'A team is called raiders already.' });
    assert.deepStrictEqual(buildAddTeam(view, 'North', 'North/Riders'), { refusal: 'A team name is plain ASCII, without a slash.' });
    assert.deepStrictEqual(buildAddTeam(view, 'North', ' Riders '), { kind: 'teamAdd', name: 'Riders', owner: 'North', label: 'Add team Riders' });
  });
});

suite('Map light edits', () => {
  test('each of the nine lights of each time of day takes its ambient, colour and direction', () => {
    const map = parseMap(
      buildNewMap({
        width: 120,
        height: 100,
        border: DEFAULT_BORDER,
        baseTexture: { name: 'GrassTest01', width: 4 },
        baseHeight: DEFAULT_BASE_HEIGHT,
        players: 2,
        weather: 0,
        mapName: 'Map:Test',
        factions: [],
        factionSides: new Map(),
      }),
    );
    const after = applyMapEdit(map, { kind: 'light', config: 2, light: 4, field: 'color', value: [0.25, 0.5, 0.75] });

    assert.deepStrictEqual(after.lighting!.allLights[2][4].color, [0.25, 0.5, 0.75]);
    assert.deepStrictEqual(after.lighting!.allLights[2][3], map.lighting!.allLights[2][3]);
    assert.deepStrictEqual(after.lighting!.allLights[2][5], map.lighting!.allLights[2][5]);
    assert.deepStrictEqual(after.lighting!.allLights[2][4].ambient, map.lighting!.allLights[2][4].ambient);
    assert.throws(() => applyMapEdit(map, { kind: 'light', config: 0, light: 9, field: 'color', value: [1, 1, 1] }), /no such lighting/);
    assert.throws(() => applyMapEdit(map, { kind: 'light', config: 0, field: 'shadow' as 'color', value: [1, 1, 1] }), /no such lighting/);
  });
});
