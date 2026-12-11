import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { DictValue } from '../../formats/map/mapFile';
import type { MapEdit } from '../../formats/map/mapEdit';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import { isInsidePolygon } from '../../formats/map/mapGround';
import { createObjectLimitTally } from '../../formats/map/objectLimitTally';
import type { ObjectLimitTally } from '../../formats/map/objectLimitTally';
import { hashPoint } from '../../game/mapgen/noise';
import { findBand } from '../../game/mapbrush/brushBands';
import { SCATTER_BOUNDS } from '../../game/mapbrush/mapBrush';
import type { BrushBands } from '../../game/mapbrush/mapBrush';
import { pairRoadSegments } from '../../game/terrain/roadMesh';
import { getSurfaceHeight, getSurfaceNormal } from '../../game/terrain/terrainSurface';
import { getMixSeed } from '../../game/terrain/textureMix';
import { createBandRuler } from './brush/bandRuler';
import type { BandRuler } from './brush/bandRuler';
import { BRUSH_SIZES } from './brush/brushCore';
import type { BrushSettings, CellRect } from './brush/brushCore';
import { createBrushEngine } from './brush/brushEngine';
import type { BrushCursor } from './brush/brushCursor';
import type { BrushEngine, BrushPoint, BrushStrokeTarget } from './brush/brushEngine';
import type { ClassWidths } from './brush/classWidths';
import { createSpatialHash, getDabSeed, planScatterDab, planScatterErase } from './brush/scatter';
import type { ScatterGround, ScatterPlacement, SpatialHash } from './brush/scatter';
import type { GhostMarker, ScatterGhost } from './brush/scatterGhost';
import { createTexturePaint } from './brush/texturePaint';
import { getCheckFacts } from './mapCheckView';
import { isWaypoint, roundTo } from './mapModel';
import { READ_ONLY_NOTICE } from './messaging';
import type { ObjectView } from './protocol';
import { NEUTRAL_OWNER, getNextUniqueNumber, getPlacedProperties } from './selectionEdits';
import { state } from './state';
import type { ScatterToolOptions } from './scatterToolOptions';
import { l10n } from '../../core/l10n';

export interface ScatterTerrainHost {
  onChange(rect: CellRect): void;
  sendWithPatch(patch: TerrainPatch, edits: MapEdit[], label: string): void;
  classWidths: ClassWidths;
  setTextureClasses(classes: MapTextureClass[]): void;
}

export interface ScatterToolHost {
  terrain?: ScatterTerrainHost;
  options: ScatterToolOptions;
  send(edits: MapEdit[], label: string): void;
  onGhostChanged(): void;
  onCursorChanged(): void;
  notify(message: string): void;
  withdraw?(message: string): void;
  getModelReach(template: string): number | undefined;
  isApplying(): boolean;
}

export type ScatterTool = Pick<BrushEngine, 'handlerFor' | 'keydown' | 'keyup' | 'cursor' | 'hide' | 'isBusy' | 'frameTimes'> & {
  readonly ghost: ScatterGhost | undefined;
  cancel(): boolean;
  startCapture(onCapture: (corners: [number, number][]) => void): void;
  isCapturing(): boolean;
};

export const EDGE_RECESS_SHARE = 0.45;

export const MAX_STROKE_OBJECTS = 2000;

const ROAD_CLEARANCE = 25;
const DEFAULT_FOOTPRINT = 10;
const MODEL_REACH_SHARE = 0.5;
const MAX_MODEL_CLEARANCE = 40;
const ROAD_POINT_FLAGS = 0x2 | 0x4;
const EDGE_NOISE_SCALE = 8;
export const EDGE_RECESS_SCALE = 3;

const toWorld = ([x, y]: BrushPoint, border: number): [number, number] => [(x - border) * 10, (y - border) * 10];

interface BoxedPolygon {
  xs: number[];
  ys: number[];
  box: [number, number, number, number];
  height: number;
}

const boxPolygon = (points: readonly (readonly [number, number])[], height: number): BoxedPolygon => {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);

  return { xs, ys, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], height };
};

