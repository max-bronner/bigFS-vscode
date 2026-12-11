import type { MapBlendRecord, MapCliffRecord, MapTextureClass } from '../../../formats/map/mapBlendTiles';
import { PAINTED_CLIFF_VERSION, TOO_OLD_TO_EDIT } from '../../../formats/map/mapTerrain';
import type { TerrainPatch } from '../../../formats/map/mapTerrain';
import type { MapEdit } from '../../../formats/map/mapEdit';
import { describeTextureBudgetRefusal } from '../../../formats/map/mapTextureClasses';
import { getFractalNoise } from '../../../game/mapgen/noise';
import { findAutoPaintRule, readCellGround } from '../../../game/terrain/autoPaint';
import type { AutoPaintRule } from '../../../game/terrain/autoPaint';
import { createBlendRecordIndex, createBlendRecordKeys, getBlendRecordLimit, regenerateBlends } from '../../../game/terrain/blendGenerate';
import type { BlendRecordIndex } from '../../../game/terrain/blendGenerate';
import { createHardEdgeReader } from '../../../game/terrain/hardEdges';
import type { HardEdgeReader } from '../../../game/terrain/hardEdges';
import { softenEdges } from '../../../game/terrain/softenEdges';
import type { BrushMerge, MapBrush } from '../../../game/mapbrush/mapBrush';
import { getMixSeed, isMixEmpty, pickBandedClass, pickMixedClass, resolveTextureMix } from '../../../game/terrain/textureMix';
import type { TextureMix } from '../../../game/terrain/textureMix';
import { createTileLayout, getStampedTile } from '../../../game/terrain/tileLayout';
import type { TileLayout } from '../../../game/terrain/tileLayout';
import type { HeightsView, TerrainView } from '../protocol';
import { countTextureTiles } from '../texturePicker';
import { createBandRuler } from './bandRuler';
import type { BandRuler } from './bandRuler';
import { getFootprint, joinRects } from './brushCore';
import type { BrushFootprint, BrushSettings, CellRect } from './brushCore';
import type { BrushPoint, BrushStrokeTarget, StrokeWait } from './brushEngine';
import type { ClassWidths } from './classWidths';
import { relayCliffRecords } from './terrainSculpt';
import { l10n } from '../../../core/l10n';

export type TextureEdge = 'hard' | 'soft' | 'noise';

export const TEXTURE_EDGES: readonly { value: TextureEdge; label: string }[] = [
  { value: 'hard', label: l10n.t('Hard') },
  { value: 'soft', label: l10n.t('Soft') },
  { value: 'noise', label: l10n.t('Noise') },
];

export const TEXTURE_MERGES: readonly { value: BrushMerge; label: string }[] = [
  { value: 'mixed', label: l10n.t('Mixed') },
  { value: 'outwards', label: l10n.t('Outwards') },
  { value: 'inwards', label: l10n.t('Inwards') },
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

type CellPick = CellPaint | 'before' | undefined;

interface PaintPass {
  cells: TextureCells;
  width: number;
  height: number;
  classes: readonly MapTextureClass[];
  edge: TextureEdge;
  ranks: Uint8Array;
  reached: Uint8Array;
  isRecessed?: (x: number, y: number) => boolean;
  reader?: HardEdgeReader;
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

const paintCells = (pass: PaintPass, rect: CellRect, pick: (x: number, y: number) => CellPick): CellRect => {
  const { cells, width, height, ranks } = pass;
  const ring = growRect(rect, width, height);
  const painted = new Uint8Array(rect.width * rect.height);

  pass.keepBefore(growRect(ring, width, height));

  const dabBefore = pass.reader && (['tiles', 'blends', 'extraBlends'] as const).map((field) => copyRect(cells[field], width, ring));

  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const paint = pick(x, y);
      const at = y * width + x;

      if (paint === 'before') {
        if (ranks[at] > 0) {
          FIELDS.forEach((field) => (cells[field][at] = pass.readBefore(field, at)));
          ranks[at] = 0;
        }
        continue;
      }

      const entry = paint && pass.classes[paint.textureClass];

      if (!paint || !entry) {
        continue;
      }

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
  const { isRecessed } = pass;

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
      ...(isRecessed && { isRecessed: (index: number) => isRecessed(index % width, Math.floor(index / width)) }),
    },
    ring,
    pass.index,
  );
  if (!pass.reader) {
    return ring;
  }
  pass.reader.reread(rect);

  const changedCells = new Uint8Array(ring.width * ring.height);

  for (let y = ring.y; y < ring.y + ring.height; y++) {
    for (let x = ring.x; x < ring.x + ring.width; x++) {
      const at = (y - ring.y) * ring.width + x - ring.x;

      changedCells[at] = dabBefore![0][at] !== cells.tiles[y * width + x] || dabBefore![1][at] !== cells.blends[y * width + x] || dabBefore![2][at] !== cells.extraBlends[y * width + x] ? 1 : 0;
    }
  }
  const { changed } = softenEdges(
    { width, height, tiles: cells.tiles, blends: cells.blends, extraBlends: cells.extraBlends, classes: pass.classes, records: pass.records },
    pass.reader,
    ring,
    pass.index,
    { isInArea: (x, y) => changedCells[(y - ring.y) * ring.width + x - ring.x] === 1 },
  );

  return changed ? joinRects(ring, changed)! : ring;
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
  getMerge?(): BrushMerge;
  getAutoPaintRules?(): readonly AutoPaintRule[] | undefined;
  getMapBrush?(): MapBrush | undefined;
  classWidths?: ClassWidths;
  setTextureClasses?(classes: MapTextureClass[]): void;
  getAddedClassWait?(): StrokeWait | undefined;
  isCliffTextureCleared?(): boolean;
  onPicked(textureClass: number): void;
  send(patch: TerrainPatch, label: string, edits?: MapEdit[]): void;
  onChange(rect: CellRect): void;
}

