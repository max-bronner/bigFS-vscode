import type { MapBlendRecord, MapCliffRecord, MapTextureClass } from '../../../formats/map/mapBlendTiles';
import { PAINTED_CLIFF_VERSION, TOO_OLD_TO_EDIT } from '../../../formats/map/mapTerrain';
import type { TerrainPatch } from '../../../formats/map/mapTerrain';
import { getFractalNoise } from '../../../game/mapgen/noise';
import { findAutoPaintRule, readCellGround } from '../../../game/terrain/autoPaint';
import type { AutoPaintRule } from '../../../game/terrain/autoPaint';
import { createBlendRecordIndex, createBlendRecordKeys, regenerateBlends } from '../../../game/terrain/blendGenerate';
import type { BlendRecordIndex } from '../../../game/terrain/blendGenerate';
import { isMixEmpty, pickMixedClass } from '../../../game/terrain/textureMix';
import type { TextureMix } from '../../../game/terrain/textureMix';
import { createTileLayout, getStampedTile } from '../../../game/terrain/tileLayout';
import type { TileLayout } from '../../../game/terrain/tileLayout';
import type { HeightsView, TerrainView } from '../protocol';
import { getFootprint, joinRects } from './brushCore';
import type { BrushFootprint, BrushSettings, CellRect } from './brushCore';
import type { BrushPoint, BrushStrokeTarget } from './brushEngine';
import { relayCliffRecords } from './terrainSculpt';
import { l10n } from '../../../core/l10n';

export type TextureEdge = 'hard' | 'soft' | 'noise';

export const TEXTURE_EDGES: readonly { value: TextureEdge; label: string }[] = [
  { value: 'hard', label: l10n.t('Hard') },
  { value: 'soft', label: l10n.t('Soft') },
  { value: 'noise', label: l10n.t('Noise') },
];

export interface TextureCells {
  tiles: { [index: number]: number; readonly length: number };
  blends: { [index: number]: number; readonly length: number };
  extraBlends: { [index: number]: number; readonly length: number };
  cliffs: { [index: number]: number; readonly length: number };
}

interface CellPaint {
  textureClass: number;
  rank: number;
}

interface PaintPass {
  cells: TextureCells;
  width: number;
  height: number;
  classes: readonly MapTextureClass[];
  edge: TextureEdge;
  ranks: Uint8Array;
  reached: Uint8Array;
  recess?: EdgeRecess;
  before: Record<(typeof FIELDS)[number], Uint32Array>;
  keepBefore(rect: CellRect): void;
  readBefore(field: (typeof FIELDS)[number], index: number): number;
  records: readonly MapBlendRecord[];
  index: BlendRecordIndex;
  layout: TileLayout;
}

const growRect = (rect: CellRect, width: number, height: number): CellRect => {
  const x0 = Math.max(rect.x - 1, 0);
  const y0 = Math.max(rect.y - 1, 0);
  const x1 = Math.min(rect.x + rect.width, width - 1);
  const y1 = Math.min(rect.y + rect.height, height - 1);

  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
};