const getSegmentDistanceSquared = (x: number, y: number, a: ObjectView, b: ObjectView): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.min(Math.max(((x - a.x) * dx + (y - a.y) * dy) / length, 0), 1) : 0;

  return (a.x + dx * t - x) ** 2 + (a.y + dy * t - y) ** 2;
};

export const createScatterGround = (): ScatterGround => {
  const heights = state.heights;
  const source = heights && { ...heights, verticalScale: state.terrain?.verticalScale ?? 0 };
  const lakes: BoxedPolygon[] = (state.terrain?.water ?? []).filter((lake) => lake.points.length > 2).map((lake) => boxPolygon(lake.points, lake.height));
  const waters = [...lakes, ...(state.terrain?.rivers ?? [])
    .filter((river) => river.lines.length > 1)
    .map((river) => boxPolygon([...river.lines.map((line) => line.a), ...river.lines.map((line) => line.b).reverse()], river.height))];
  const objects = state.map.objects;
  const roads = pairRoadSegments(objects).map(([first, second]) => [objects[first], objects[second]] as const);
  const isIn = (polygon: BoxedPolygon, x: number, y: number) =>
    x >= polygon.box[0] && y >= polygon.box[1] && x <= polygon.box[2] && y <= polygon.box[3] && isInsidePolygon(polygon.xs, polygon.ys, x, y);

  return {
    getHeight: (x, y) => (source ? getSurfaceHeight(source, x, y) : undefined),
    getSlope(x, y) {
      const normal = source && getSurfaceNormal(source, x, y);

      return normal ? (Math.acos(Math.min(Math.max(normal[2], -1), 1)) * 180) / Math.PI : 0;
    },
    isWet(x, y) {
      const ground = source ? (getSurfaceHeight(source, x, y) ?? 0) : 0;

      return waters.some((polygon) => ground < polygon.height && isIn(polygon, x, y));
    },
    isOnRoad: (x, y) => roads.some(([a, b]) => getSegmentDistanceSquared(x, y, a, b) < ROAD_CLEARANCE * ROAD_CLEARANCE),
  };
};

const formatNumber = (value: number): string => value.toLocaleString('en-US');

export const labelScatter = (added: number, erased: number): string => {
  const objects = (count: number) => (count === 1 ? l10n.t('1 object') : l10n.t('{0} objects', formatNumber(count)));

  return added && erased ? l10n.t('Scatter {0} and erase {1}', objects(added), objects(erased)) : added ? l10n.t('Scatter {0}', objects(added)) : l10n.t('Erase {0}', objects(erased));
};

export const getTextureBrush = (size: number, edgeFalloff: number, radiusScale: number): BrushSettings => ({
  size: Math.min(Math.max((size * radiusScale) / 10, 0.5), BRUSH_SIZES.max),
  strength: 1,
  softEdge: edgeFalloff / 100,
  shape: 'circle',
  falloff: 'smooth',
});

export const buildScatterEdits = (placements: readonly ScatterPlacement[], objects: readonly ObjectView[]): MapEdit[] => {
  const first = getNextUniqueNumber(objects);

  return placements.map((placement, at): MapEdit => {
    const properties: { key: string; value: DictValue }[] = getPlacedProperties(placement.template, NEUTRAL_OWNER, first + at);

    if (placement.scale !== 1) {
      properties.push({ key: 'objectPrototypeScale', value: { type: 'real', value: placement.scale } });
    }
    return {
      kind: 'objectAdd',
      template: placement.template,
      x: roundTo(placement.x),
      y: roundTo(placement.y),
      z: 0,
      angle: Math.round(placement.angle * 10000) / 10000,
      flags: 0,
      properties,
      isNumbered: true,
    };
  });
};

export const buildScatterDelete = (index: number, objects: readonly ObjectView[]): MapEdit => {
  const value = objects[index]?.properties.find((entry) => entry.key === 'uniqueID')?.value;

  return value?.type === 'string' ? { kind: 'objectDelete', index, uniqueID: value.value } : { kind: 'objectDelete', index };
};

