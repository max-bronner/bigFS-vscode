import { diffSplicedBodies, parseMapBody, rebuildBody, type MapBodyDelta, type MapFile, type MapSplice } from './mapFile';
import type { MapTerrain } from './mapTerrain';
import { withTerrain } from './mapTerrainEdit';
import { l10n } from '../../core/l10n';

interface MapStepSide {
  delta: MapBodyDelta | undefined;
  terrain: MapTerrain | undefined;
  source: Uint8Array | undefined;
}

export interface MapEditStep {
  undo(after: MapFile): MapFile;
  redo(before: MapFile): MapFile;
}

export const STALE_STEP_MESSAGE = l10n.t('The map is not the one this undo step was made against, so the step was left out');

const mapStates = new WeakMap<MapFile, object>();

const getMapState = (map: MapFile): object => {
  let state = mapStates.get(map);

  if (!state) {
    state = {};
    mapStates.set(map, state);
  }
  return state;
};

const buildSide = (other: MapFile, side: MapStepSide): MapFile => {
  const body = side.delta ? rebuildBody(other.body, side.delta) : other.body;
  let map: MapFile;

  if (body !== other.body) {
    const parsed = parseMapBody(body, other.compression, side.terrain && other.terrain ? other : undefined);

    map = side.terrain ? withTerrain(parsed, side.terrain) : parsed;
  } else if (side.terrain === other.terrain) {
    map = other;
  } else {
    map = side.terrain ? withTerrain(other, side.terrain) : parseMapBody(body, other.compression);
  }
  return side.source ? { ...map, source: side.source } : map;
};

export const createMapEditStep = (before: MapFile, after: MapFile, splices: readonly MapSplice[]): MapEditStep => {
  const deltas = before.body === after.body ? undefined : diffSplicedBodies(before.body, before.chunks, splices, after.body);
  const beforeSide: MapStepSide = { delta: deltas?.backward, terrain: before.terrain, source: before.source };
  const afterSide: MapStepSide = { delta: deltas?.forward, terrain: after.terrain, source: after.source };
  const beforeState = getMapState(before);
  const afterState = getMapState(after);
  const step = (from: MapFile, fromState: object, side: MapStepSide, sideState: object) => {
    if (getMapState(from) !== fromState) {
      throw new Error(STALE_STEP_MESSAGE);
    }

    const map = buildSide(from, side);

    mapStates.set(map, sideState);
    return map;
  };

  return {
    undo: (current) => step(current, afterState, beforeSide, beforeState),
    redo: (current) => step(current, beforeState, afterSide, afterState),
  };
};
