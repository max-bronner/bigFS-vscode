import type { MapFile } from '../../formats/map/mapFile';
import { readTerrainField } from '../../formats/map/mapTerrain';
import { getMapTerrain } from '../../formats/map/mapTerrainEdit';
import { getRiverOutline } from '../mapdebug/createDebugChecker';
import { getVerticalScale } from '../terrain/verticalScale';
import type { SurveyMapInput } from './surveyMap';

const measureMiddleLine = (lines: readonly { a: readonly [number, number]; b: readonly [number, number] }[]): number =>
  lines.slice(1).reduce((total, { a, b }, at) => {
    const before = lines[at];

    return total + Math.hypot((a[0] + b[0] - before.a[0] - before.b[0]) / 2, (a[1] + b[1] - before.a[1] - before.b[1]) / 2);
  }, 0);

const START_NAME = /^Player_\d+_Start$/i;

export const readMapSurveyInput = (map: MapFile, isHarvestable?: (template: string) => boolean): SurveyMapInput | undefined => {
  const { heights } = map;

  if (!heights) {
    return undefined;
  }
  let planes: ArrayLike<number> | undefined;

  try {
    planes = readTerrainField(getMapTerrain(map), 'flags');
  } catch {
    planes = undefined;
  }
  const starts = map.objects.flatMap((object) => {
    const name = object.properties.entries.find((entry) => entry.key === 'waypointName')?.value.value;

    return typeof name === 'string' && START_NAME.test(name) ? [{ name, point: [object.x, object.y] as [number, number] }] : [];
  });

  starts.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return {
    width: heights.width,
    height: heights.height,
    border: heights.border,
    boundaries: heights.boundaries,
    samples: heights.samples,
    verticalScale: getVerticalScale(heights.sampleBytes),
    planes,
    water: [
      ...(map.standingWater ?? []).map((body) => ({ height: body.height, points: body.points, isRiver: false })),
      ...(map.rivers ?? []).filter((river) => river.lines.length >= 2).map((river) => ({ height: river.height, points: getRiverOutline(river.lines), isRiver: true })),
    ],
    starts: starts.map(({ point }) => point),
    textures: map.blendTiles,
    objects: map.objects.filter((object) => !START_NAME.test(String(object.properties.entries.find((entry) => entry.key === 'waypointName')?.value.value ?? ''))),
    waterLooks: (map.standingWater ?? []).map((body) => `${body.fxShader.toLowerCase()} ${body.depthColors.toLowerCase()}`),
    riverCount: map.rivers?.length ?? 0,
    waveCount: map.waves?.length ?? 0,
    riverWidths: (map.rivers ?? []).flatMap((river) => river.lines.map(({ a, b }) => Math.hypot(a[0] - b[0], a[1] - b[1]))),
    riverLength: (map.rivers ?? []).reduce((total, river) => total + measureMiddleLine(river.lines), 0),
    fordSegments: (map.rivers ?? []).filter((river) => /^ford/i.test(river.name)).length,
    isHarvestable,
  };
};
