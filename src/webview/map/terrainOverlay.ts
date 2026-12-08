import { markUnbuildable, markWaterCells } from '../../game/terrain/buildableGround';
import type { BuildRules, BuildableGround } from '../../game/terrain/buildableGround';
import { TERRAIN_PLANES } from '../../formats/map/mapTerrain';
import { joinRects } from './brush/brushCore';
import type { CellRect } from './brush/brushCore';
import type { PassabilityMode } from './brush/passabilityPaint';
import type { HeightsView, TerrainView } from './protocol';

export interface TerrainOverlayLook {
  isBuildableShown: boolean;
  mode: PassabilityMode | undefined;
  isBorderShown: boolean;
}

export interface TerrainOverlayHost {
  getHeights(): HeightsView | undefined;
  getTerrain(): TerrainView | undefined;
  getRules(): BuildRules;
}

export interface TerrainOverlay {
  readonly look: Readonly<TerrainOverlayLook>;
  setLook(look: Partial<TerrainOverlayLook>): void;
  isShown(): boolean;
  update(rect?: CellRect): void;
  reset(): void;
  readonly pixels: Uint8Array | undefined;
  readonly version: number;
  paint2d(context: CanvasRenderingContext2D, scale: number): void;
}

export const CLIFF_COLOUR = '#F14C4C';
export const UNBUILDABLE_COLOUR = '#E8912D';

const PLANE_COLOURS: Record<Exclude<PassabilityMode, 'flammability' | 'impassable' | 'passable'>, readonly [number, number, number]> = {
  impassableToPlayers: [197, 134, 192],
  narrowPassage: [220, 220, 120],
  notTaintable: [78, 201, 176],
};
const EXTRA_PASSABLE: readonly [number, number, number] = [137, 209, 133];
const FLAMMABILITY_COLOURS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [200, 210, 90],
  [240, 100, 40],
  [150, 150, 150],
];
const HATCH_ALPHA = [190, 70] as const;
const FILL_ALPHA = 120;
const BORDER: readonly [number, number, number, number] = [20, 20, 24, 120];

const BUILDABLE_REACH = 2 + 2 + 1;

const hexToRgb = (hex: string): [number, number, number] => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];

