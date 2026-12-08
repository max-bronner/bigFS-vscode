import type { MapSurvey } from './surveyMap';

export interface RetailRange {
  id: string;
  label: string;
  retail: { median: number; low: number; high: number };
  target: [number, number];
  measure(survey: MapSurvey): number | undefined;
}

export interface RangeComparison {
  range: RetailRange;
  count: number;
  median: number;
  low: number;
  high: number;
  withinRetail: number;
  withinTarget: number;
}

const getMedian = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);

  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
};

const RETAIL_CROSSING_DEPTH = { median: 3, low: 1, high: 3.4 };
const RETAIL_WATERFALLS = { median: 0, low: 0, high: 3 };
const RETAIL_WET = { median: 0.001, low: 0, high: 0.544 };
const RETAIL_FOAM = { median: 2.7, low: 0, high: 24.4 };

export const RETAIL_RANGES: readonly RetailRange[] = [
  { id: 'layers', label: 'walkable layers', retail: { median: 2, low: 1, high: 4 }, target: [1, 5], measure: (survey) => survey.layers.length },
  {
    id: 'layerStep',
    label: 'layer step',
    retail: { median: 48, low: 24, high: 100 },
    target: [24, 100],
    measure: (survey) => (survey.layerSteps.length ? getMedian(survey.layerSteps) : undefined),
  },
  {
    id: 'rampGradient',
    label: 'ramp gradient',
    retail: { median: 0.27, low: 0.08, high: 0.54 },
    target: [0.2, 0.35],
    measure: (survey) => (survey.ramps.length ? getMedian(survey.ramps.map((ramp) => ramp.gradient)) : undefined),
  },
  {
    id: 'rampLength',
    label: 'ramp length',
    retail: { median: 166, low: 63, high: 620 },
    target: [100, 300],
    measure: (survey) => (survey.ramps.length ? getMedian(survey.ramps.map((ramp) => ramp.length)) : undefined),
  },
  {
    id: 'rampsPerStep',
    label: 'ramps per layer pair',
    retail: { median: 5, low: 1, high: 12 },
    target: [2, 12],
    measure: (survey) => (survey.rampsPerStep.length ? getMedian(survey.rampsPerStep) : undefined),
  },
  {
    id: 'bottleneck',
    label: 'start bottleneck (narrowest pair)',
    retail: { median: 370, low: 90, high: 1350 },
    target: [250, 1350],
    measure: (survey) => (survey.bottlenecks.length ? Math.min(...survey.bottlenecks) : undefined),
  },
  {
    id: 'opponentWalk',
    label: 'walk to the nearest opponent (shortest)',
    retail: { median: 2014, low: 1374, high: 4272 },
    target: [1300, 4300],
    measure: (survey) => {
      const walks = survey.paths.perStart.flatMap((paths) => (paths.nearestOpponent === undefined ? [] : [paths.nearestOpponent]));

      return walks.length ? Math.min(...walks) : undefined;
    },
  },
  {
    id: 'opponentFairness',
    label: 'opponent walk fairness (least / most)',
    retail: { median: 0.99, low: 0.717, high: 1 },
    target: [0.9, 1],
    measure: (survey) => survey.paths.opponentFairness,
  },
  {
    id: 'expansionFairness',
    label: 'expansion walk fairness (maps with sites)',
    retail: { median: 0.868, low: 0.314, high: 1 },
    target: [0.9, 1],
    measure: (survey) => survey.paths.expansionFairness,
  },
  {
    id: 'fordFairness',
    label: 'ford walk fairness (maps with fords)',
    retail: { median: 0.902, low: 0.206, high: 1 },
    target: [0.9, 1],
    measure: (survey) => survey.paths.fordFairness,
  },
  {
    id: 'baseSpace',
    label: 'base space (reached share within 400, least)',
    retail: { median: 1, low: 0.914, high: 1 },
    target: [0.95, 1],
    measure: (survey) => (survey.paths.perStart.length ? Math.min(...survey.paths.perStart.map((paths) => paths.baseSpace)) : undefined),
  },
  {
    id: 'entrances',
    label: 'entrances per base (median)',
    retail: { median: 3, low: 1, high: 7 },
    target: [1, 4],
    measure: (survey) => (survey.paths.perStart.length ? getMedian(survey.paths.perStart.map((paths) => paths.entrances)) : undefined),
  },
  {
    id: 'rimStyles',
    label: 'rim styles (maps with two layers or more)',
    retail: { median: 1, low: 0, high: 4 },
    target: [1, 3],
    measure: (survey) => (survey.layers.length >= 2 ? survey.rims.styles : undefined),
  },
  {
    id: 'rimDominant',
    label: 'dominant rim style share',
    retail: { median: 0.753, low: 0.434, high: 1 },
    target: [0.5, 1],
    measure: (survey) => survey.rims.dominantShare || undefined,
  },
  { id: 'reachedSlope', label: 'reachable slope p99', retail: { median: 0.48, low: 0.15, high: 0.76 }, target: [0, 0.5], measure: (survey) => survey.slopes.reachedP99 },
  { id: 'flat', label: 'flat share (< 0.1)', retail: { median: 0.705, low: 0.447, high: 0.879 }, target: [0.6, 0.8], measure: (survey) => survey.slopes.flat },
  { id: 'cliff', label: 'cliff cells (> 0.98)', retail: { median: 0.079, low: 0.012, high: 0.223 }, target: [0.03, 0.15], measure: (survey) => survey.slopes.cliff },
  { id: 'impassable', label: 'impassable', retail: { median: 0.144, low: 0.016, high: 0.505 }, target: [0.1, 0.3], measure: (survey) => survey.passability.impassable },
  { id: 'edgeBand', label: 'edge band impassable', retail: { median: 0.584, low: 0.013, high: 1 }, target: [0.5, 1], measure: (survey) => survey.passability.edgeBand },
  { id: 'highGround', label: 'high ground impassable', retail: { median: 0.916, low: 0, high: 1 }, target: [0.95, 1], measure: (survey) => survey.passability.highGround },
  { id: 'unreachable', label: 'unreachable passable', retail: { median: 0, low: 0, high: 0.057 }, target: [0, 0], measure: (survey) => survey.passability.unreachable },
  {
    id: 'mountainAbove',
    label: 'mountain height above walkable',
    retail: { median: 143, low: 91, high: 511 },
    target: [60, 660],
    measure: (survey) => survey.heights.mountainAbove,
  },
  {
    id: 'waterLevels',
    label: 'water levels (maps with water)',
    retail: { median: 1, low: 1, high: 4 },
    target: [1, 4],
    measure: (survey) => (survey.water.standing ? survey.water.levels.length : undefined),
  },
  {
    id: 'riverWidth',
    label: 'river width (maps with rivers)',
    retail: { median: 185, low: 106, high: 213 },
    target: [100, 300],
    measure: (survey) => survey.water.riverWidth,
  },
  {
    id: 'crossings',
    label: 'crossings (maps with rivers)',
    retail: { median: 2, low: 0, high: 3 },
    target: [1, 4],
    measure: (survey) => (survey.water.rivers ? survey.water.crossings : undefined),
  },
  {
    id: 'crossingDepth',
    label: 'crossing water depth (maps with crossings)',
    retail: RETAIL_CROSSING_DEPTH,
    target: [1.5, 3.5],
    measure: (survey) => survey.water.crossingDepth,
  },
  {
    id: 'waterfalls',
    label: 'waterfall models (maps with water)',
    retail: RETAIL_WATERFALLS,
    target: [0, 12],
    measure: (survey) => (survey.water.standing ? survey.water.waterfalls : undefined),
  },
  {
    id: 'foamPerKm',
    label: 'foam and ripples per km of river (maps with rivers)',
    retail: RETAIL_FOAM,
    target: [2, 6],
    measure: (survey) => survey.water.foamPerKm,
  },
  { id: 'wet', label: 'water share of play', retail: RETAIL_WET, target: [0, 0.3], measure: (survey) => survey.water.wet },
  {
    id: 'fordSegments',
    label: 'ford segments (maps with rivers)',
    retail: { median: 0, low: 0, high: 3 },
    target: [1, 4],
    measure: (survey) => (survey.water.rivers ? survey.water.fordSegments : undefined),
  },
  {
    id: 'classes',
    label: 'texture classes used',
    retail: { median: 33, low: 21, high: 64 },
    target: [25, 45],
    measure: (survey) => survey.textures?.used,
  },
  {
    id: 'perWindow',
    label: 'classes per 8x8 window',
    retail: { median: 3.5, low: 2.2, high: 4.5 },
    target: [3, 5],
    measure: (survey) => survey.textures?.perWindow,
  },
  {
    id: 'blended',
    label: 'blended cells',
    retail: { median: 0.349, low: 0.152, high: 0.439 },
    target: [0.3, 0.4],
    measure: (survey) => survey.textures?.blended,
  },
  {
    id: 'hardEdges',
    label: 'hard texture edges in play',
    retail: { median: 3777, low: 531, high: 13278 },
    target: [0, 0],
    measure: (survey) => survey.textures?.hardEdges,
  },
  {
    id: 'speckle',
    label: 'cells in texture patches under 5 cells',
    retail: { median: 0.017, low: 0.004, high: 0.047 },
    target: [0, 0.03],
    measure: (survey) => survey.textures?.patches.speckle,
  },
  {
    id: 'patchMedian',
    label: 'median texture patch of 5+ cells',
    retail: { median: 26, low: 17, high: 60 },
    target: [20, 45],
    measure: (survey) => survey.textures?.patches.medianCells,
  },
  {
    id: 'cellPatch',
    label: 'texture patch the median cell lies in',
    retail: { median: 245, low: 73, high: 126143 },
    target: [150, 2000],
    measure: (survey) => survey.textures?.patches.cellMedianCells,
  },
  { id: 'biomeFamilies', label: 'terrain families over 5%', retail: { median: 3, low: 1, high: 6 }, target: [1, 4], measure: (survey) => survey.biomes?.families.length },
  {
    id: 'biomeLargest',
    label: 'largest family region (share of play)',
    retail: { median: 0.542, low: 0.057, high: 1 },
    target: [0.3, 1],
    measure: (survey) => (survey.biomes ? Math.min(1, survey.biomes.largestCells / Math.max(1, survey.playCells)) : undefined),
  },
  { id: 'waterLooks', label: 'water looks (maps with water)', retail: { median: 1, low: 1, high: 2 }, target: [1, 3], measure: (survey) => (survey.water.standing ? survey.waterLooks : undefined) },
  { id: 'trees', label: 'trees per 1,000 cells', retail: { median: 2.1, low: 0, high: 5.5 }, target: [1.3, 3.3], measure: (survey) => survey.treesPer1000 },
  {
    id: 'wood1000',
    label: 'wood within 1,000 of a start (median)',
    retail: { median: 64, low: 0, high: 137 },
    target: [45, 90],
    measure: (survey) => (survey.wood.perStart.length ? getMedian(survey.wood.perStart.map((counts) => counts[2])) : undefined),
  },
  {
    id: 'wood400',
    label: 'wood within 400 of a start (median)',
    retail: { median: 4, low: 0, high: 22 },
    target: [0, 5],
    measure: (survey) => (survey.wood.perStart.length ? getMedian(survey.wood.perStart.map((counts) => counts[0])) : undefined),
  },
  {
    id: 'wood700',
    label: 'wood within 700 of a start (median)',
    retail: { median: 32, low: 0, high: 67 },
    target: [20, 45],
    measure: (survey) => (survey.wood.perStart.length ? getMedian(survey.wood.perStart.map((counts) => counts[1])) : undefined),
  },
  {
    id: 'woodFairness',
    label: 'wood fairness (most / fewest within 1,000)',
    retail: { median: 1.41, low: 1, high: 8.33 },
    target: [1, 1.1],
    measure: (survey) => (survey.wood.perStart.length >= 2 && Number.isFinite(survey.wood.fairness) ? survey.wood.fairness : undefined),
  },
  {
    id: 'woodWalkFairness',
    label: 'wood fairness by walk (least / most within 1,000)',
    retail: { median: 0.743, low: 0.015, high: 1 },
    target: [0.9, 1],
    measure: (survey) => survey.paths.woodFairness,
  },
  { id: 'treeSpacing', label: 'tree nearest neighbour', retail: { median: 41, low: 31, high: 60 }, target: [30, 60], measure: (survey) => (survey.wood.trees > 1 ? survey.wood.nearestMedian : undefined) },
  { id: 'largestGrove', label: 'largest grove (80-unit linkage)', retail: { median: 17, low: 6, high: 43 }, target: [10, 43], measure: (survey) => (survey.wood.trees ? survey.wood.largestGrove : undefined) },
  { id: 'undergrowth', label: 'undergrowth per 1,000 cells', retail: { median: 4.22, low: 0.07, high: 15 }, target: [3, 8], measure: (survey) => survey.density.undergrowth ?? 0 },
  { id: 'rocks', label: 'rocks per 1,000 cells', retail: { median: 0.6, low: 0, high: 1.8 }, target: [0.4, 1], measure: (survey) => survey.density.rock ?? 0 },
  { id: 'ruins', label: 'ruins per 1,000 cells', retail: { median: 0.11, low: 0, high: 6.78 }, target: [0.05, 0.6], measure: (survey) => survey.density.ruin ?? 0 },
  { id: 'waterLife', label: 'water life per 1,000 cells (maps with water)', retail: { median: 0.08, low: 0, high: 1.27 }, target: [0.05, 1.3], measure: (survey) => (survey.water.standing ? (survey.density.water ?? 0) : undefined) },
  { id: 'critters', label: 'critters per 1,000 cells', retail: { median: 0.06, low: 0, high: 0.47 }, target: [0, 0.47], measure: (survey) => survey.density.critter ?? 0 },
  { id: 'sites', label: 'structures per 1,000 cells (farm markers, flags, lairs)', retail: { median: 0.23, low: 0.15, high: 0.36 }, target: [0.15, 0.36], measure: (survey) => survey.density.structure ?? 0 },
];

