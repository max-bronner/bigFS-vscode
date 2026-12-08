import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { getFractalNoise, hashPoint } from '../mapgen/noise';
import type { BrushTexturePart } from '../mapbrush/mapBrush';
import { findAutoPaintRule } from './autoPaint';
import type { AutoPaintRule, CellGround } from './autoPaint';

export interface TextureMix {
  rules: AutoPaintRule[];
  weighted: { textureClass: number; weight: number }[];
  seed: number;
}

export const PATCH_CELLS = 4;

const PATCH_WARP = 3;
const WARP_SCALE = 6;

export const resolveTextureMix = (
  part: BrushTexturePart,
  classes: readonly MapTextureClass[],
  seed: number,
): { mix: TextureMix; missing: string[] } => {
  const byName = new Map(classes.map((entry, index) => [entry.name.toLowerCase(), index]));
  const mix: TextureMix = { rules: [], weighted: [], seed };
  const missing: string[] = [];

  for (const texture of part.textures) {
    const textureClass = byName.get(texture.name.toLowerCase());

    if (textureClass === undefined) {
      if (!missing.some((name) => name.toLowerCase() === texture.name.toLowerCase())) {
        missing.push(texture.name);
      }
    } else if (texture.condition) {
      mix.rules.push({ condition: texture.condition, value: texture.value ?? 0, textureClass });
    } else if (texture.weight > 0) {
      mix.weighted.push({ textureClass, weight: texture.weight });
    }
  }
  return { mix, missing };
};

export const FULL_COVER = 100;

export const isMixEmpty = (mix: TextureMix): boolean => !mix.rules.length && !mix.weighted.length;

const findPatch = (x: number, y: number, seed: number): [number, number] => {
  const px = x + 0.5 + (getFractalNoise(x, y, WARP_SCALE, seed ^ 0x3a7) - 0.5) * 2 * PATCH_WARP;
  const py = y + 0.5 + (getFractalNoise(x, y, WARP_SCALE, seed ^ 0x9e1) - 0.5) * 2 * PATCH_WARP;
  const column = Math.floor(px / PATCH_CELLS);
  const row = Math.floor(py / PATCH_CELLS);
  let best: [number, number] = [column, row];
  let bestDistance = Infinity;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const hash = hashPoint(column + dx, row + dy, seed ^ 0x7e57);
      const jx = ((hash & 0xffff) / 0x10000) * PATCH_CELLS;
      const jy = ((hash >>> 16) / 0x10000) * PATCH_CELLS;
      const distance = ((column + dx) * PATCH_CELLS + jx - px) ** 2 + ((row + dy) * PATCH_CELLS + jy - py) ** 2;

      if (distance < bestDistance) {
        bestDistance = distance;
        best = [column + dx, row + dy];
      }
    }
  }
  return best;
};

export const pickMixedClass = (mix: TextureMix, ground: CellGround, x: number, y: number): { textureClass: number; rank: number } | undefined => {
  const found = findAutoPaintRule(mix.rules, ground);

  if (found >= 0) {
    return { textureClass: mix.rules[found].textureClass, rank: mix.rules.length - found + 2 };
  }

  const total = mix.weighted.reduce((sum, entry) => sum + entry.weight, 0);

  if (total <= 0) {
    return undefined;
  }

  const [column, row] = findPatch(x, y, mix.seed);
  const hash = hashPoint(column, row, mix.seed);
  let left = (hash / 0x100000000) * Math.max(total, FULL_COVER);

  for (const entry of mix.weighted) {
    left -= entry.weight;
    if (left < 0) {
      return { textureClass: entry.textureClass, rank: 1 + (hashPoint(row, column, mix.seed ^ 0x51) & 1) };
    }
  }
  return undefined;
};

export const getMixSeed = (name: string): number => [...name.toLowerCase()].reduce((seed, character) => hashPoint(character.charCodeAt(0), seed, 0x6d1), 0x51ed);
