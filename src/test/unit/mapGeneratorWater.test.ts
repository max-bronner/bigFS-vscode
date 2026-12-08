import './provideRetailUsage';
import * as assert from 'assert';
import { checkMap, DEFAULT_OBJECT_LIMITS, type MapCheckFacts } from '../../formats/map/mapCheck';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import { readTerrainField } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { HEIGHT_STEP, type ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { buildGeneratedMap } from '../../game/mapgen/world/buildGeneratedMap';
import { validateTerrain } from '../../game/mapgen/terrain/validateTerrain';
import { DEFAULT_GENERATOR_RULES } from '../../game/mapgen/generatorRules';
import type { GenerationSettings } from '../../game/mapgen/generationSettings';
import { getShaped } from './generatorFixtures';

const RULES = DEFAULT_GENERATOR_RULES;

const build = (terrain: ShapedTerrain) =>
  buildGeneratedMap(terrain, {
    mapName: 'Map:Generated',
    factions: [{ faction: 'FactionMen', side: 'Men' }],
    factionSides: new Map([['factionmen', 'Men']]),
  });

suite('Map generator water', () => {
  test('a map with water parses with no problems, holds the 20 shipped chunks, writes back byte for byte, stores its water and plane and passes the map check', function () {
    this.timeout(120_000);
    for (const overrides of [{}, { archetype: 'lakeBasin' }, { players: 4, width: 450, height: 450, seed: 2 }] as Partial<GenerationSettings>[]) {
      const terrain = getShaped(overrides);
      const { bytes, map } = build(terrain);
      const flags = readTerrainField(getMapTerrain(map), 'flags')!;

      assert.deepStrictEqual(map.problems, []);
      assert.strictEqual(map.chunks.length, 20);
      assert.ok(terrain.planes.every((plane, at) => (flags[at] & 1) === plane));
      assert.ok(Buffer.from(writeMap(parseMap(bytes))).equals(Buffer.from(bytes)));
      assert.strictEqual(map.standingWater?.length, terrain.water.standing.length);
      assert.strictEqual(map.rivers?.length ?? 0, terrain.water.ribbons.length);
      assert.ok(map.environment && map.environment.waterMaxAlphaDepth! >= 3);

      const facts: MapCheckFacts = {
        buffered: [],
        castleSites: [],
        minEdgeDistance: RULES.minEdgeDistance,
        heightVariation: RULES.heightVariation,
        claimCellSize: RULES.claimCellSize,
        maxRoadSegments: 4000,
        castle: { radius: RULES.castleRadius, template: 'Fortress' },
        farms: [{ side: 'Men', template: 'Farm', radius: RULES.farmRadius }],
      };
      const report = checkMap(
        {
          objects: map.objects.map((object) => ({
            x: object.x,
            y: object.y,
            template: object.template,
            flags: object.flags,
            properties: object.properties.entries.map(({ key, value }) => ({ key, value })),
          })),
          waypointLinks: [],
          triggerAreas: [],
          scriptListCount: map.scripts.length,
          heights: { ...map.heights!, verticalScale: HEIGHT_STEP, planes: flags },
          water: (map.standingWater ?? []).map((body) => ({ height: body.height, points: body.points })),
          textureTileCount: map.blendTiles?.bitmapTileCount,
          missingTextures: [],
          players: map.sides.map((side) => String(side.entries.find((entry) => entry.key === 'playerName')?.value.value ?? '')),
          mpPositionCount: 8,
        },
        facts,
        DEFAULT_OBJECT_LIMITS,
      );

      assert.deepStrictEqual(
        report.findings.filter((finding) => finding.severity !== 'note').map((finding) => finding.message),
        [],
        JSON.stringify(overrides),
      );
      assert.deepStrictEqual(validateTerrain(terrain, RULES).failures, [], JSON.stringify(overrides));
    }
  });
});