const isWithin = (value: number, low: number, high: number) => value >= low - 1e-9 && value <= high + 1e-9;

export const compareToRetail = (surveys: readonly MapSurvey[], ranges: readonly RetailRange[] = RETAIL_RANGES): RangeComparison[] =>
  ranges.flatMap((range) => {
    const values = surveys.map((survey) => range.measure(survey)).filter((value): value is number => value !== undefined && Number.isFinite(value));

    if (!values.length) {
      return [];
    }
    return [
      {
        range,
        count: values.length,
        median: getMedian(values),
        low: Math.min(...values),
        high: Math.max(...values),
        withinRetail: values.filter((value) => isWithin(value, range.retail.low, range.retail.high)).length,
        withinTarget: values.filter((value) => isWithin(value, ...range.target)).length,
      },
    ];
  });

const formatValue = (id: string, value: number): string =>
  ['flat', 'cliff', 'impassable', 'edgeBand', 'highGround', 'unreachable', 'blended', 'rimDominant', 'biomeLargest', 'baseSpace', 'wet'].includes(id)
    ? `${(value * 100).toFixed(1)}%`
    : Math.abs(value) < 10 && !Number.isInteger(value)
      ? value.toFixed(2)
      : String(Math.round(value));

export const formatRetailComparison = (rows: readonly RangeComparison[]): string => {
  const lines = ['| metric | retail median (range) | target | measured median (range) | within retail | within target |', '|---|---|---|---|---|---|'];

  for (const row of rows) {
    const { id, label, retail, target } = row.range;
    const format = (value: number) => formatValue(id, value);

    lines.push(
      `| ${label} | ${format(retail.median)} (${format(retail.low)}-${format(retail.high)}) | ${format(target[0])}-${format(target[1])} | ` +
        `${format(row.median)} (${format(row.low)}-${format(row.high)}) | ${row.withinRetail}/${row.count} | ${row.withinTarget}/${row.count} |`,
    );
  }
  return lines.join('\n');
};
