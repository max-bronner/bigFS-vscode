import { toPlainAnchors, type LayoutAnchors } from '../layoutAnchors';
import { blurField, sampleField, type FieldSpec, type PlanGrid } from './planGrid';

export const NATURAL_SHARES = {
  regions: 0.3,
  terraces: 0.45,
  mountains: 0.7,
  shores: 0.6,
  ground: 0.6,
} as const;

export const sampleNaturalField = (grid: PlanGrid, anchors: LayoutAnchors, spec: FieldSpec, share: number): Float32Array => {
  const symmetric = sampleField(grid, anchors, spec);

  if (anchors.imageKind === 'none' || share <= 0) {
    return symmetric;
  }
  const plain = sampleField(grid, toPlainAnchors(anchors), { ...spec, seed: spec.seed ^ 0x6e47 });
  const spread = Math.hypot(1 - share, share);

  return symmetric.map((value, at) => Math.min(1, Math.max(0, 0.5 + ((value - 0.5) * (1 - share) + (plain[at] - 0.5) * share) / spread)));
};

export interface FieldWarp {
  dx: Float32Array;
  dy: Float32Array;
}

export const createFieldWarp = (rawPotential: Float32Array, width: number, height: number, reach: number): FieldWarp => {
  const potential = blurField(rawPotential, width, height, Math.max(1, Math.round(reach)));
  const dx = new Float32Array(width * height);
  const dy = new Float32Array(width * height);
  let total = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;

      dx[at] = (potential[y * width + Math.min(width - 1, x + 1)] - potential[y * width + Math.max(0, x - 1)]) / 2;
      dy[at] = (potential[Math.min(height - 1, y + 1) * width + x] - potential[Math.max(0, y - 1) * width + x]) / 2;
      total += Math.hypot(dx[at], dy[at]);
    }
  }
  const scale = reach / Math.max(1e-9, total / Math.max(1, width * height));

  for (let at = 0; at < dx.length; at++) {
    dx[at] = Math.min(2 * reach, Math.max(-2 * reach, dx[at] * scale));
    dy[at] = Math.min(2 * reach, Math.max(-2 * reach, dy[at] * scale));
  }
  return { dx, dy };
};

export const warpField = (field: ArrayLike<number>, warp: FieldWarp, width: number, height: number, strength = 1): Float32Array => {
  const warped = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const fx = Math.min(width - 1.001, Math.max(0, x + warp.dx[at] * strength));
      const fy = Math.min(height - 1.001, Math.max(0, y + warp.dy[at] * strength));
      const lx = Math.floor(fx);
      const ly = Math.floor(fy);
      const [tx, ty] = [fx - lx, fy - ly];
      const corner = ly * width + lx;
      const bottom = field[corner] + (field[corner + 1] - field[corner]) * tx;
      const top = field[corner + width] + (field[corner + width + 1] - field[corner + width]) * tx;

      warped[at] = bottom + (top - bottom) * ty;
    }
  }
  return warped;
};
