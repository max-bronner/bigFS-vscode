import type { Dict, MapFile } from '../../formats/map/mapFile';
import { countMapPositions } from '../../formats/map/mapPositions';
import { toPassabilityView } from './terrainSync';
import { toWaterViews } from './waterSync';
import { markSounds } from '../../formats/map/mapScriptSounds';
import { findScriptReferences } from '../../formats/map/mapScriptRefs';
import { getVerticalScale } from '../../game/terrain/verticalScale';
import type {
  DictEntryView,
  MapMessage,
  PlaygroundRequest,
  TerrainView,
} from '../../webview/map/protocol';

const toEntryViews = (dict: Dict | undefined): DictEntryView[] =>
  (dict?.entries ?? []).map(({ key, value }) => ({ key, value }));

const toTerrainView = (map: MapFile): TerrainView | undefined =>
  map.heights && {
    verticalScale: getVerticalScale(map.heights.sampleBytes),
    textures: map.blendTiles && {
      tiles: map.blendTiles.tiles,
      blends: map.blendTiles.blends,
      extraBlends: map.blendTiles.extraBlends,
      cliffs: map.blendTiles.cliffs,
      textureClasses: map.blendTiles.textureClasses,
      blendRecords: map.blendTiles.blendRecords,
      cliffRecords: map.blendTiles.cliffRecords,
    },
    ...toWaterViews(map),
    lights: map.lighting?.terrainLights,
    objectLights: map.lighting?.objectLights,
    overbright: map.lighting?.overbright,
    noCloudFactor: map.lighting?.noCloudFactor,
    environment: map.environment,
    passability: toPassabilityView(map),
  };

export const toMapMessage = (
  map: MapFile,
  withHeights: boolean,
  readOnly: boolean,
  templates: string[] | undefined,
  fxLists?: string[],
  playgrounds?: PlaygroundRequest[],
): MapMessage => ({
  kind: 'map',
  readOnly,
  templates,
  fxLists,
  playgrounds,
  map: {
    compression: map.compression,
    worldInfo: toEntryViews(map.worldInfo),
    timeOfDay: map.lighting?.timeOfDay,
    lights: map.lighting?.terrainSuns,
    teams: map.teams.map(toEntryViews),
    scripts: map.scripts.map(markSounds),
    triggerAreas: map.triggerAreas.map(({ name, id, points }) => ({
      name,
      id,
      points,
    })),
    waypointLinks: map.waypointLinks,
    sides: map.sides.map(toEntryViews),
    objects: map.objects.map((object) => ({
      index: object.index,
      x: object.x,
      y: object.y,
      z: object.z,
      angle: object.angle,
      flags: object.flags,
      template: object.template,
      properties: toEntryViews(object.properties),
    })),
    scriptReferences: findScriptReferences(map),
    water: (map.standingWater ?? []).map(({ name, height, points }) => ({ name, height, points: points.length })),
    rivers: (map.rivers ?? []).map(({ name, height, lines }) => ({ name, height, points: lines.length })),
    waves: (map.waves ?? []).map(({ name, points }) => ({ name, height: undefined, points: points.length })),
    allLights: map.lighting?.allLights,
    lightingFacts: map.lighting && { shadowColor: map.lighting.shadowColor, noCloudFactor: map.lighting.noCloudFactor },
    environment: map.environment,
    chunks: map.chunks.map((chunk) => ({
      name: chunk.name,
      version: chunk.version,
      size: chunk.end - chunk.start,
    })),
    problems: map.problems,
    mpPositionCount: countMapPositions(map),
  },
  heights:
    withHeights && map.heights
      ? {
          width: map.heights.width,
          height: map.heights.height,
          border: map.heights.border,
          boundaries: map.heights.boundaries,
          samples: map.heights.samples,
        }
      : undefined,
  terrain: withHeights ? toTerrainView(map) : undefined,
});
