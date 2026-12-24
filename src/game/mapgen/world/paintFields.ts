import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { getValueNoise } from '../noise';
import { createPlanGrid } from '../plan/planGrid';
import type { PlannedField } from './layField';
import { GROUND_PARTS, type GroundPlan } from './planGroundTypes';

export const paintFields = (plan: GroundPlan, terrain: ShapedTerrain, fields: readonly PlannedField[], hasType: (name: string) => boolean = () => true): GroundPlan => {
  if (!fields.length) {
    return plan;
  }
  const { width, height } = plan;
  const grid = createPlanGrid(width, height, terrain.settings.border);
  const names = [...plan.names];
  const types = Uint16Array.from(plan.types);
  const parts = Uint8Array.from(plan.parts);
  const ranks = Uint8Array.from(plan.ranks);
  const dirt = GROUND_PARTS.indexOf('dirt');

  for (const { centre, half, textures } of fields) {
    const name = textures.find(hasType);

    if (!name) {
      continue;
    }
    const type = names.includes(name) ? names.indexOf(name) : names.push(name) - 1;
    const [column, row] = grid.toSample(centre[0] - half[0], centre[1] - half[1]).map(Math.floor);

    for (let y = Math.max(0, row); y < height && y <= row + (2 * half[1]) / 10 + 1; y++) {
      for (let x = Math.max(0, column); x < width && x <= column + (2 * half[0]) / 10 + 1; x++) {
        const [left, bottom] = grid.toWorld(x, y);
        const inside = Math.min(half[0] - Math.abs(left + 5 - centre[0]), half[1] - Math.abs(bottom + 5 - centre[1]));

        if (inside > 0 && (inside > 10 || getValueNoise(left, bottom, 28, 0xf1e1d) > 0.3)) {
          const at = y * width + x;

          types[at] = type;
          parts[at] = dirt;
          ranks[at] = dirt + 1;
        }
      }
    }
  }
  return { ...plan, names, types, parts, ranks };
};