export const createScatterTool = (host: ScatterToolHost): ScatterTool => {
  const values = host.options.values;
  let stroke:
    | {
        seed: number;
        dabs: number;
        hash: SpatialHash;
        ground: ScatterGround;
        tally: ObjectLimitTally;
        laid: Map<number, ScatterPlacement>;
        erased: Set<number>;
        refusal: string | undefined;
        ghost: ScatterGhost;
        isGhostStale: boolean;
        isTextured: boolean;
        ruler: BandRuler | undefined;
        isErasing: boolean;
      }
    | undefined;
  let texturePatch: TerrainPatch | undefined;
  let classAdds: MapEdit[] = [];
  let strokeSeed = 0;
  let capture: { onCapture: (corners: [number, number][]) => void; from?: [number, number]; to?: [number, number]; ghost: ScatterGhost } | undefined;

  const getBorder = () => state.heights?.border ?? 0;
  const terrainHost = host.terrain;
  const texturePaint =
    terrainHost &&
    createTexturePaint({
      get brush() {
        const options = host.options.getOptions();

        return getTextureBrush(options.size, options.edgeFalloff, values.mapBrush?.texture?.radiusScale ?? 1);
      },
      getHeights: () => state.heights,
      getTerrain: () => state.terrain,
      getEditRefusal: () => (state.readOnly ? READ_ONLY_NOTICE : undefined),
      getTextureClass: () => undefined,
      getEdge: () => values.mapBrush?.texture?.edge ?? 'noise',
      getEdgeNoise: () => ({ scale: EDGE_NOISE_SCALE, seed: strokeSeed }),
      getEdgeRecess: () => ({ share: EDGE_RECESS_SHARE, scale: EDGE_RECESS_SCALE, seed: strokeSeed }),
      getMerge: () => values.mapBrush?.texture?.merge ?? 'mixed',
      getMapBrush: () => values.mapBrush,
      classWidths: terrainHost.classWidths,
      setTextureClasses: (classes) => terrainHost.setTextureClasses(classes),
      isCliffTextureCleared: () => state.isCliffTextureCleared,
      onPicked: () => undefined,
      send(patch, _label, edits) {
        texturePatch = patch;
        classAdds = edits ?? [];
      },
      onChange: (rect) => terrainHost.onChange(rect),
    });

  const getRuler = (current: NonNullable<typeof stroke>) => (current.isTextured ? texturePaint?.ruler : current.ruler);

  const getClearance = (template: string, scale: number) => {
    const reach = host.getModelReach(template);
    const half = host.options.getOptions().spacing / 2;

    return reach === undefined ? half : Math.max(half, Math.min(reach * scale * MODEL_REACH_SHARE, MAX_MODEL_CLEARANCE));
  };

  const fillHash = (hash: SpatialHash) => {
    const options = host.options.getOptions();
    const templates = new Set(values.mapBrush?.rows.map((row) => row.template.toLowerCase()));

    state.map.objects.forEach((object, index) => {
      if (isWaypoint(object) || (object.flags & ROAD_POINT_FLAGS) !== 0) {
        return;
      }

      const scale = Number(object.properties.find((entry) => entry.key === 'objectPrototypeScale')?.value.value ?? 1) || 1;
      const isBrushTemplate = templates.has(object.template.toLowerCase());
      const reach = host.getModelReach(object.template);
      const clearance = isBrushTemplate
        ? getClearance(object.template, scale)
        : options.avoidFootprints
          ? reach === undefined
            ? DEFAULT_FOOTPRINT
            : Math.min(reach * scale * MODEL_REACH_SHARE, MAX_MODEL_CLEARANCE)
          : 0;

      hash.insert({ x: object.x, y: object.y, clearance, template: object.template, index });
    });
  };

  const showCount = () => {
    if (!stroke) {
      host.options.showCount('');
      return;
    }

    const added = stroke.laid.size;
    const erased = stroke.erased.size;
    const total = stroke.tally.total;

    host.options.showCount(l10n.t('{0}{1} → {2}', added ? `+${formatNumber(added)}` : '', erased ? ` −${formatNumber(erased)}` : '', formatNumber(total)).trim());
  };

  const buildGhost = (): GhostMarker[] => {
    if (!stroke) {
      return [];
    }

    const rows = values.mapBrush?.rows ?? [];
    const rowOf = new Map(rows.map((row, at) => [row.template.toLowerCase(), at]));
    const markers: GhostMarker[] = [];

    for (const [slot, placement] of stroke.laid) {
      markers.push({ x: placement.x, y: placement.y, radius: stroke.hash.objects[slot].clearance, row: rowOf.get(placement.template.toLowerCase()) ?? 0 });
    }
    for (const index of stroke.erased) {
      const object = state.map.objects[index];

      if (object) {
        markers.push({ x: object.x, y: object.y, radius: 4, row: undefined });
      }
    }
    return markers;
  };

  const getObjectBand = (ruler: BandRuler, bands: BrushBands, isLaid: (x: number, y: number) => boolean) => {
    const border = getBorder();
    const radius = host.options.getOptions().size / 10;
    const seed = getMixSeed(values.mapBrush?.name ?? '');

    return (worldX: number, worldY: number): number | undefined => {
      const x = worldX / 10 + border;
      const y = worldY / 10 + border;

      return isLaid(x, y) ? findBand(bands, ruler.measure(x, y) / radius, x, y, seed) : undefined;
    };
  };

  const layObjects = (at: BrushPoint, getBand?: (x: number, y: number) => number | undefined) => {
    const current = stroke;
    const mapBrush = values.mapBrush;

    if (!current || !mapBrush || current.refusal) {
      return;
    }

    const result = planScatterDab({
      centre: toWorld(at, getBorder()),
      options: host.options.getOptions(),
      rows: mapBrush.rows,
      seed: getDabSeed(current.seed, current.dabs++),
      clusterSeed: hashPoint(current.seed, 0, 0x2c1b),
      ground: current.ground,
      hash: current.hash,
      getClearance,
      admit: (template) => current.tally.add(template),
      maxCount: MAX_STROKE_OBJECTS - current.laid.size,
      ...(getBand && { getBand, bandDensity: mapBrush.bands?.density }),
    });
    const firstSlot = current.hash.objects.length - result.placements.length;

    result.placements.forEach((placement, offset) => current.laid.set(firstSlot + offset, placement));
    current.isGhostStale ||= result.placements.length > 0;
    if (result.refusal) {
      current.refusal = result.refusal;
      host.notify(l10n.t('{0}: the stroke stops here', result.refusal));
    } else if (current.laid.size >= MAX_STROKE_OBJECTS && !current.refusal) {
      current.refusal = l10n.t('A stroke lays up to {0} objects', formatNumber(MAX_STROKE_OBJECTS));
      host.notify(l10n.t('{0}: the stroke stops here', current.refusal));
    }
  };

  const layBandedObjects = (ruler: BandRuler, bands: BrushBands) => {
    const last = ruler.path.length - 1;

    if (ruler.mode === 'radial') {
      layObjects(ruler.path[last], getObjectBand(ruler, bands, () => true));
      return;
    }
    if (last === 0) {
      return;
    }
    if (last === 1) {
      layObjects(ruler.path[0], getObjectBand(ruler, bands, (x, y) => !ruler.isAhead(x, y, 0)));
    }
    layObjects(ruler.path[last], getObjectBand(ruler, bands, (x, y) => !ruler.isAhead(x, y, last)));
  };

  const finishBandedObjects = (ruler: BandRuler, bands: BrushBands) => {
    const last = ruler.path.length - 1;

    if (ruler.mode === 'path' && last >= 0) {
      layObjects(ruler.path[last], getObjectBand(ruler, bands, (x, y) => last === 0 || ruler.isAhead(x, y, last)));
    }
  };

  const target: BrushStrokeTarget = {
    kind: 'dabs',
    refuse() {
      if (state.readOnly) {
        return READ_ONLY_NOTICE;
      }
      if (host.isApplying()) {
        return l10n.t('The last stroke is still being applied: scatter again in a moment');
      }
      if (!state.heights) {
        return l10n.t('This map has no height map to scatter on');
      }
      if (!values.mapBrush) {
        return l10n.t('Pick a map brush first: Map brushes in the Map tab, or the Map brush box here');
      }
      if (!values.mapBrush.rows.length && !(values.mapBrush.texture && texturePaint)) {
        return l10n.t('This map brush has no templates to lay: Edit it in the Map brushes section');
      }
      return values.mapBrush.texture && texturePaint ? texturePaint.refuse() : undefined;
    },
    getWait: () => (values.mapBrush?.texture && texturePaint ? texturePaint.getWait?.() : undefined),
    begin(at, isInverted) {
      const { facts, limits } = getCheckFacts();
      const hash = createSpatialHash();
      const isTextured = !isInverted && !!texturePaint && !!values.mapBrush?.texture;
      const ground = createScatterGround();

      fillHash(hash);
      texturePatch = undefined;
      strokeSeed = Math.floor(Math.random() * 0x100000000);
      if (isTextured) {
        texturePaint!.begin(at, false);

        const border = getBorder();

        ground.isReached = (x, y) => texturePaint!.isReached(Math.floor(x / 10 + border), Math.floor(y / 10 + border));
      }
      stroke = {
        seed: strokeSeed,
        dabs: 0,
        hash,
        ground,
        isTextured,
        tally: createObjectLimitTally(state.map.objects, facts, limits),
        isErasing: isInverted,
        ruler: !isTextured && values.mapBrush?.bands && state.heights ? createBandRuler(values.mapBrush.bands.mode, state.heights.width, state.heights.height) : undefined,
        laid: new Map(),
        erased: new Set(),
        refusal: undefined,
        ghost: { markers: [], version: 0 },
        isGhostStale: false,
      };
    },
    dab(at, isInverted) {
      const current = stroke;
      const mapBrush = values.mapBrush;

      if (!current || !mapBrush) {
        return;
      }

      current.ruler?.moveTo(at);
      current.isErasing = isInverted;
      if (isInverted) {
        const centre = toWorld(at, getBorder());
        const options = host.options.getOptions();
        const seed = getDabSeed(current.seed, current.dabs++);
        const templates = new Set(mapBrush.rows.map((row) => row.template.toLowerCase()));
        const erased = planScatterErase({
          centre,
          options,
          seed,
          hash: current.hash,
          isErasable: (object) => values.isEraseAll || templates.has(object.template.toLowerCase()),
        });

        for (const slot of erased) {
          const object = current.hash.objects[slot];

          current.tally.remove(object.template);
          if (object.index === undefined) {
            current.laid.delete(slot);
          } else {
            current.erased.add(object.index);
          }
        }
        current.isGhostStale ||= erased.length > 0;
        return;
      }
      if (current.refusal) {
        return;
      }
      if (current.isTextured) {
        texturePaint!.dab(at, false);
      }
      const ruler = getRuler(current);

      if (ruler && mapBrush.bands) {
        layBandedObjects(ruler, mapBrush.bands);
      } else {
        layObjects(at);
      }
    },
    dabAtPointer(at, isInverted) {
      if (stroke?.isTextured && !isInverted && !stroke.refusal) {
        texturePaint!.dabAtPointer(at);
      }
    },
    flush() {
      if (stroke?.isTextured) {
        texturePaint!.flush();
      }
      if (stroke?.isGhostStale) {
        stroke.ghost = { markers: buildGhost(), version: stroke.ghost.version + 1 };
        stroke.isGhostStale = false;
        showCount();
        host.onGhostChanged();
      }
    },
    end(at) {
      const done = stroke;
      const name = values.mapBrush?.name ?? 'mapBrush';

      const ruler = done && getRuler(done);

      if (done && ruler && values.mapBrush?.bands && !done.isErasing) {
        finishBandedObjects(ruler, values.mapBrush.bands);
      }
      stroke = undefined;
      if (done?.isTextured) {
        texturePaint!.end(at);
      }

      const patch = texturePatch;
      const added = classAdds;

      texturePatch = undefined;
      classAdds = [];
      host.options.showCount('');
      host.onGhostChanged();
      if (!done || (!done.laid.size && !done.erased.size && !patch)) {
        return;
      }

      const deletes = [...done.erased].sort((a, b) => b - a).map((index) => buildScatterDelete(index, state.map.objects));
      const adds = buildScatterEdits([...done.laid.values()], state.map.objects);

      if (patch && terrainHost) {
        terrainHost.sendWithPatch(patch, [...added, ...deletes, ...adds], l10n.t('Paint {0}', name));
      } else {
        host.send([...deletes, ...adds], labelScatter(adds.length, deletes.length));
      }
    },
    cancel() {
      if (stroke?.isTextured) {
        texturePaint!.cancel();
      }
      texturePatch = undefined;
      stroke = undefined;
      host.options.showCount('');
      host.onGhostChanged();
    },
  };

  const toCorner = ([x, y]: BrushPoint): [number, number] => toWorld([x, y], getBorder());
  const getCorners = (from: [number, number], to: [number, number]): [number, number][] => [
    [from[0], from[1]],
    [to[0], from[1]],
    [to[0], to[1]],
    [from[0], to[1]],
  ];
  const captureTarget: BrushStrokeTarget = {
    kind: 'drag',
    refuse: () => (state.heights ? undefined : l10n.t('This map has no height map to capture from')),
    begin(at) {
      if (capture) {
        capture.from = toCorner(at);
        capture.to = capture.from;
      }
    },
    dab: () => undefined,
    drag(at) {
      if (capture?.from) {
        capture.to = toCorner(at);
        capture.ghost = { markers: [], outline: getCorners(capture.from, capture.to), version: capture.ghost.version + 1 };
        host.onGhostChanged();
      }
    },
    flush: () => undefined,
    end(at) {
      const done = capture;

      capture = undefined;
      host.onGhostChanged();
      if (done?.from) {
        done.onCapture(getCorners(done.from, toCorner(at)));
      }
    },
    cancel() {
      capture = undefined;
      host.onGhostChanged();
    },
  };

  const engine = createBrushEngine({
    settings: values.brush,
    onSettingsChanged: () => {
      host.options.refresh();
      host.options.commit();
    },
    getTarget: () => (capture ? captureTarget : target),
    getBorder,
    onCursorChanged: host.onCursorChanged,
    notify: host.notify,
    withdraw: host.withdraw,
    stepSize(direction) {
      const options = host.options.getOptions();
      const step = options.size + (direction > 0 ? 0 : -1) < 50 ? 5 : 10;

      options.size = Math.min(Math.max(options.size + direction * step, SCATTER_BOUNDS.size.min), SCATTER_BOUNDS.size.max);
      values.brush.size = options.size / 10;
    },
  });

  const cancelStroke = engine.cancel;
  const getEngineCursor = Object.getOwnPropertyDescriptor(engine, 'cursor')!.get!.bind(engine);

  const getCursor = (): BrushCursor | undefined => {
    const cursor = getEngineCursor();
    const mapBrush = values.mapBrush;

    if (!cursor || capture || !mapBrush?.bands) {
      return cursor;
    }

    const radiusScale = mapBrush.texture && texturePaint ? mapBrush.texture.radiusScale : 1;
    const outer = host.options.getOptions().size * radiusScale;
    const rings = mapBrush.bands.edges.slice(0, -1).map((edge) => edge * outer);

    return { ...cursor, bands: radiusScale === 1 ? rings : [...rings, outer] };
  };

  Object.defineProperty(engine, 'ghost', { get: () => capture?.ghost ?? stroke?.ghost });
  Object.defineProperty(engine, 'cursor', { get: getCursor });
  return Object.assign(engine, {
    cancel() {
      if (cancelStroke()) {
        return true;
      }
      if (capture) {
        capture = undefined;
        host.onGhostChanged();
        return true;
      }
      return false;
    },
    startCapture(onCapture: (corners: [number, number][]) => void) {
      capture = { onCapture, ghost: { markers: [], version: 0 } };
    },
    isCapturing: () => !!capture,
  }) as ScatterTool;
};
