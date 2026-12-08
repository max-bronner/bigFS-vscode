import type { MapEdit } from '../../formats/map/mapEdit';
import { planRemovePlayer } from '../../formats/map/mapPlayerRemoval';
import {
  MAX_SKIRMISH_PLAYERS,
  getPlayerName,
  getPlayerNumber,
  getStartWaypointName,
  planSkirmishPlayers,
  type SkirmishFaction,
} from '../../formats/map/mapSides';
import { CELL_SIZE } from '../../game/terrain/terrainChunk';
import { isStart } from './mapModel';
import type { HeightsView, MapView } from './protocol';
import type { LabelledEdits } from './selectionEdits';
import { buildAddWaypoint, findWaypointByName } from './waypointEdits';
import { l10n } from '../../core/l10n';

export type PlayableExtent = readonly [number, number, number, number];

const START_EDGE_MARGIN = 200;

const START_GRID = 12;

export const getPlayableExtent = (heights: Pick<HeightsView, 'width' | 'height' | 'border' | 'boundaries'>): PlayableExtent => {
  const [boundaryX, boundaryY] = heights.boundaries[0] ?? [];

  if (boundaryX && boundaryY) {
    return [0, 0, boundaryX * CELL_SIZE, boundaryY * CELL_SIZE];
  }

  const origin = -heights.border * CELL_SIZE;

  return [origin, origin, origin + (heights.width - 1) * CELL_SIZE, origin + (heights.height - 1) * CELL_SIZE];
};

export const pickStartSpot = (extent: PlayableExtent, starts: readonly (readonly [number, number])[]): [number, number] => {
  const [minX, minY, maxX, maxY] = extent;
  const marginX = Math.min(START_EDGE_MARGIN, (maxX - minX) / 4);
  const marginY = Math.min(START_EDGE_MARGIN, (maxY - minY) / 4);
  const middle: [number, number] = [(minX + maxX) / 2, (minY + maxY) / 2];

  if (!starts.length) {
    return middle;
  }

  let best = middle;
  let bestDistance = -1;

  for (let row = 0; row <= START_GRID; row++) {
    for (let column = 0; column <= START_GRID; column++) {
      const x = minX + marginX + ((maxX - minX - 2 * marginX) * column) / START_GRID;
      const y = minY + marginY + ((maxY - minY - 2 * marginY) * row) / START_GRID;
      const distance = Math.min(...starts.map(([sx, sy]) => Math.hypot(x - sx, y - sy)));

      if (distance > bestDistance) {
        best = [x, y];
        bestDistance = distance;
      }
    }
  }
  return best;
};

export const getNextPlayerNumber = (map: Pick<MapView, 'sides'>): number => {
  const numbers = new Set(map.sides.map((side) => getPlayerNumber(getPlayerName(side) ?? '')));
  let number = 1;

  while (numbers.has(number)) {
    number++;
  }
  return number;
};

export const buildAddPlayer = (
  map: MapView,
  extent: PlayableExtent,
  factions: readonly SkirmishFaction[],
): { batch: LabelledEdits; player: string; spot: [number, number] | undefined } | { refusal: string } => {
  const number = getNextPlayerNumber(map);

  if (number > MAX_SKIRMISH_PLAYERS) {
    return { refusal: l10n.t('The game reads {0} skirmish players at most, Player_1 to Player_{1}', MAX_SKIRMISH_PLAYERS, MAX_SKIRMISH_PLAYERS) };
  }

  const plan = planSkirmishPlayers({ sides: map.sides, teams: map.teams }, number, factions);

  if ('refusal' in plan) {
    return plan;
  }

  const name = getStartWaypointName(number);
  const player = `Player_${number}`;
  const edits: MapEdit[] = [...plan.edit.edits];
  let spot: [number, number] | undefined;

  if (!findWaypointByName(map.objects, name)) {
    spot = pickStartSpot(
      extent,
      map.objects.filter(isStart).map((start) => [start.x, start.y] as const),
    );

    const start = buildAddWaypoint(map, { x: spot[0], y: spot[1], name });

    if ('refusal' in start) {
      return start;
    }
    edits.push(...start.edits);
  }
  return { batch: { edits, label: l10n.t('Add player {0}', player) }, player, spot };
};

export const describeRemoval = (ownScripts: number, turnedOff: number): string[] => [
  ...(ownScripts ? [ownScripts === 1 ? l10n.t('its script went with it') : l10n.t('its {0} scripts went with it', ownScripts)] : []),
  ...(turnedOff
    ? [
        turnedOff === 1
          ? l10n.t('1 script was turned off because it named the removed player, its start or its teams')
          : l10n.t('{0} scripts were turned off because they named the removed player, its start or its teams', turnedOff),
      ]
    : []),
];

export const buildRemovePlayer = (map: MapView, index: number): ReturnType<typeof planRemovePlayer> =>
  planRemovePlayer({ sides: map.sides, teams: map.teams, objects: map.objects, references: map.scriptReferences, scripts: map.scripts }, index);