export interface TexturePaint extends BrushStrokeTarget {
  paintMap(rules: readonly AutoPaintRule[]): string;
  isReached(x: number, y: number): boolean;
  readonly ruler: BandRuler | undefined;
  dabAtPointer(at: BrushPoint): void;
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

interface AddedClasses {
  classes: MapTextureClass[];
  before: readonly MapTextureClass[];
}

export const createTexturePaint = (host: TexturePaintHost): TexturePaint => {
  let stroke:
    | {
        pass: PaintPass;
        label: string;
        recordsFrom: number;
        mix: TextureMix | undefined;
        ruler: BandRuler | undefined;
        added?: AddedClasses;
        dirty?: CellRect;
        frameDirty?: CellRect;
      }
    | undefined;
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

  const getRecess = (edge: TextureEdge): ((x: number, y: number) => boolean) | undefined => {
    const merge = edge === 'hard' ? 'outwards' : (host.getMerge?.() ?? 'mixed');
    const recess = merge === 'mixed' ? host.getEdgeRecess?.() : undefined;

    return merge === 'inwards' ? () => true : recess && ((x, y) => isRecessedCell(recess, x, y));
  };
  const createPass = (edge: TextureEdge, isStroke: boolean): PaintPass => {
    const cells = getCells()!;
    const heights = host.getHeights()!;
    const terrain = host.getTerrain()!;
    const records = terrain.textures!.blendRecords as MapBlendRecord[];
    const classes = getClasses();

    return {
      cells,
      width: heights.width,
      height: heights.height,
      classes,
      edge,
      ranks: new Uint8Array(heights.width * heights.height),
      reached: new Uint8Array(heights.width * heights.height),
      isRecessed: getRecess(edge),
      ...(isStroke && edge !== 'hard' && { reader: createHardEdgeReader({ ...cells, textureClasses: classes, blendRecords: records }, heights.width) }),
      ...createBefore(cells, heights.width, heights.height),
      records,
      index: createBlendRecordIndex(records, getBlendRecordLimit(terrain.passability?.version ?? PAINTED_CLIFF_VERSION), recordKeys),
      layout: getLayout(),
    };
  };

  const pickByMix = (mix: TextureMix, ruler: BandRuler | undefined) => {
    const heights = host.getHeights()!;
    const scale = host.getTerrain()?.verticalScale ?? 1;
    const radius = host.brush.size;

    return (x: number, y: number): CellPick => {
      const ground = readCellGround(heights.samples, heights.width, heights.height, scale, x, y);

      if (!ruler) {
        return pickMixedClass(mix, ground, x, y);
      }

      const distance = ruler.claimCell(x, y);

      if (distance === undefined) {
        return undefined;
      }

      const share = distance / radius;
      return pickBandedClass(mix, ground, x, y, share) ?? 'before';
    };
  };
  const resolveMix = () => {
    const mapBrush = host.getMapBrush?.();

    return mapBrush?.texture && resolveTextureMix(mapBrush.texture, getClasses(), getMixSeed(mapBrush.name), mapBrush.bands);
  };

  const refuseMix = (resolved: { mix: TextureMix; missing: string[] }): string | undefined => {
    if (!resolved.missing.length) {
      return isMixEmpty(resolved.mix) ? l10n.t('This map brush has no texture the map holds') : undefined;
    }

    const widths = host.classWidths;

    if (!widths || !host.setTextureClasses) {
      return l10n.t('Add {0} to the map\'s textures first', resolved.missing[0]);
    }

    const classes = getClasses();
    let classCount = classes.length;
    let tileCount = countTextureTiles(classes);

    for (const name of resolved.missing) {
      const answer = widths.get(name);

      if (!answer) {
        continue;
      }

      if (!('width' in answer)) {
        return l10n.t('This map brush paints {0}, which the map cannot take: {1}', name, answer.refusal);
      }

      const refusal = describeTextureBudgetRefusal(classCount, tileCount, answer.width);

      if (refusal) {
        return l10n.t('This map brush paints {0}, which the map cannot take: {1}', name, refusal);
      }
      classCount++;
      tileCount += answer.width * answer.width;
    }
    return undefined;
  };

  const addMissingClasses = (missing: readonly string[]): AddedClasses | undefined => {
    const before = getClasses();
    const added: MapTextureClass[] = [];
    let firstTile = countTextureTiles(before);

    for (const name of missing) {
      const answer = host.classWidths?.get(name);

      if (!answer || !('width' in answer)) {
        return undefined;
      }
      added.push({ firstTile, tileCount: answer.width * answer.width, width: answer.width, name });
      firstTile += answer.width * answer.width;
    }
    if (!added.length) {
      return undefined;
    }
    host.setTextureClasses!([...before, ...added]);
    return { classes: added, before };
  };

  const takeBackClasses = (added: AddedClasses | undefined) => {
    const classes = getClasses();

    if (added && classes.length === added.before.length + added.classes.length && added.classes.every((entry, at) => classes[added.before.length + at] === entry)) {
      host.setTextureClasses!([...added.before]);
    }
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
          { ...textures, cliffs: pass.cells.cliffs, cliffRecords: textures.cliffRecords as MapCliffRecord[], isCliffTextureCleared: host.isCliffTextureCleared?.() },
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

  const paintFootprint = (current: NonNullable<typeof stroke>, heights: HeightsView, at: BrushPoint) => {
    const { pass, mix, ruler } = current;
    const noise = host.getEdgeNoise?.() ?? { scale: 8, seed: 0 };
    const footprint = getFootprint(at[0], at[1], pass.edge === 'noise' ? { ...host.brush, falloff: 'smooth' } : { ...host.brush, falloff: 'hard' }, heights.width, heights.height);

    if (!footprint) {
      return;
    }

    const { rect, weights } = footprint;
    const rules = getRules();
    const byRules = mix ? pickByMix(mix, ruler) : rules.length ? pickByRules(rules) : undefined;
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

        if ((!paint || paint === 'before') && mix?.weighted.length) {
          pass.reached[y * pass.width + x] = 1;
        }
        return paint;
      });
    } catch {
      changed = growRect(growRect(rect, heights.width, heights.height), heights.width, heights.height);
    }
    current.dirty = joinRects(current.dirty, changed);
    current.frameDirty = joinRects(current.frameDirty, changed);
  };

  const paintDab = (at: BrushPoint, isAtPointer: boolean) => {
    const heights = host.getHeights();

    if (!stroke || !heights || !getCells()) {
      return;
    }
    stroke.ruler?.moveTo(at);
    paintFootprint(stroke, heights, at);
    if (isAtPointer) {
      stroke.ruler?.takeBack();
    }
  };

  return {
    kind: 'dabs',
    refuse() {
      const textureClass = host.getTextureClass();
      const resolved = resolveMix();

      if (resolved) {
        return refuseMap() ?? refuseMix(resolved);
      }
      if (!getRules().length && host.getAddedClassWait?.()) {
        return refuseMap();
      }
      return refuseMap() ?? (getRules().length || (textureClass !== undefined && getClasses()[textureClass]) ? undefined : l10n.t('Pick a texture to paint first'));
    },
    getWait() {
      const resolved = resolveMix();

      if (!resolved) {
        return getRules().length ? undefined : host.getAddedClassWait?.();
      }

      const asked = host.classWidths && resolved.missing.filter((name) => !host.classWidths!.get(name));

      return asked?.length
        ? { reason: l10n.t('Reading the texture of {0}: the stroke is painted once it has arrived', asked.join(', ')), done: host.classWidths!.whenAnswered(asked) }
        : undefined;
    },
    begin() {
      const rules = getRules();
      const added = addMissingClasses(resolveMix()?.missing ?? []);
      const pass = createPass(host.getEdge?.() ?? 'hard', true);
      const mapBrush = host.getMapBrush?.();
      const mix = resolveMix()?.mix;

      stroke = {
        added,
        pass,
        label: mix ? l10n.t('Paint {0}', mapBrush!.name) : rules.length ? l10n.t('Auto-paint') : l10n.t('Paint {0}', pass.classes[host.getTextureClass()!].name),
        recordsFrom: pass.records.length,
        mix,
        ruler: mix?.bands && mapBrush?.bands ? createBandRuler(mapBrush.bands.mode, pass.width, pass.height) : undefined,
      };
    },
    dab: (at) => paintDab(at, false),
    dabAtPointer: (at) => paintDab(at, true),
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
        takeBackClasses(done?.added);
        return;
      }

      const cliffRecords = relayCliffs(done.pass, done.dirty);

      if (cliffRecords) {
        host.onChange(done.dirty);
      }

      const patch = toPatch(done.pass, done.dirty, done.recordsFrom, cliffRecords);

      if (!patch) {
        takeBackClasses(done.added);
        return;
      }
      host.send(
        patch,
        done.label,
        done.added?.classes.map((entry): MapEdit => ({ kind: 'textureClassAdd', name: entry.name, width: entry.width, firstTile: entry.firstTile })),
      );
    },
    cancel() {
      const done = stroke;

      stroke = undefined;
      if (done?.dirty && getCells()) {
        undoPass(done.pass, done.dirty, done.recordsFrom);
        host.onChange(done.dirty);
      }
      takeBackClasses(done?.added);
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
    get ruler() {
      return stroke?.ruler;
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
      const pass = createPass(edge === 'noise' ? 'soft' : edge, false);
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
