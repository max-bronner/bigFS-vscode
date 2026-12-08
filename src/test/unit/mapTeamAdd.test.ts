import * as assert from 'assert';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { parseMap } from '../../formats/map/mapFile';
import { buildMap } from './mapSynth';

const buildMapWithTrailingTeamBytes = () => {
  const body = buildMap();
  const teams = parseMap(body).chunks.find((chunk) => chunk.name === 'Teams')!;
  const grown = new Uint8Array(body.length + 4);

  grown.set(body.subarray(0, teams.end));
  grown.set([1, 2, 3, 4], teams.end);
  grown.set(body.subarray(teams.end), teams.end + 4);
  new DataView(grown.buffer).setUint32(teams.start - 4, teams.end - teams.start + 4, true);
  return grown;
};

const readTeamNames = (map: ReturnType<typeof parseMap>) =>
  map.teams.map((team) => team.entries.find((entry) => entry.key === 'teamName')?.value.value);

suite('Map team add', () => {
  test('a Teams chunk with bytes after its last team is kept as read, and a new team refused', () => {
    const map = parseMap(buildMapWithTrailingTeamBytes());

    assert.deepStrictEqual(readTeamNames(map), ['teamGondor']);
    assert.throws(() => applyMapEdit(map, { kind: 'teamAdd', name: 'teamGondor_1', owner: 'Gondor' }), /could not be read/);
  });

  test('a team name with a slash is refused, as an owner reads as player/team', () => {
    const map = parseMap(buildMap());

    assert.throws(() => applyMapEdit(map, { kind: 'teamAdd', name: 'team/Gondor', owner: 'Gondor' }), /slash/);
  });

  test('a batch adding a team and an object in it writes both chunks, which read back', () => {
    const map = parseMap(buildMap());
    const after = parseMap(
      applyMapEdit(map, {
        kind: 'batch',
        label: 'Add GondorFighter',
        edits: [
          { kind: 'teamAdd', name: 'teamGondor_1', owner: 'Gondor' },
          { kind: 'objectAdd', template: 'GondorFighter', x: 30, y: 40, angle: 0, properties: [{ key: 'originalOwner', value: { type: 'string', value: 'Gondor/teamGondor_1' } }] },
        ],
      }).body,
    );

    assert.deepStrictEqual(readTeamNames(after), ['teamGondor', 'teamGondor_1']);
    assert.strictEqual(after.objects.length, map.objects.length + 1);

    const added = after.objects[after.objects.length - 1];

    assert.deepStrictEqual([added.template, added.x, added.y], ['GondorFighter', 30, 40]);
    assert.deepStrictEqual(
      added.properties.entries.find((entry) => entry.key === 'originalOwner')?.value,
      { type: 'string', value: 'Gondor/teamGondor_1' },
    );
  });
});
