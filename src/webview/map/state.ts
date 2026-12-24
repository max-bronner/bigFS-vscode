import { EMPTY_HIDE_LOCK_INDEX, createHideLockState } from './hideLock';
import type { HideLockIndex, HideLockState } from './hideLock';
import type { MapMode } from './modeText';
import type { MapThingId, SelectionCombine } from './mapSelection';
import type { MoveAxis } from './moveAxis';
import type { GizmoAxis } from './objectGizmo';
import type { HeightsView, MapView, ObjectView, TerrainView } from './protocol';

export type MapDrag =
  | {
      kind: 'objects';
      indexes: number[];
      from: [number, number];
      pressedAt: [number, number];
      origins: [number, number][];
      zOrigins: number[];
      axis: MoveAxis;
      shownAxis: MoveAxis;
      rise: number;
      last?: { at: [number, number]; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean };
      clicked: MapThingId;
      combine: SelectionCombine;
      moved: boolean;
      isArrow?: boolean;
    }
  | { kind: 'vertex'; area: number; vertex: number; origin: [number, number]; moved: boolean }
  | {
      kind: 'ring';
      centre: [number, number];
      radius: number;
      indexes: number[];
      origins: ObjectView[];
      lastAngle: number;
      turn: number;
      shownTurn: number;
      pressedAt: [number, number];
      moved: boolean;
    }
  | {
      kind: 'box';
      from: [number, number];
      to: [number, number];
      combine: SelectionCombine;
      clicked: MapThingId | undefined;
      moved: boolean;
    };

export interface ReliefSurface {
  surface: HTMLCanvasElement;
  low: number;
  high: number;
}

export interface MapLayers {
  objects: boolean;
  markers: boolean;
  waypoints: boolean;
  links: boolean;
  starts: boolean;
  areas: boolean;
  boundary: boolean;
  playground: boolean;
  waterBorders: boolean;
}

export type AreaNameMode = 'selected' | 'hovered' | 'all';

export interface MapState {
  map: MapView;
  heights: HeightsView | undefined;
  terrain: TerrainView | undefined;
  selection: Set<MapThingId>;
  layers: MapLayers;
  relief: ReliefSurface | undefined;
  readOnly: boolean;
  mode: MapMode | undefined;
  areaNames: AreaNameMode;
  drag: MapDrag | undefined;
  hotHandle: GizmoAxis | 'ring' | undefined;
  pendingSelection: number[] | undefined;
  pendingArrival: (() => void) | undefined;
  hideLock: HideLockState;
  hideLockIndex: HideLockIndex;
  isCliffTextureCleared: boolean;
}

const EMPTY_MAP: MapView = {
  compression: 'none',
  worldInfo: [],
  timeOfDay: undefined,
  lights: undefined,
  teams: [],
  scripts: [],
  cameras: [],
  triggerAreas: [],
  waypointLinks: [],
  sides: [],
  objects: [],
  scriptReferences: [],
  water: [],
  rivers: [],
  waves: [],
  allLights: undefined,
  environment: undefined,
  chunks: [],
  problems: [],
};

export const state: MapState = {
  map: EMPTY_MAP,
  heights: undefined,
  terrain: undefined,
  selection: new Set(),
  layers: {
    objects: true,
    markers: true,
    waypoints: true,
    links: true,
    starts: true,
    areas: true,
    boundary: true,
    playground: true,
    waterBorders: false,
  },
  relief: undefined,
  readOnly: false,
  mode: undefined,
  areaNames: 'hovered',
  drag: undefined,
  hotHandle: undefined,
  pendingSelection: undefined,
  pendingArrival: undefined,
  hideLock: createHideLockState(),
  hideLockIndex: EMPTY_HIDE_LOCK_INDEX,
  isCliffTextureCleared: false,
};
