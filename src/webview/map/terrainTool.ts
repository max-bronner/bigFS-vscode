import { CLIFF_RANGE, PAINTED_BIT, PAINTED_CLIFF_VERSION, TOO_OLD_TO_EDIT } from '../../formats/map/mapTerrain';
import type { TerrainPatch } from '../../formats/map/mapTerrain';
import type { MapCliffRecord } from '../../formats/map/mapBlendTiles';
import { isInside } from '../../game/terrain/buildableGround';
import type { BuildRules } from '../../game/terrain/buildableGround';
import { getFootprint, joinRects } from './brush/brushCore';
import type { BrushFootprint, CellRect } from './brush/brushCore';
import { createBrushEngine } from './brush/brushEngine';
import type { BrushEngine, BrushPoint, BrushStrokeTarget } from './brush/brushEngine';
import {
  FLAMMABILITY_VALUES,
  PASSABILITY_MODES,
  getPlaneWrite,
  isModeAvailable,
  paintFlammability,
  paintPlanes,
  recomputeCliffPlane,
} from './brush/passabilityPaint';
import {
  clampSample,
  flattenSamples,
  getBuildableBand,
  getRampSlope,
  noiseSamples,
  raiseSamples,
  rampSamples,
  relaySculptedCliffRecords,
  smoothSamples,
} from './brush/terrainSculpt';
import type { CliffCells, SculptGrid } from './brush/terrainSculpt';
import { createTileLayout } from '../../game/terrain/tileLayout';
import { READ_ONLY_NOTICE } from './messaging';
import { state } from './state';
import type { TerrainSubTool, TerrainToolOptions } from './terrainToolOptions';
import { l10n } from '../../core/l10n';

export interface TerrainToolHost {
  options: TerrainToolOptions;
  send(patch: TerrainPatch, label: string): void;
  onChange(rect: CellRect): void;
  onCursorChanged(): void;
  notify(message: string): void;
  withdraw?(message: string): void;
  getRules(): BuildRules;
  texturePaint?: BrushStrokeTarget;
  cliffFacePaint?: BrushStrokeTarget;
  edgeSoftenPaint?: BrushStrokeTarget;
  getBandEdges?(): readonly number[] | undefined;
}

export type TerrainTool = Pick<BrushEngine, 'handlerFor' | 'keydown' | 'keyup' | 'cursor' | 'cancel' | 'hide' | 'isBusy' | 'frameTimes'>;

const RAISE_UNITS = 2;
const NOISE_UNITS = 40;
const NOISE_RATE = 0.35;

const SCULPT_LABELS: Record<Exclude<TerrainSubTool, 'passability' | 'texture' | 'softenEdges'>, string> = {
  raise: l10n.t('Raise terrain'),
  lower: l10n.t('Lower terrain'),
  flatten: l10n.t('Flatten terrain'),
  smooth: l10n.t('Smooth terrain'),
  noise: l10n.t('Add noise to terrain'),
  ramp: l10n.t('Ramp terrain'),
};

