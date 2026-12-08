import type { MapBlendRecord, MapTextureClass } from '../../../formats/map/mapBlendTiles';
import { createBlendRecordIndex, getBlendShapes, getNeighbourMask, regenerateBlends } from '../../terrain/blendGenerate';
import { createTileLayout, getStampedTile } from '../../terrain/tileLayout';
import type { GroundPlan } from './planGroundTypes';

export interface PaintedGround {
  tiles: Uint16Array;
  blends: Uint32Array;
  extraBlends: Uint32Array;
  records: MapBlendRecord[];
  merged: number;
}

const MERGE_PASSES = 64;

const CELL_LAYERS = 2;

export const mergeCrowdedCells = (plan: GroundPlan): number => {
  const { width, height, types, ranks, parts } = plan;
  const isOver = (over: number, under: number) => ranks[over] > ranks[under] || (ranks[over] === ranks[under] && types[over] > types[under]);
  let merged = 0;

  for (let pass = 0; pass < MERGE_PASSES; pass++) {
    let changed = 0;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * width + x;
        const over = new Map<number, number>();

        getNeighbourMask(width, height, x, y, (neighbour) => {
          if (types[neighbour] !== types[at] && isOver(neighbour, at) && (over.get(types[neighbour]) ?? -1) < ranks[neighbour]) {
            over.set(types[neighbour], ranks[neighbour]);
          }
          return false;
        });
        if (!over.size) {
          continue;
        }
        let layers = 0;

        for (const type of over.keys()) {
          layers += getBlendShapes(getNeighbourMask(width, height, x, y, (neighbour) => types[neighbour] === type)).length;
        }
        if (layers <= CELL_LAYERS) {
          continue;
        }
        const [type, rank] = [...over].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];

        types[at] = type;
        ranks[at] = rank;
        parts[at] = rank - 1;
        changed++;
      }
    }
    merged += changed;
    if (!changed) {
      break;
    }
  }
  return merged;
};

export const paintGround = (plan: GroundPlan, classes: readonly MapTextureClass[], recordLimit = 0xffffffff): PaintedGround => {
  const merged = mergeCrowdedCells(plan);
  const { width, height, types, ranks } = plan;
  const count = width * height;
  const tiles = new Uint16Array(count);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      tiles[y * width + x] = getStampedTile(classes[types[y * width + x]], x, y);
    }
  }
  const blends = new Uint32Array(count);
  const extraBlends = new Uint32Array(count);
  const records: MapBlendRecord[] = [];
  const layout = createTileLayout(classes);

  regenerateBlends(
    {
      width,
      height,
      tiles,
      blends,
      extraBlends,
      records,
      classes,
      getClass: (tile) => layout.getCell(tile)?.textureClass,
      ranks,
      before: { tiles, blends: new Uint32Array(count), extraBlends: new Uint32Array(count) },
    },
    { x: 0, y: 0, width, height },
    createBlendRecordIndex(records, recordLimit),
  );
  return { tiles, blends, extraBlends, records, merged };
};