export const createTerrainOverlay = (host: TerrainOverlayHost): TerrainOverlay => {
  const look: TerrainOverlayLook = { isBuildableShown: false, mode: undefined, isBorderShown: false };
  const cliff = hexToRgb(CLIFF_COLOUR);
  const unbuildableColour = hexToRgb(UNBUILDABLE_COLOUR);
  let pixels: Uint8Array | undefined;
  let unbuildable: Uint8Array | undefined;
  let water: Uint8Array | undefined;
  let version = 0;
  let image: { canvas: HTMLCanvasElement; data: ImageData } | undefined;
  let imageDirty: CellRect | undefined;
  let rulesKey = '';

  const isShown = () => look.isBuildableShown || look.mode !== undefined || look.isBorderShown;

  const readGround = (heights: HeightsView, terrain: TerrainView | undefined): BuildableGround => {
    const [boundaryX, boundaryY] = heights.boundaries[0] ?? [];
    const left = -heights.border * 10;
    const bottom = -heights.border * 10;

    return {
      width: heights.width,
      height: heights.height,
      border: heights.border,
      samples: heights.samples,
      verticalScale: terrain?.verticalScale ?? 1,
      flags: terrain?.passability?.flags,
      water: undefined,
      playable:
        boundaryX && boundaryY
          ? [0, 0, boundaryX * 10, boundaryY * 10]
          : [left, bottom, left + (heights.width - 1) * 10, bottom + (heights.height - 1) * 10],
    };
  };

  const paint = (heights: HeightsView, terrain: TerrainView | undefined, rect: CellRect, ground: BuildableGround) => {
    const columns = Math.max(1, heights.width - 1);
    const rows = Math.max(1, heights.height - 1);
    const flags = terrain?.passability?.flags;
    const flammability = terrain?.passability?.flammability;
    const [minX, minY, maxX, maxY] = ground.playable;
    const x1 = Math.min(rect.x + rect.width, columns);
    const y1 = Math.min(rect.y + rect.height, rows);

    for (let y = Math.max(rect.y, 0); y < y1; y++) {
      for (let x = Math.max(rect.x, 0); x < x1; x++) {
        const index = y * heights.width + x;
        const at = (y * columns + x) * 4;
        const cell = flags?.[index] ?? 0;
        const isExtra = (cell & (1 << TERRAIN_PLANES.extraPassable)) !== 0;
        const isCliff = (cell & 1) !== 0 && !isExtra;
        const hatch = HATCH_ALPHA[(x + y) % 4 < 2 ? 0 : 1];
        let colour: readonly [number, number, number] | undefined;
        let alpha = FILL_ALPHA;

        if (look.mode === 'impassable' || look.mode === 'passable') {
          colour = isCliff ? cliff : isExtra ? EXTRA_PASSABLE : undefined;
          alpha = isCliff ? hatch : FILL_ALPHA;
        } else if (look.mode === 'flammability') {
          const value = flammability?.[index] ?? 0;

          colour = value > 0 ? FLAMMABILITY_COLOURS[value] : undefined;
        } else if (look.mode) {
          colour = cell & (1 << TERRAIN_PLANES[look.mode]) ? PLANE_COLOURS[look.mode] : undefined;
        }
        if (!colour && look.isBuildableShown) {
          colour = isCliff ? cliff : unbuildable?.[index] ? unbuildableColour : undefined;
          alpha = isCliff ? hatch : FILL_ALPHA;
        }

        const worldX = (x + 0.5 - heights.border) * 10;
        const worldY = (y + 0.5 - heights.border) * 10;
        const isBorder = look.isBorderShown && (worldX < minX || worldX > maxX || worldY < minY || worldY > maxY);

        if (colour) {
          pixels![at] = colour[0];
          pixels![at + 1] = colour[1];
          pixels![at + 2] = colour[2];
          pixels![at + 3] = isBorder ? Math.max(alpha, BORDER[3]) : alpha;
        } else if (isBorder) {
          pixels!.set(BORDER, at);
        } else {
          pixels![at + 3] = 0;
        }
      }
    }
  };

  const overlay: TerrainOverlay = {
    get look() {
      return look;
    },
    setLook(next) {
      const wasShown = isShown();

      if ((Object.keys(next) as (keyof TerrainOverlayLook)[]).every((key) => next[key] === look[key])) {
        return;
      }
      Object.assign(look, next);
      if (isShown() || wasShown) {
        overlay.update();
      }
    },
    isShown,
    update(rect) {
      const heights = host.getHeights();

      if (!heights || !isShown()) {
        pixels = undefined;
        version++;
        return;
      }

      const terrain = host.getTerrain();
      const rules = host.getRules();
      const key = `${rules.allowedHeightVariation}|${rules.minDistFromEdge}`;
      const cells = heights.width * heights.height;
      const columns = Math.max(1, heights.width - 1);
      const rows = Math.max(1, heights.height - 1);
      const isWhole = !rect || !pixels || pixels.length !== columns * rows * 4 || (look.isBuildableShown && (!unbuildable || key !== rulesKey));
      const ground = readGround(heights, terrain);
      const reach = look.isBuildableShown ? BUILDABLE_REACH : 0;
      const area: CellRect = isWhole
        ? { x: 0, y: 0, width: heights.width, height: heights.height }
        : { x: rect.x - reach, y: rect.y - reach, width: rect.width + 2 * reach, height: rect.height + 2 * reach };

      if (!pixels || pixels.length !== columns * rows * 4) {
        pixels = new Uint8Array(columns * rows * 4);
      }
      if (look.isBuildableShown) {
        if (!unbuildable || unbuildable.length !== cells || !water || key !== rulesKey) {
          unbuildable = new Uint8Array(cells);
          water = new Uint8Array(cells);
          rulesKey = key;
        }
        markWaterCells(ground, terrain?.water ?? [], water, isWhole ? undefined : area);
        markUnbuildable({ ...ground, water }, rules, unbuildable, area);
      }
      paint(heights, terrain, area, ground);
      imageDirty = imageDirty && !isWhole ? joinRects(imageDirty, area) : area;
      version++;
    },
    reset() {
      pixels = undefined;
      unbuildable = undefined;
      water = undefined;
      image = undefined;
      imageDirty = undefined;
      version++;
    },
    get pixels() {
      return isShown() ? pixels : undefined;
    },
    get version() {
      return version;
    },
    paint2d(context, scale) {
      const heights = host.getHeights();

      if (!heights || !isShown() || !pixels) {
        return;
      }

      const columns = Math.max(1, heights.width - 1);
      const rows = Math.max(1, heights.height - 1);

      if (!image || image.data.width !== columns || image.data.height !== rows) {
        const canvas = document.createElement('canvas');

        canvas.width = columns;
        canvas.height = rows;
        image = { canvas, data: new ImageData(columns, rows) };
        imageDirty = { x: 0, y: 0, width: columns, height: rows };
      }
      if (imageDirty) {
        const x0 = Math.max(imageDirty.x, 0);
        const y0 = Math.max(imageDirty.y, 0);
        const x1 = Math.min(imageDirty.x + imageDirty.width, columns);
        const y1 = Math.min(imageDirty.y + imageDirty.height, rows);

        for (let y = y0; y < y1; y++) {
          const row = rows - 1 - y;

          image.data.data.set(pixels.subarray((y * columns + x0) * 4, (y * columns + x1) * 4), (row * columns + x0) * 4);
        }
        if (x1 > x0 && y1 > y0) {
          image.canvas.getContext('2d')?.putImageData(image.data, 0, 0, x0, rows - y1, x1 - x0, y1 - y0);
        }
        imageDirty = undefined;
      }
      context.save();
      context.imageSmoothingEnabled = false;
      context.drawImage(image.canvas, 0, context.canvas.height - rows * scale, columns * scale, rows * scale);
      context.restore();
    },
  };

  return overlay;
};
