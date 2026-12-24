import { pickWeighted } from '../../../core/pickWeighted';
import type { RiverForm } from '../archetypes/archetypeTypes';
import { createRandom, type Random } from '../noise';

export type BedMaterial = 'gravel' | 'sand' | 'mud' | 'rock';

export interface BedShape {
  depth: readonly [number, number];
  flatness: number;
  skew: number;
  rough: number;
  roughScale: number;
}

export const BED_SHAPES: Readonly<Record<BedMaterial, BedShape>> = {
  gravel: { depth: [8, 13], flatness: 4, skew: 0.4, rough: 2.2, roughScale: 90 },
  sand: { depth: [8, 12], flatness: 2.2, skew: 0.65, rough: 1.4, roughScale: 150 },
  mud: { depth: [7.5, 10], flatness: 7, skew: 0.2, rough: 0.8, roughScale: 60 },
  rock: { depth: [13, 20], flatness: 2.6, skew: 0.3, rough: 3, roughScale: 55 },
};

export const SHALLOW_RIVER: readonly [number, number] = [2.6, 3.9];

export type RiverSides = 'level' | 'cut' | 'dale';

export interface RiverNature {
  materials: readonly [BedMaterial, BedMaterial];
  isShallow: boolean;
  sides: RiverSides;
  sunk: number;
}

const MATERIAL_WEIGHTS: Readonly<Record<RiverForm, Record<BedMaterial, number>>> = {
  brook: { gravel: 4, sand: 1, mud: 1.5, rock: 2 },
  winding: { gravel: 3, sand: 2.5, mud: 2, rock: 1.5 },
  gorge: { gravel: 1, sand: 0, mud: 0, rock: 5 },
  broad: { gravel: 1.5, sand: 3, mud: 3, rock: 0.3 },
  braided: { gravel: 4, sand: 2.5, mud: 0.5, rock: 0 },
};

const MIXED_CHANCE = 0.45;
const NEXT_MATERIAL: Readonly<Record<BedMaterial, BedMaterial>> = { rock: 'gravel', gravel: 'sand', sand: 'mud', mud: 'sand' };

const SHALLOW_CHANCES: Readonly<Record<RiverForm, number>> = { brook: 0.45, winding: 0.14, gorge: 0, broad: 0.2, braided: 0.35 };

const SIDE_WEIGHTS: Readonly<Record<RiverSides, number>> = { level: 3, cut: 3.5, dale: 3.5 };
const SUNK: Readonly<Record<RiverSides, readonly [number, number]>> = { level: [0, 0], cut: [12, 22], dale: [9, 17] };

const STEP_LEFT = 12;

const within = ([low, high]: readonly [number, number], random: Random) => low + (high - low) * random.next();

export const pickRiverNature = (form: RiverForm, layerStep: number, hasBridges: boolean, seed: number): RiverNature => {
  const random = createRandom(seed, 0x4a7e);
  const pickKey = <T extends string>(weights: Readonly<Record<T, number>>): T => pickWeighted((Object.entries(weights) as [T, number][]).map(([key, weight]) => ({ key, weight })), random.next())!.key;
  const first = pickKey(MATERIAL_WEIGHTS[form]);
  const second = random.next() < MIXED_CHANCE ? NEXT_MATERIAL[first] : first;
  const isShallow = random.next() < SHALLOW_CHANCES[form] && !hasBridges;
  const sides = form === 'gorge' ? 'cut' : pickKey(SIDE_WEIGHTS);
  const sunk = Math.max(0, Math.min(Math.round(within(SUNK[sides], random)), layerStep - STEP_LEFT));

  return { materials: [first, second], isShallow, sides: sunk ? sides : 'level', sunk };
};