const paintCells = (pass: PaintPass, rect: CellRect, pick: (x: number, y: number) => CellPaint | undefined): CellRect => {
  const { cells, width, height, ranks } = pass;
  const ring = growRect(rect, width, height);
  const painted = new Uint8Array(rect.width * rect.height);

  pass.keepBefore(growRect(ring, width, height));

  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const paint = pick(x, y);
      const entry = paint && pass.classes[paint.textureClass];

      if (!paint || !entry) {
        continue;
      }

      const at = y * width + x;

      cells.tiles[at] = getStampedTile(entry, x, y);
      pass.reached[at] = 1;
      cells.blends[at] = 0;
      cells.extraBlends[at] = 0;
      cells.cliffs[at] = 0;
      ranks[at] = Math.max(paint.rank, 1);
      painted[(y - rect.y) * rect.width + x - rect.x] = 1;
    }
  }

  if (pass.edge === 'hard') {
    const isPainted = (x: number, y: number) =>
      x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height && painted[(y - rect.y) * rect.width + x - rect.x] === 1;

    for (let y = ring.y; y < ring.y + ring.height; y++) {
      for (let x = ring.x; x < ring.x + ring.width; x++) {
        if (!isPainted(x, y) && isNextTo(isPainted, x, y)) {
          cells.blends[y * width + x] = 0;
          cells.extraBlends[y * width + x] = 0;
        }
      }
    }
    return ring;
  }
  const recess = pass.recess;

  regenerateBlends(
    {
      width,
      height,
      tiles: cells.tiles,
      blends: cells.blends,
      extraBlends: cells.extraBlends,
      records: pass.records,
      classes: pass.classes,
      getClass: (tile) => pass.layout.getCell(tile)?.textureClass,
      ranks,
      before: pass.before,
      ...(recess && { isRecessed: (index: number) => isRecessedCell(recess, index % width, Math.floor(index / width)) }),
    },
    ring,
    pass.index,
  );
  return ring;
};

const isNextTo = (isPainted: (x: number, y: number) => boolean, x: number, y: number) => {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if ((dx || dy) && isPainted(x + dx, y + dy)) {
        return true;
      }
    }
  }
  return false;
};

const BEFORE_BLOCK = 16;

const createBefore = (cells: TextureCells, width: number, height: number): Pick<PaintPass, 'before' | 'keepBefore' | 'readBefore'> => {
  const before = {
    tiles: new Uint32Array(width * height),
    blends: new Uint32Array(width * height),
    extraBlends: new Uint32Array(width * height),
    cliffs: new Uint32Array(width * height),
  };
  const columns = Math.ceil(width / BEFORE_BLOCK);
  const isKept = new Uint8Array(columns * Math.ceil(height / BEFORE_BLOCK));
  const getBlock = (index: number) => Math.floor(Math.floor(index / width) / BEFORE_BLOCK) * columns + Math.floor((index % width) / BEFORE_BLOCK);

  return {
    before,
    readBefore: (field, index) => (isKept[getBlock(index)] ? before[field][index] : cells[field][index]),
    keepBefore(rect) {
      const blockX1 = Math.floor((Math.min(rect.x + rect.width, width) - 1) / BEFORE_BLOCK);
      const blockY1 = Math.floor((Math.min(rect.y + rect.height, height) - 1) / BEFORE_BLOCK);

      for (let blockY = Math.floor(Math.max(rect.y, 0) / BEFORE_BLOCK); blockY <= blockY1; blockY++) {
        for (let blockX = Math.floor(Math.max(rect.x, 0) / BEFORE_BLOCK); blockX <= blockX1; blockX++) {
          if (isKept[blockY * columns + blockX]) {
            continue;
          }
          isKept[blockY * columns + blockX] = 1;
          for (let y = blockY * BEFORE_BLOCK; y < Math.min((blockY + 1) * BEFORE_BLOCK, height); y++) {
            for (let x = blockX * BEFORE_BLOCK; x < Math.min((blockX + 1) * BEFORE_BLOCK, width); x++) {
              const at = y * width + x;

              FIELDS.forEach((field) => (before[field][at] = cells[field][at]));
            }
          }
        }
      }
    },
  };
};

export const paintTextureCells = (
  cells: TextureCells,
  width: number,
  height: number,
  footprint: BrushFootprint,
  entry: MapTextureClass,
): CellRect => {
  const { rect, weights } = footprint;
  const records: MapBlendRecord[] = [];
  const pass: PaintPass = {
    cells,
    width,
    height,
    classes: [entry],
    edge: 'hard',
    ranks: new Uint8Array(width * height),
    reached: new Uint8Array(width * height),
    ...createBefore(cells, width, height),
    records,
    index: createBlendRecordIndex(records),
    layout: createTileLayout([entry]),
  };

  return paintCells(pass, rect, (x, y) => (weights[(y - rect.y) * rect.width + x - rect.x] > 0 ? { textureClass: 0, rank: 1 } : undefined));
};

