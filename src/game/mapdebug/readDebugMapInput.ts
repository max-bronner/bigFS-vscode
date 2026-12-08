import { FALLBACK_CASTLE_RADIUS } from '../../formats/map/mapCheck';
import type { MapFile } from '../../formats/map/mapFile';
import { readTerrainField } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { getVerticalScale } from '../terrain/verticalScale';
import { getRiverOutline, type DebugMapInput } from './createDebugChecker';

const START_NAME = /^Player_\d+_Start$/i;

export const readDebugMapInput = (map: MapFile, castleRadius = FALLBACK_CASTLE_RADIUS): DebugMapInput | undefined => {
  if (!map.heights) {
    return undefined;
  }
  const terrain = getMapTerrain(map);
  const flags = readTerrainField(terrain, 'flags');

  return {
    heights: { ...map.heights, verticalScale: getVerticalScale(map.heights.sampleBytes), planes: flags },
    terrainVersion: 0,
    textures: map.blendTiles,
    water: map.standingWater ?? [],
    rivers: (map.rivers ?? []).map((river) => getRiverOutline(river.lines)),
    objects: map.objects,
    starts: map.objects.flatMap((object) => {
      const name = object.properties.entries.find((entry) => entry.key === 'waypointName')?.value.value;

      return typeof name === 'string' && START_NAME.test(name) ? [{ name, x: object.x, y: object.y }] : [];
    }),
    castleRadius,
  };
};