const readBetween = (samples: ArrayLike<number>, width: number, height: number, [x, y]: BrushPoint): number => {
  const cx = Math.min(Math.max(x, 0), width - 1);
  const cy = Math.min(Math.max(y, 0), height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const bottom = samples[y0 * width + x0] * (1 - tx) + samples[y0 * width + x1] * tx;
  const top = samples[y1 * width + x0] * (1 - tx) + samples[y1 * width + x1] * tx;

  return bottom * (1 - ty) + top * ty;
};

const growRect = (rect: CellRect, cells: number, width: number, height: number): CellRect => {
  const x = Math.max(rect.x - cells, 0);
  const y = Math.max(rect.y - cells, 0);

  return { x, y, width: Math.min(rect.x + rect.width + cells, width) - x, height: Math.min(rect.y + rect.height + cells, height) - y };
};

const copyRect = (values: ArrayLike<number>, width: number, rect: CellRect): number[] => {
  const out = new Array<number>(rect.width * rect.height);

  for (let row = 0; row < rect.height; row++) {
    for (let column = 0; column < rect.width; column++) {
      out[row * rect.width + column] = values[(rect.y + row) * width + rect.x + column];
    }
  }
  return out;
};

export const createTerrainTool = (host: TerrainToolHost): TerrainTool => {
  const values = host.options.values;
  let stroke:
    | {
        subTool: TerrainSubTool;
        samples: Uint16Array;
        flags: Uint8Array | undefined;
        flammability: Uint8Array | undefined;
        reached: Float32Array | undefined;
        flattenTarget: number;
        planeMask: number;
        isFlammabilityPainted: boolean;
        isAllInverted: boolean;
        dirty: CellRect | undefined;
        frameDirty: CellRect | undefined;
        ramp?: { from: BrushPoint; to: BrushPoint; fromHeight: number };
      }
    | undefined;

  const getScale = () => state.terrain?.verticalScale ?? 1;
  const getGrid = (): SculptGrid | undefined => {
    const heights = state.heights;

    return heights && { width: heights.width, height: heights.height, samples: heights.samples as SculptGrid['samples'], max: getScale() > 0.1 ? 0xff : 0xffff };
  };

  const touch = (rect: CellRect) => {
    if (stroke) {
      stroke.dirty = joinRects(stroke.dirty, rect);
      stroke.frameDirty = joinRects(stroke.frameDirty, rect);
    }
  };

  const getCliffRange = () => (host.options.values.isMarkingCliffs ? host.options.values.cliffSlope : 0);

  const recomputeCliffs = (grid: SculptGrid, rect: CellRect) => {
    const flags = state.terrain?.passability?.flags;

    if (stroke?.flags && flags) {
      recomputeCliffPlane(stroke.samples, stroke.flags, grid.samples as ArrayLike<number>, flags, grid.width, grid.height, rect, getScale(), getCliffRange());
      touch(growRect(rect, 1, grid.width, grid.height));
    }
  };

  const isRampTooSteep = (from: BrushPoint, to: BrushPoint, fromHeight: number, toHeight: number) =>
    getCliffRange() > 0 && getRampSlope({ from, to, fromHeight, toHeight }) * getScale() > getCliffRange();

  const warnAboveLakes = (rect: CellRect, before: ArrayLike<number>) => {
    const heights = state.heights;
    const scale = getScale();

    if (!heights) {
      return;
    }
    for (const lake of state.terrain?.water ?? []) {
      const xs = lake.points.map(([x]) => x / 10 + heights.border);
      const ys = lake.points.map(([, y]) => y / 10 + heights.border);
      let isRisen = false;

      for (let y = rect.y; y < rect.y + rect.height && !isRisen; y++) {
        for (let x = rect.x; x < rect.x + rect.width; x++) {
          const index = y * heights.width + x;

          if (heights.samples[index] * scale > lake.height && before[index] * scale <= lake.height && isInside(xs, ys, x, y)) {
            isRisen = true;
            break;
          }
        }
      }
      if (isRisen) {
        host.notify(l10n.t('The ground rises above the surface of {0} inside its outline', lake.name || l10n.t('a lake')));
      }
    }
  };

  const describeRefusal = (): string | undefined => {
    const passability = state.terrain?.passability;

    if (state.readOnly) {
      return READ_ONLY_NOTICE;
    }
    if (!state.heights) {
      return l10n.t('This map has no height map to edit');
    }
    if (!passability || passability.version < PAINTED_CLIFF_VERSION) {
      return TOO_OLD_TO_EDIT;
    }
    if (values.subTool === 'passability' && !isModeAvailable(values.mode, passability.planes, !!passability.flammability)) {
      return l10n.t('This map\'s version stores no {0} paint', PASSABILITY_MODES.find((each) => each.mode === values.mode)?.label.toLowerCase());
    }
    return undefined;
  };

  const target: BrushStrokeTarget = {
    get kind() {
      return values.subTool === 'ramp' ? 'drag' : values.subTool === 'raise' || values.subTool === 'lower' || values.subTool === 'smooth' ? 'airbrush' : 'dabs';
    },
    refuse: describeRefusal,
    begin(at) {
      const grid = getGrid()!;
      const passability = state.terrain?.passability;
      const samples = Uint16Array.from(grid.samples as ArrayLike<number>);

      stroke = {
        subTool: values.subTool,
        samples,
        flags: passability?.flags.slice(),
        flammability: passability?.flammability?.slice(),
        reached: values.subTool === 'noise' ? new Float32Array(grid.width * grid.height) : undefined,
        flattenTarget:
          values.flattenHeight === undefined ? readBetween(samples, grid.width, grid.height, at) : clampSample(values.flattenHeight / getScale(), grid.max),
        planeMask: 0,
        isFlammabilityPainted: false,
        isAllInverted: true,
        dirty: undefined,
        frameDirty: undefined,
        ...(values.subTool === 'ramp' && { ramp: { from: at, to: at, fromHeight: readBetween(samples, grid.width, grid.height, at) } }),
      };
    },
    dab(at, isInverted) {
      const grid = getGrid();

      if (!stroke || !grid) {
        return;
      }

      const brush = values.brush;
      const subTool = stroke.subTool;
      const isPaint = subTool === 'passability';
      const footprint: BrushFootprint | undefined = getFootprint(at[0], at[1], isPaint ? { ...brush, falloff: 'hard' } : brush, grid.width, grid.height);
      const scale = getScale();

      if (!footprint) {
        return;
      }
      if (isPaint) {
        const passability = state.terrain!.passability!;

        stroke.isAllInverted &&= isInverted;

        if (values.mode === 'flammability') {
          if (passability.flammability) {
            touch(paintFlammability(passability.flammability, grid.width, footprint, isInverted ? 0 : values.flammability));
            stroke.isFlammabilityPainted = true;
          }
          return;
        }

        const write = getPlaneWrite(values.mode, isInverted, passability.planes);

        if (write) {
          touch(paintPlanes(passability.flags, grid.width, footprint, write));
          stroke.planeMask |= write.mask;
        }
        return;
      }
      if (subTool === 'raise' || subTool === 'lower') {
        const sign = (subTool === 'raise' ? 1 : -1) * (isInverted ? -1 : 1);

        touch(raiseSamples(grid, footprint, (sign * brush.strength * RAISE_UNITS) / scale));
      } else if (subTool === 'flatten') {
        const band = values.isClampedToBuildable ? getBuildableBand(stroke.flattenTarget, host.getRules().allowedHeightVariation / scale, grid.max) : undefined;

        touch(flattenSamples(grid, footprint, stroke.flattenTarget, brush.strength, band));
      } else if (subTool === 'smooth') {
        touch(smoothSamples(grid, footprint, brush.strength));
      } else if (subTool === 'noise' && stroke.reached) {
        touch(
          noiseSamples(grid, footprint, stroke.samples, stroke.reached, {
            amplitude: ((isInverted ? -1 : 1) * brush.strength * NOISE_UNITS) / scale,
            scale: values.noiseScale,
            seed: values.noiseSeed,
            rate: NOISE_RATE,
          }),
        );
      }
      recomputeCliffs(grid, footprint.rect);
    },
    dabAtPointer(at, isInverted) {
      if (stroke?.subTool === 'passability') {
        target.dab(at, isInverted);
      }
    },
    drag(at) {
      if (stroke?.ramp) {
        stroke.ramp.to = at;
      }
    },
    getDragLine() {
      const grid = getGrid();
      const ramp = stroke?.ramp;

      return ramp && grid
        ? { from: ramp.from, to: ramp.to, isWarned: isRampTooSteep(ramp.from, ramp.to, ramp.fromHeight, readBetween(stroke!.samples, grid.width, grid.height, ramp.to)) }
        : undefined;
    },
    flush() {
      if (stroke?.frameDirty) {
        host.onChange(stroke.frameDirty);
        stroke.frameDirty = undefined;
      }
    },
    end(at) {
      const grid = getGrid();
      const done = stroke;

      if (!done || !grid) {
        stroke = undefined;
        return;
      }
      if (done.ramp) {
        const toHeight = readBetween(done.samples, grid.width, grid.height, at);
        const rect = rampSamples(grid, {
          from: done.ramp.from,
          to: at,
          fromHeight: done.ramp.fromHeight,
          toHeight,
          halfWidth: values.brush.size,
          softEdge: values.brush.softEdge,
        });

        if (rect) {
          touch(rect);
          recomputeCliffs(grid, rect);
          target.flush();
        }
        if (isRampTooSteep(done.ramp.from, at, done.ramp.fromHeight, toHeight)) {
          const slope = getRampSlope({ from: done.ramp.from, to: at, fromHeight: done.ramp.fromHeight, toHeight }) * getScale();

          host.notify(l10n.t('This ramp climbs {0} a cell, more than the cliff slope of {1}: its cells are impassable', slope.toFixed(1), getCliffRange()));
        }
      }
      stroke = undefined;

      const rect = done.dirty;

      if (!rect) {
        return;
      }
      if (done.subTool !== 'passability' && done.subTool !== 'texture' && done.subTool !== 'softenEdges') {
        const heights = copyRect(grid.samples as ArrayLike<number>, grid.width, rect);

        if (heights.some((value, at) => value !== done.samples[(rect.y + Math.floor(at / rect.width)) * grid.width + rect.x + (at % rect.width)])) {
          const textures = state.terrain?.textures;
          const cliffs =
            textures &&
            host.options.values.isMarkingCliffs &&
            relaySculptedCliffRecords(
              grid,
              done.samples,
              {
                ...textures,
                cliffs: textures.cliffs as CliffCells['cliffs'],
                cliffRecords: textures.cliffRecords as MapCliffRecord[],
                isCliffTextureCleared: state.isCliffTextureCleared,
              },
              createTileLayout(textures.textureClasses),
              rect,
            );

          if (cliffs) {
            host.onChange(rect);
          }
          const cliffRange = getCliffRange();

          host.send({ rect, heights, ...cliffs, ...(cliffRange !== CLIFF_RANGE && { cliffRange }) }, SCULPT_LABELS[done.subTool]);
          warnAboveLakes(rect, done.samples);
        }
        return;
      }

      const passability = state.terrain?.passability;

      if (!passability) {
        return;
      }
      const verb = done.isAllInverted ? l10n.t('Clear') : l10n.t('Paint');

      if (done.isFlammabilityPainted && passability.flammability) {
        host.send({ rect, flammability: copyRect(passability.flammability, grid.width, rect) }, l10n.t('{0} flammability', verb));
      } else if (done.planeMask) {
        const mask = done.planeMask;
        const label = PASSABILITY_MODES.find((each) => each.mode === values.mode)?.label ?? 'passability';
        const planes = copyRect(passability.flags, grid.width, rect).map((flags) => flags & mask & ~PAINTED_BIT);

        host.send({ rect, planes, planeMask: mask }, `${verb} ${label.toLowerCase()}`);
      }
    },
    cancel() {
      const done = stroke;
      const grid = getGrid();

      stroke = undefined;
      if (!done?.dirty || !grid) {
        return;
      }

      const rect = growRect(done.dirty, 1, grid.width, grid.height);
      const passability = state.terrain?.passability;

      for (let y = rect.y; y < rect.y + rect.height; y++) {
        for (let x = rect.x; x < rect.x + rect.width; x++) {
          const index = y * grid.width + x;

          grid.samples[index] = done.samples[index];
          if (passability && done.flags) {
            passability.flags[index] = done.flags[index];
          }
          if (passability?.flammability && done.flammability) {
            passability.flammability[index] = done.flammability[index];
          }
        }
      }
      host.onChange(rect);
    },
    pick(at) {
      const grid = getGrid();

      if (!grid) {
        return undefined;
      }
      if (values.subTool === 'passability') {
        const flammability = state.terrain?.passability?.flammability;

        if (values.mode !== 'flammability' || !flammability) {
          return undefined;
        }

        const value = flammability[Math.round(at[1]) * grid.width + Math.round(at[0])] ?? 0;

        values.flammability = value;
        host.options.refresh();
        return l10n.t('Flammability picked: {0}', FLAMMABILITY_VALUES.find((each) => each.value === value)?.label ?? value);
      }

      const height = readBetween(grid.samples as ArrayLike<number>, grid.width, grid.height, at) * getScale();

      values.flattenHeight = Math.round(height * 10) / 10;
      host.options.refresh();
      return l10n.t('Flatten height picked: {0}', values.flattenHeight.toFixed(1));
    },
  };

  const engine = createBrushEngine({
    settings: values.brush,
    onSettingsChanged: () => host.options.refresh(),
    getTarget: () =>
      (values.subTool === 'texture' && (values.texturePaintMode === 'texture' ? host.texturePaint : host.cliffFacePaint)) ||
      (values.subTool === 'softenEdges' && host.edgeSoftenPaint) ||
      target,
    getBorder: () => state.heights?.border ?? 0,
    onCursorChanged: host.onCursorChanged,
    notify: host.notify,
    withdraw: host.withdraw,
  });
  const getEngineCursor = Object.getOwnPropertyDescriptor(engine, 'cursor')!.get!.bind(engine);

  Object.defineProperty(engine, 'cursor', {
    get() {
      const cursor = getEngineCursor();
      const edges = values.subTool === 'texture' && values.texturePaintMode === 'texture' ? host.getBandEdges?.() : undefined;

      return cursor && edges ? { ...cursor, bands: edges.slice(0, -1).map((edge) => edge * cursor.radius) } : cursor;
    },
  });
  return engine;
};
