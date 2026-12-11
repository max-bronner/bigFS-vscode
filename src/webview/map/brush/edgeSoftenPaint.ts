import type { MapBlendRecord } from '../../../formats/map/mapBlendTiles';
import { PAINTED_CLIFF_VERSION, TOO_OLD_TO_EDIT } from '../../../formats/map/mapTerrain';
import type { TerrainPatch } from '../../../formats/map/mapTerrain';
import { createBlendRecordIndex, createBlendRecordKeys, getBlendRecordLimit } from '../../../game/terrain/blendGenerate';
import type { BlendRecordIndex } from '../../../game/terrain/blendGenerate';
import { createHardEdgeReader } from '../../../game/terrain/hardEdges';
import type { HardEdgeReader } from '../../../game/terrain/hardEdges';
import { createLayerOrder, createRegionSizes, isHardEdgeAt, softenEdges } from '../../../game/terrain/softenEdges';
import type { LayerOrder, RegionSizes, SoftenMerge, SoftenResult, SoftenSurface } from '../../../game/terrain/softenEdges';
import type { HeightsView, TerrainView } from '../protocol';
import { getFootprint, joinRects } from './brushCore';
import type { BrushSettings, CellRect } from './brushCore';
import type { BrushPoint, BrushStrokeTarget } from './brushEngine';
import { l10n } from '../../../core/l10n';

export const SOFTEN_MERGES: readonly { value: SoftenMerge; label: string }[] = [
  { value: 'auto', label: l10n.t('Auto') },
  { value: 'outwards', label: l10n.t('Outwards') },
  { value: 'inwards', label: l10n.t('Inwards') },
  { value: 'hard', label: l10n.t('Hard') },
];

export interface EdgeSoftenPaintHost {
  readonly brush: BrushSettings;
  getHeights(): HeightsView | undefined;
  getTerrain(): TerrainView | undefined;
  getEditRefusal(): string | undefined;
  getMerge?(): SoftenMerge;
  send(patch: TerrainPatch, label: string): void;
  onChange(rect: CellRect): void;
  notify(message: string): void;
}

export interface EdgeSoftenPaint extends BrushStrokeTarget {
  softenMap(): string;
}

interface SoftenPass {
  surface: SoftenSurface;
  records: MapBlendRecord[];
  recordsFrom: number;
  index: BlendRecordIndex;
  reader: HardEdgeReader;
  order: () => LayerOrder;
  regions: RegionSizes;
  before: { blends: Uint32Array; extraBlends: Uint32Array };
}

const copyRect = (values: ArrayLike<number>, width: number, rect: CellRect): number[] => {
  const out = new Array<number>(rect.width * rect.height);

  for (let row = 0; row < rect.height; row++) {
    for (let column = 0; column < rect.width; column++) {
      out[row * rect.width + column] = values[(rect.y + row) * width + rect.x + column];
    }
  }
  return out;
};

const growRect = (rect: CellRect, width: number, height: number): CellRect => {
  const x = Math.max(rect.x - 1, 0);
  const y = Math.max(rect.y - 1, 0);

  return { x, y, width: Math.min(rect.x + rect.width + 1, width) - x, height: Math.min(rect.y + rect.height + 1, height) - y };
};

const describeSoftened = (softened: number, left: number): string =>
  left
    ? l10n.t('Softened {0} hard texture edges; {1} stay hard, as their cells would need more than two blend layers', softened.toLocaleString('en-US'), left.toLocaleString('en-US'))
    : l10n.t('Softened {0} hard texture edges', softened.toLocaleString('en-US'));

const describeMapResult = (merge: SoftenMerge, result: SoftenResult): string => {
  if (merge === 'hard') {
    return result.cellCount ? l10n.t('Took the blends of {0} cells away, making {1} texture edges hard', result.cellCount.toLocaleString('en-US'), result.hardened.toLocaleString('en-US')) : l10n.t('No blends to take away');
  }
  if (result.edges.length) {
    return describeSoftened(result.softened, result.left);
  }
  return result.cellCount ? l10n.t('Merged the texture edges of {0} cells', result.cellCount.toLocaleString('en-US')) : l10n.t('No hard texture edges to soften');
};

