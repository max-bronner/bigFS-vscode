import { createRandom, hashPoint } from '../noise';
import { RIM_STYLES, type RimStyle } from '../archetypes/archetypeTypes';
import { RIM_PREFERENCES, type ResolvedSettings } from '../generationSettings';
import type { RolePlan } from './growRoles';
import type { LayerPlan } from './planLayers';
import { getEdgeKey, type RegionGraph } from './planRegions';

export const MAX_RIM_STYLES = 3;

export const DOMINANT_SHARE = 0.5;

const DOMINANT_TARGET = 0.6;

const STEPPED_LEAST_STEP = 40;
const SLOPE_BAND_MOST_STEP = 70;

export interface Rim {
  low: number;
  high: number;
  style: RimStyle;
  length: number;
}

export interface RimPlan {
  rims: Rim[];
  byEdge: Map<number, Rim>;
  styles: RimStyle[];
  lengths: Partial<Record<RimStyle, number>>;
}

const isAllowed = (style: RimStyle, step: number) =>
  (style !== 'steppedTerraces' || step >= STEPPED_LEAST_STEP) && (style !== 'slopeBand' || step <= SLOPE_BAND_MOST_STEP);

const drawStyle = (weights: Partial<Record<RimStyle, number>>, draw: number): RimStyle | undefined => {
  const listed = RIM_STYLES.filter((style) => (weights[style] ?? 0) > 0);
  const total = listed.reduce((sum, style) => sum + weights[style]!, 0);
  let left = draw * total;

  for (const style of listed) {
    left -= weights[style]!;
    if (left < 0) {
      return style;
    }
  }
  return listed[listed.length - 1];
};

export const planRims = (graph: RegionGraph, roles: RolePlan, layers: LayerPlan, settings: ResolvedSettings, seed: number): RimPlan => {
  const random = createRandom(seed, 0x41e);
  const step = settings.layerStep;
  const weights = Object.fromEntries(
    RIM_STYLES.filter((style) => isAllowed(style, step)).map((style) => [style, settings.archetype.rims.weights[style] ?? 0]),
  ) as Partial<Record<RimStyle, number>>;
  const preferred = RIM_PREFERENCES[settings.rims];
  const dominant =
    (preferred && isAllowed(preferred, step) ? preferred : undefined) ?? settings.archetype.rims.dominant ?? drawStyle(weights, random.next()) ?? 'cliff';
  const styles: RimStyle[] = [dominant];
  const others = random.next() * MAX_RIM_STYLES;

  for (let at = 1; at < Math.floor(others) + 1 && at < MAX_RIM_STYLES; at++) {
    const left = Object.fromEntries(Object.entries(weights).filter(([style]) => !styles.includes(style as RimStyle))) as Partial<Record<RimStyle, number>>;
    const style = drawStyle(left, random.next());

    if (style) {
      styles.push(style);
    }
  }

  const orbits: { key: number; edges: Rim[]; length: number }[] = [];
  const seen = new Set<number>();

  for (const [key, length] of graph.edges) {
    const a = Math.floor(key / 65536);
    const b = key % 65536;

    if (seen.has(key) || roles.roles[a] === 'wild' || roles.roles[b] === 'wild' || layers.layers[a] === layers.layers[b]) {
      continue;
    }
    const edges: Rim[] = [];

    graph.images[a].forEach((imageA, image) => {
      const imageB = graph.images[b][image];
      const imageKey = getEdgeKey(imageA, imageB);

      if (!seen.has(imageKey) && graph.edges.has(imageKey)) {
        seen.add(imageKey);
        const [low, high] = layers.layers[imageA] < layers.layers[imageB] ? [imageA, imageB] : [imageB, imageA];

        edges.push({ low, high, style: dominant, length: graph.edges.get(imageKey)! });
      }
    });
    seen.add(key);
    orbits.push({ key, edges, length: edges.reduce((sum, edge) => sum + edge.length, 0) || length });
  }
  orbits.sort((a, b) => hashPoint(a.key, 0x3d, seed) - hashPoint(b.key, 0x3d, seed));

  const total = orbits.reduce((sum, orbit) => sum + orbit.length, 0);
  const lengths: Partial<Record<RimStyle, number>> = {};
  const otherWeights = styles.slice(1).map((style) => weights[style] ?? 1);
  const otherTotal = otherWeights.reduce((sum, weight) => sum + weight, 0);
  let laid = 0;

  for (const orbit of orbits) {
    let style = dominant;

    if (styles.length > 1 && (lengths[dominant] ?? 0) >= DOMINANT_TARGET * total) {
      const left = laid - (lengths[dominant] ?? 0);
      const lagging = styles.slice(1).map((each, at) => (left * otherWeights[at]) / otherTotal - (lengths[each] ?? 0));

      style = styles[1 + lagging.indexOf(Math.max(...lagging))];
    }
    for (const edge of orbit.edges) {
      edge.style = style;
    }
    lengths[style] = (lengths[style] ?? 0) + orbit.length;
    laid += orbit.length;
  }
  const rims = orbits.flatMap((orbit) => orbit.edges);

  return {
    rims,
    byEdge: new Map(rims.map((rim) => [getEdgeKey(rim.low, rim.high), rim])),
    styles: styles.filter((style) => lengths[style]),
    lengths,
  };
};
