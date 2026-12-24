import type { Vec3 } from '../../formats/particles/particleDef';
import type { LineColor } from '../shared/viewer/pushLine';

export interface PlacedSystem {
  name: string;
  origin: Vec3;
}

export interface ShapeLayer extends PlacedSystem {
  isSelected: boolean;
}

export const MAX_SHAPE_LAYERS = 256;

const LAYER_COLOURS: readonly [number, number, number][] = [
  [1, 0.8, 0.2],
  [1, 0.45, 0.85],
  [0.45, 1, 0.45],
  [1, 0.5, 0.3],
  [0.65, 0.6, 1],
  [1, 1, 0.6],
  [1, 0.35, 0.35],
  [0.7, 0.85, 0.6],
];
export const SELECTED_COLOUR: LineColor = [0.25, 0.85, 1, 1];

export const getLayerColour = (index: number, isDimmed: boolean): LineColor => [...LAYER_COLOURS[index % LAYER_COLOURS.length], isDimmed ? 0.55 : 0.9];

const keyOf = ({ name, origin }: PlacedSystem) => `${name.toLowerCase()} ${origin.map((each) => Math.round(each)).join(' ')}`;

export const listShapeLayers = (
  planned: readonly PlacedSystem[],
  live: readonly PlacedSystem[],
  keep: boolean,
  selected: string | undefined,
): ShapeLayer[] => {
  const plannedNames = new Set(planned.map((system) => system.name.toLowerCase()));
  const shown = [...planned, ...live.filter((system) => !plannedNames.has(system.name.toLowerCase()))];
  const layers = new Map<string, ShapeLayer>();

  for (const { name, origin } of shown) {
    const isSelected = name.toLowerCase() === selected;
    const key = keyOf({ name, origin });

    if ((keep || isSelected) && !layers.has(key) && (layers.size < MAX_SHAPE_LAYERS || isSelected)) {
      layers.set(key, { name, origin, isSelected });
    }
  }
  return [...layers.values()].sort((a, b) => Number(a.isSelected) - Number(b.isSelected));
};