export const createEdgeSoftenPaint = (host: EdgeSoftenPaintHost): EdgeSoftenPaint => {
  let stroke:
    | { pass: SoftenPass; merge: SoftenMerge; innerType: number; edges: Set<number>; refusal?: string; dirty?: CellRect; frameDirty?: CellRect }
    | undefined;
  const recordKeys = createBlendRecordKeys();
  let layerOrder: { textures: object; classes: readonly unknown[]; order: LayerOrder } | undefined;

  const refuseMap = (): string | undefined => {
    const editRefusal = host.getEditRefusal();

    if (editRefusal) {
      return editRefusal;
    }
    if (!host.getHeights() || !host.getTerrain()?.textures) {
      return l10n.t('This map has no texture layout to paint');
    }
    if ((host.getTerrain()?.passability?.version ?? 0) < PAINTED_CLIFF_VERSION) {
      return TOO_OLD_TO_EDIT;
    }
    return undefined;
  };

  const createPass = (): SoftenPass => {
    const heights = host.getHeights()!;
    const terrain = host.getTerrain()!;
    const textures = terrain.textures!;
    const records = textures.blendRecords as MapBlendRecord[];
    const surface: SoftenSurface = {
      width: heights.width,
      height: heights.height,
      tiles: textures.tiles,
      blends: textures.blends as SoftenSurface['blends'],
      extraBlends: textures.extraBlends as SoftenSurface['extraBlends'],
      classes: textures.textureClasses,
      records,
    };
    const reader = createHardEdgeReader(textures, heights.width);

    return {
      surface,
      records,
      recordsFrom: records.length,
      index: createBlendRecordIndex(records, getBlendRecordLimit(terrain.passability?.version ?? PAINTED_CLIFF_VERSION), recordKeys),
      reader,
      order: () => {
        if (layerOrder?.textures !== textures || layerOrder.classes !== textures.textureClasses) {
          layerOrder = { textures, classes: textures.textureClasses, order: createLayerOrder(reader, surface) };
        }
        return layerOrder.order;
      },
      regions: createRegionSizes(reader, heights.width, heights.height),
      before: { blends: new Uint32Array(textures.blends), extraBlends: new Uint32Array(textures.extraBlends) },
    };
  };

  const toPatch = (pass: SoftenPass, rect: CellRect): TerrainPatch => ({
    rect,
    blends: copyRect(pass.surface.blends as ArrayLike<number>, pass.surface.width, rect),
    extraBlends: copyRect(pass.surface.extraBlends as ArrayLike<number>, pass.surface.width, rect),
    ...(pass.index.added.length && { blendRecords: { from: pass.recordsFrom, records: [...pass.index.added] } }),
  });

  const isChanged = (pass: SoftenPass, rect: CellRect) => {
    const { width, blends, extraBlends } = pass.surface;

    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        if (blends[y * width + x] !== pass.before.blends[y * width + x] || extraBlends[y * width + x] !== pass.before.extraBlends[y * width + x]) {
          return true;
        }
      }
    }
    return pass.index.added.length > 0;
  };

  const undoPass = (pass: SoftenPass, rect: CellRect) => {
    const { width, blends, extraBlends } = pass.surface;

    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        blends[y * width + x] = pass.before.blends[y * width + x];
        extraBlends[y * width + x] = pass.before.extraBlends[y * width + x];
      }
    }
    pass.records.length = pass.recordsFrom;
  };

  return {
    kind: 'dabs',
    refuse: refuseMap,
    begin(at: BrushPoint) {
      const pass = createPass();
      const { width, height } = pass.surface;
      const x = Math.min(Math.max(Math.floor(at[0]), 0), width - 1);
      const y = Math.min(Math.max(Math.floor(at[1]), 0), height - 1);

      stroke = { pass, merge: host.getMerge?.() ?? 'auto', innerType: pass.reader.getType(y * width + x), edges: new Set() };
    },
    dab(at: BrushPoint) {
      const heights = host.getHeights();
      const footprint = stroke && !stroke.refusal && heights && getFootprint(at[0], at[1], { ...host.brush, falloff: 'hard' }, heights.width, heights.height);

      if (!stroke || !heights || !footprint) {
        return;
      }

      const { rect, weights } = footprint;
      let result: ReturnType<typeof softenEdges> | undefined;

      try {
        result = softenEdges(stroke.pass.surface, stroke.pass.reader, rect, stroke.pass.index, {
          merge: stroke.merge,
          isInArea: (x, y) => weights[(y - rect.y) * rect.width + x - rect.x] > 0,
          innerType: stroke.innerType,
          regions: stroke.pass.regions,
          order: stroke.pass.order,
        });
      } catch (error) {
        const reached = growRect(rect, heights.width, heights.height);

        stroke.refusal = error instanceof Error ? error.message : String(error);
        stroke.dirty = joinRects(stroke.dirty, reached);
        stroke.frameDirty = joinRects(stroke.frameDirty, reached);
        return;
      }
      result.edges.forEach((edge) => stroke!.edges.add(edge));
      if (result.changed) {
        stroke.dirty = joinRects(stroke.dirty, result.changed);
        stroke.frameDirty = joinRects(stroke.frameDirty, result.changed);
      }
    },
    flush() {
      if (stroke?.frameDirty) {
        host.onChange(stroke.frameDirty);
        stroke.frameDirty = undefined;
      }
    },
    end() {
      const done = stroke;

      stroke = undefined;
      if (!done) {
        return;
      }

      const left = [...done.edges].filter((edge) => isHardEdgeAt(done.pass.reader, edge)).length;

      if (done.dirty && isChanged(done.pass, done.dirty)) {
        host.send(toPatch(done.pass, done.dirty), done.merge === 'hard' ? l10n.t('Make texture edges hard') : l10n.t('Soften texture edges'));
      }
      if (done.refusal) {
        host.notify(done.refusal);
      } else if (left && done.merge !== 'hard') {
        host.notify(describeSoftened(done.edges.size - left, left));
      }
    },
    cancel() {
      const done = stroke;

      stroke = undefined;
      if (done?.dirty) {
        undoPass(done.pass, done.dirty);
        host.onChange(done.dirty);
      }
    },
    softenMap() {
      const refusal = refuseMap();

      if (refusal) {
        return refusal;
      }

      layerOrder = undefined;

      const pass = createPass();
      const { width, height } = pass.surface;
      const rect = { x: 0, y: 0, width, height };
      const merge = host.getMerge?.() ?? 'auto';
      let result: SoftenResult;

      try {
        result = softenEdges(pass.surface, pass.reader, rect, pass.index, { merge, regions: pass.regions, order: pass.order });
      } catch (error) {
        undoPass(pass, rect);
        host.onChange(rect);
        return error instanceof Error ? error.message : String(error);
      }
      if (result.changed) {
        host.onChange(result.changed);
        host.send(toPatch(pass, result.changed), merge === 'hard' ? l10n.t('Make texture edges hard') : l10n.t('Soften all hard texture edges'));
      }
      return describeMapResult(merge, result);
    },
  };
};