export const isNoisePainted = (weight: number, x: number, y: number, scale: number, seed: number): boolean =>
  weight >= 1 || (weight > 0 && weight > getFractalNoise(x, y, scale, seed));

export interface EdgeRecess {
  share: number;
  scale: number;
  seed: number;
}

export const isRecessedCell = (recess: EdgeRecess, x: number, y: number): boolean => getFractalNoise(x, y, recess.scale, recess.seed ^ 0x2ec) < recess.share;

export interface EdgeNoise {
  scale: number;
  seed: number;
}

export interface TexturePaintHost {
  readonly brush: BrushSettings;
  getHeights(): HeightsView | undefined;
  getTerrain(): TerrainView | undefined;
  getEditRefusal(): string | undefined;
  getTextureClass(): number | undefined;
  getEdge?(): TextureEdge;
  getEdgeNoise?(): EdgeNoise;
  getEdgeRecess?(): EdgeRecess | undefined;
  getAutoPaintRules?(): readonly AutoPaintRule[] | undefined;
  getMix?(): TextureMix | undefined;
  onPicked(textureClass: number): void;
  send(patch: TerrainPatch, label: string): void;
  onChange(rect: CellRect): void;
}

export interface TexturePaint extends BrushStrokeTarget {
  paintMap(rules: readonly AutoPaintRule[]): string;
  isReached(x: number, y: number): boolean;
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

const FIELDS = ['tiles', 'blends', 'extraBlends', 'cliffs'] as const;

const getRecordLimit = (version: number) => (version < 14 ? 0xffff : 0xffffffff);

export const createTexturePaint = (host: TexturePaintHost): TexturePaint => {
  let stroke: { pass: PaintPass; label: string; recordsFrom: number; dirty?: CellRect; frameDirty?: CellRect } | undefined;
  let layout: { classes: readonly MapTextureClass[]; layout: TileLayout } | undefined;
  const recordKeys = createBlendRecordKeys();

  const getCells = (): TextureCells | undefined => host.getTerrain()?.textures as TextureCells | undefined;
  const getClasses = () => host.getTerrain()?.textures?.textureClasses ?? [];
  const getRules = (rules = host.getAutoPaintRules?.() ?? []) => {
    const classes = getClasses();

    return rules.filter((rule) => classes[rule.textureClass]);
  };
  const getLayout = () => {
    const classes = getClasses();

    layout = layout?.classes === classes ? layout : { classes, layout: createTileLayout(classes) };
    return layout.layout;
  };

  const refuseMap = (): string | undefined => {
    const editRefusal = host.getEditRefusal();

    if (editRefusal) {
      return editRefusal;
    }
    if (!host.getHeights() || !getCells()) {
      return l10n.t('This map has no texture layout to paint');
    }
    if ((host.getTerrain()?.passability?.version ?? 0) < PAINTED_CLIFF_VERSION) {
      return TOO_OLD_TO_EDIT;
    }
    return undefined;
  };

  const createPass = (edge: TextureEdge): PaintPass => {
    const cells = getCells()!;
    const heights = host.getHeights()!;
    const terrain = host.getTerrain()!;
    const records = terrain.textures!.blendRecords as MapBlendRecord[];

    return {
      cells,
      width: heights.width,
      height: heights.height,
      classes: getClasses(),
      edge,
      ranks: new Uint8Array(heights.width * heights.height),
      reached: new Uint8Array(heights.width * heights.height),
      recess: edge === 'hard' ? undefined : host.getEdgeRecess?.(),
      ...createBefore(cells, heights.width, heights.height),
      records,
      index: createBlendRecordIndex(records, getRecordLimit(terrain.passability?.version ?? PAINTED_CLIFF_VERSION), recordKeys),
      layout: getLayout(),
    };
  };

  const pickByMix = (mix: TextureMix) => {
    const heights = host.getHeights()!;
    const scale = host.getTerrain()?.verticalScale ?? 1;

    return (x: number, y: number): CellPaint | undefined => pickMixedClass(mix, readCellGround(heights.samples, heights.width, heights.height, scale, x, y), x, y);
  };
  const getMix = (): TextureMix | undefined => {
    const mix = host.getMix?.();
    const classes = getClasses();

    return mix && { ...mix, rules: mix.rules.filter((rule) => classes[rule.textureClass]), weighted: mix.weighted.filter((entry) => classes[entry.textureClass]) };
  };

  const pickByRules = (rules: readonly AutoPaintRule[]) => {
    const heights = host.getHeights()!;
    const scale = host.getTerrain()?.verticalScale ?? 1;

    return (x: number, y: number): CellPaint | undefined => {
      const found = findAutoPaintRule(rules, readCellGround(heights.samples, heights.width, heights.height, scale, x, y));

      return found < 0 ? undefined : { textureClass: rules[found].textureClass, rank: rules.length - found };
    };
  };

  const relayCliffs = (pass: PaintPass, rect: CellRect): MapCliffRecord[] | undefined => {
    const heights = host.getHeights();
    const textures = host.getTerrain()?.textures;

    return heights && textures
      ? relayCliffRecords(
          heights,
          { ...textures, cliffs: pass.cells.cliffs, cliffRecords: textures.cliffRecords as MapCliffRecord[] },
          pass.layout,
          rect,
          (x, y) => pass.ranks[y * pass.width + x] === 0,
        )?.cliffRecords
      : undefined;
  };

  const toPatch = (pass: PaintPass, rect: CellRect, recordsFrom: number, cliffRecords?: MapCliffRecord[]): TerrainPatch | undefined => {
    const patch: TerrainPatch = { rect, ...(cliffRecords && { cliffRecords }) };
    let isChanged = pass.index.added.length > 0 || !!cliffRecords;

    for (const field of FIELDS) {
      const values = copyRect(pass.cells[field] as ArrayLike<number>, pass.width, rect);

      patch[field] = values;
      isChanged ||= values.some((value, at) => value !== pass.readBefore(field, (rect.y + Math.floor(at / rect.width)) * pass.width + rect.x + (at % rect.width)));
    }
    if (pass.index.added.length) {
      patch.blendRecords = { from: recordsFrom, records: [...pass.index.added] };
    }
    return isChanged ? patch : undefined;
  };

  const undoPass = (pass: PaintPass, rect: CellRect, recordsFrom: number) => {
    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        const index = y * pass.width + x;

        FIELDS.forEach((field) => (pass.cells[field][index] = pass.readBefore(field, index)));
      }
    }
    (pass.records as MapBlendRecord[]).length = recordsFrom;
  };

  return {
    kind: 'dabs',
    refuse() {
      const textureClass = host.getTextureClass();
      const mix = getMix();

      if (mix) {
        return refuseMap() ?? (isMixEmpty(mix) ? l10n.t('This map brush has no texture the map holds') : undefined);
      }
      return refuseMap() ?? (getRules().length || (textureClass !== undefined && getClasses()[textureClass]) ? undefined : l10n.t('Pick a texture to paint first'));
    },
    begin() {
      const rules = getRules();
      const pass = createPass(host.getEdge?.() ?? 'hard');

      stroke = {
        pass,
        label: getMix() ? l10n.t('Paint texture') : rules.length ? l10n.t('Auto-paint') : l10n.t('Paint {0}', pass.classes[host.getTextureClass()!].name),
        recordsFrom: pass.records.length,
      };
    },
    dab(at) {
      const heights = host.getHeights();

      if (!stroke || !heights || !getCells()) {
        return;
      }

      const { pass } = stroke;
      const noise = host.getEdgeNoise?.() ?? { scale: 8, seed: 0 };
      const footprint = getFootprint(at[0], at[1], pass.edge === 'noise' ? { ...host.brush, falloff: 'smooth' } : { ...host.brush, falloff: 'hard' }, heights.width, heights.height);

      if (!footprint) {
        return;
      }

      const { rect, weights } = footprint;
      const mix = getMix();
      const rules = getRules();
      const byRules = mix ? pickByMix(mix) : rules.length ? pickByRules(rules) : undefined;
      const textureClass = host.getTextureClass()!;
      let changed: CellRect;

      try {
        changed = paintCells(pass, rect, (x, y) => {
          const weight = weights[(y - rect.y) * rect.width + x - rect.x];
          const isPainted = pass.edge === 'noise' ? isNoisePainted(weight, x, y, noise.scale, noise.seed) : weight > 0;

          if (!isPainted) {
            return undefined;
          }

          const paint = byRules ? byRules(x, y) : { textureClass, rank: 1 };

          if (!paint && mix?.weighted.length) {
            pass.reached[y * pass.width + x] = 1;
          }
          return paint;
        });
      } catch {
        changed = growRect(rect, heights.width, heights.height);
      }
      stroke.dirty = joinRects(stroke.dirty, changed);
      stroke.frameDirty = joinRects(stroke.frameDirty, changed);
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
      if (!done?.dirty || !getCells()) {
        return;
      }

      const cliffRecords = relayCliffs(done.pass, done.dirty);

      if (cliffRecords) {
        host.onChange(done.dirty);
      }

      const patch = toPatch(done.pass, done.dirty, done.recordsFrom, cliffRecords);

      if (patch) {
        host.send(patch, done.label);
      }
    },
    cancel() {
      const done = stroke;

      stroke = undefined;
      if (!done?.dirty || !getCells()) {
        return;
      }
      undoPass(done.pass, done.dirty, done.recordsFrom);
      host.onChange(done.dirty);
    },
    pick(at: BrushPoint) {
      const heights = host.getHeights();
      const cells = getCells();
      const classes = getClasses();

      if (!heights || !cells) {
        return undefined;
      }

      const x = Math.min(Math.max(Math.floor(at[0]), 0), heights.width - 1);
      const y = Math.min(Math.max(Math.floor(at[1]), 0), heights.height - 1);
      const textureClass = getLayout().getCell(cells.tiles[y * heights.width + x])?.textureClass;

      if (textureClass === undefined) {
        return undefined;
      }
      host.onPicked(textureClass);
      return l10n.t('Texture picked: {0}', classes[textureClass].name);
    },
    isReached(x, y) {
      const pass = stroke?.pass;

      return !!pass && x >= 0 && y >= 0 && x < pass.width && y < pass.height && pass.reached[y * pass.width + x] > 0;
    },
    paintMap(given) {
      const refusal = refuseMap();
      const rules = getRules(given);

      if (refusal) {
        return refusal;
      }
      if (!rules.length) {
        return l10n.t('Add an auto-paint rule with a texture first');
      }

      const edge = host.getEdge?.() ?? 'hard';
      const pass = createPass(edge === 'noise' ? 'soft' : edge);
      const recordsFrom = pass.records.length;
      const rect = { x: 0, y: 0, width: pass.width, height: pass.height };

      try {
        paintCells(pass, rect, pickByRules(rules));
      } catch (error) {
        undoPass(pass, rect, recordsFrom);
        host.onChange(rect);
        return error instanceof Error ? error.message : String(error);
      }

      const patch = toPatch(pass, rect, recordsFrom, relayCliffs(pass, rect));

      host.onChange(rect);
      if (!patch) {
        return l10n.t('Auto-paint changed nothing');
      }
      host.send(patch, l10n.t('Auto-paint map'));
      return l10n.t('Auto-paint map');
    },
  };
};
