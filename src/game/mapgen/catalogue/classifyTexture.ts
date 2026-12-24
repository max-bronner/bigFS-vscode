import {
  CATALOGUE_BIOMES,
  USABLE_CONFIDENCE,
  getClimateHint,
  getTextureFamily,
  type CatalogueBiome,
  type CatalogueEvidence,
  type TextureEntry,
  type TextureSituation,
  type TextureType,
} from './catalogueModel';
import { describeColour } from './measureTextureColour';
import type { TerrainFacts } from './readTemplateFacts';
import { SLOPE_BINS, type TextureUsage } from './surveyCatalogueUsage';
import { formatCount } from '../../../core/messages';
import { l10n } from '../../../core/l10n';

export interface TextureFacts {
  name: string;
  terrain?: TerrainFacts;
  colour?: readonly [number, number, number];
  tones?: TextureEntry['tones'];
  usage?: TextureUsage;
}

const REGION_BIOMES: Readonly<Record<string, Partial<Record<CatalogueBiome, number>>>> = {
  minas_tirith: { temperate: 0.6, dry: 0.4 },
  osgiliath: { temperate: 0.7, dry: 0.3 },
  "helm's_deep": { dry: 0.6, alpine: 0.4 },
  edoras: { dry: 1, temperate: 0.3 },
  the_shire: { temperate: 1, woodland: 0.4 },
  rivendell: { woodland: 1, temperate: 0.4 },
  misc_woodland: { woodland: 1, temperate: 0.4 },
  misc_grassland: { temperate: 1, dry: 0.5 },
  misc_village: { temperate: 1 },
  dead_marshes: { wasteland: 1 },
  mordor: { wasteland: 1 },
  fangorn_forest: { woodland: 1 },
  isengard: { wasteland: 0.6, dry: 0.5 },
  misty_mountains: { alpine: 1, snow: 0.8 },
  paths_of_dead: { alpine: 0.5, wasteland: 0.5 },
  moria: { alpine: 0.7, wasteland: 0.3 },
};

const CLASS_TYPES: Readonly<Record<string, TextureType>> = { grass: 'grass', dirt: 'dirt', rock: 'rock', cliff: 'cliff', snow: 'snow' };

const NAME_TYPES: readonly [RegExp, TextureType][] = [
  [/cliff/i, 'cliff'],
  [/ice\b|frozen/i, 'ice'],
  [/snow/i, 'snow'],
  [/crop|farm|field/i, 'farmland'],
  [/^DirtShire(01|05|07|08|09|10)$/i, 'farmland'],
  [/road|path|trail|parking/i, 'path'],
  [/cobble|stone(?!wall)|concrete|conc[A-Z]|brick|tile|paving|asphalt/i, 'paved'],
  [/^Con[A-Z]/, 'paved'],
  [/mud|marsh|swamp|bog/i, 'mud'],
  [/sand|beach/i, 'sand'],
  [/ash|lava|cinder|blkgt/i, 'ash'],
  [/leaf|leaves|forest|fangorn|lothlorien|oldforest|mirkwood/i, 'forestFloor'],
  [/rock|boulder|pebble|scree/i, 'rock'],
  [/flower|meadow/i, 'meadow'],
  [/grass/i, 'grass'],
  [/dirt|soil|earth/i, 'dirt'],
  [/mask|blend|wood|rug|toxic|coral|default|cine/i, 'special'],
];

const getColourBiomes = (colour: readonly [number, number, number]): Partial<Record<CatalogueBiome, number>> => {
  const { hue, saturation, lightness } = describeColour(colour);

  if (lightness > 0.62 && saturation < 0.2) {
    return { snow: 1, alpine: 0.7 };
  }
  if (lightness < 0.34 && saturation < 0.14) {
    return { wasteland: 1, alpine: 0.3 };
  }
  if (hue >= 48 && hue <= 160 && saturation >= 0.14) {
    return lightness < 0.27 ? { woodland: 1, temperate: 0.6 } : { temperate: 1, woodland: 0.7, alpine: 0.4 };
  }
  if (hue >= 18 && hue < 48 && saturation >= 0.2) {
    return { dry: 1, temperate: 0.3, wasteland: 0.2 };
  }
  return { temperate: 0.4, dry: 0.4, alpine: 0.4, wasteland: 0.4, woodland: 0.4 };
};

const addVotes = (sum: Record<CatalogueBiome, number>, votes: Partial<Record<CatalogueBiome, number>>, weight: number) => {
  for (const biome of CATALOGUE_BIOMES) {
    sum[biome] += (votes[biome] ?? 0) * weight;
  }
};

const normaliseBiomes = (sum: Record<CatalogueBiome, number>): Partial<Record<CatalogueBiome, number>> => {
  const best = Math.max(...Object.values(sum));
  const biomes: Partial<Record<CatalogueBiome, number>> = {};

  for (const biome of CATALOGUE_BIOMES) {
    const weight = best > 0 ? sum[biome] / best : 0;

    if (weight >= 0.25) {
      biomes[biome] = Number(weight.toFixed(2));
    }
  }
  return biomes;
};

const getSlopeRange = (slope: readonly number[]): [number, number] => {
  const bounds = [0, ...SLOPE_BINS, 3];
  const first = slope.findIndex((share) => share >= 0.05);
  const last = slope.length - 1 - [...slope].reverse().findIndex((share) => share >= 0.05);

  return first < 0 ? [0, 3] : [bounds[first], bounds[last + 1]];
};

const TYPE_SLOPES: Partial<Record<TextureType, [number, number]>> = { cliff: [0.98, 3], rock: [0.35, 3], snow: [0, 3], riverbed: [0, 0.98] };

export const classifyTexture = ({ name, terrain, colour, tones, usage }: TextureFacts): TextureEntry => {
  const evidence: CatalogueEvidence[] = [];
  const classType = terrain?.classType;
  const nameType = NAME_TYPES.find(([pattern]) => pattern.test(name))?.[1];
  let type: TextureType = 'special';
  let confidence = 0;

  if (classType && CLASS_TYPES[classType]) {
    type = CLASS_TYPES[classType];
    confidence += 0.4;
    evidence.push({ source: 'ini', note: `Class = Type ${classType}` });
  } else if (classType) {
    confidence += 0.15;
    evidence.push({ source: 'ini', note: l10n.t('Class = Type {0}, which names no ground', classType) });
  }
  if (nameType) {
    const refines =
      !classType ||
      !CLASS_TYPES[classType] ||
      (type === 'dirt' && ['path', 'mud', 'sand', 'ash', 'forestFloor', 'farmland', 'paved'].includes(nameType)) ||
      (type === 'grass' && ['meadow', 'forestFloor', 'farmland'].includes(nameType)) ||
      (type === 'rock' && ['mud', 'ice'].includes(nameType)) ||
      (type === 'snow' && nameType === 'ice');

    if (refines && nameType !== type) {
      type = nameType;
      evidence.push({ source: 'name', note: l10n.t('named as {0}', nameType) });
    }
    confidence += nameType === type ? 0.1 : 0;
  }

  const biomeSum = Object.fromEntries(CATALOGUE_BIOMES.map((biome) => [biome, 0])) as Record<CatalogueBiome, number>;
  const regions = terrain?.regions.filter((region) => REGION_BIOMES[region]) ?? [];

  if (regions.length) {
    regions.forEach((region) => addVotes(biomeSum, REGION_BIOMES[region], 0.6 / regions.length));
    evidence.push({ source: 'ini', note: l10n.t('regions {0}', regions.join(', ')) });
  }
  if (colour) {
    const tone = describeColour(colour);

    addVotes(biomeSum, getColourBiomes(colour), 0.5);
    confidence += 0.15;
    evidence.push({ source: 'colour', note: l10n.t('average rgb({0}), hue {1}°, light {2}', colour.join(', '), Math.round(tone.hue), tone.lightness.toFixed(2)) });
  }

  const situations = new Set<TextureSituation>();
  let slope = TYPE_SLOPES[type] ?? [0, 0.98];
  let weight = 0.2;

  if (usage && usage.maps > 0) {
    const best = Math.max(...usage.frequency, 1e-9);
    const strength = Math.min(1, usage.maps / 3);
    const ranked = CATALOGUE_BIOMES.map((biome, at) => [biome, usage.frequency[at]] as const)
      .filter(([, value]) => value > 0)
      .sort((a, b) => b[1] - a[1]);

    addVotes(biomeSum, Object.fromEntries(CATALOGUE_BIOMES.map((biome, at) => [biome, usage.frequency[at] / best])), 1.5 * strength);
    confidence += usage.maps >= 3 ? 0.35 : 0.2;
    weight = Math.max(...usage.frequency) * 100;
    slope = getSlopeRange(usage.slope);
    slope = type === 'cliff' ? [Math.max(SLOPE_BINS[1], slope[0]), 3] : slope;
    evidence.push({
      source: 'retail',
      note: l10n.t('on {0}, most in {1}', formatCount(usage.maps, l10n.t('map'), l10n.t('maps')), ranked
        .slice(0, 2)
        .map(([biome]) => biome)
        .join(' and ')),
    });
    if (usage.wet >= 0.5 && !['cliff', 'snow', 'paved', 'special'].includes(type)) {
      type = usage.ford >= usage.wet / 2 ? 'ford' : 'riverbed';
      evidence.push({ source: 'retail', note: l10n.t('{0}% of its cells under water', Math.round(usage.wet * 100)) });
    } else if (usage.underTree >= 0.45 && (type === 'grass' || type === 'dirt')) {
      type = 'forestFloor';
      evidence.push({ source: 'retail', note: l10n.t('{0}% of its cells under trees', Math.round(usage.underTree * 100)) });
    } else if (type === 'dirt' && usage.slope[2] + usage.slope[3] >= 0.6) {
      type = 'rock';
      evidence.push({ source: 'retail', note: l10n.t('{0}% of its cells steep', Math.round((usage.slope[2] + usage.slope[3]) * 100)) });
    }
    if (usage.shore >= 0.25 || usage.wet >= 0.2) {
      situations.add('nearWater');
    }
    if (usage.wet >= 0.3) {
      situations.add('underWater');
    }
    if (usage.underTree >= 0.25) {
      situations.add('underForest');
    }
    if (usage.base >= 0.25) {
      situations.add('atBase');
    }
    if (usage.high >= 0.3) {
      situations.add('highGround');
    }
  }
  if (type === 'path' || type === 'paved') {
    situations.add('onPath');
  }
  if (type === 'riverbed' || type === 'ford') {
    situations.add('underWater');
  }
  if (type === 'sand' || type === 'mud') {
    situations.add('nearWater');
  }
  if (type === 'forestFloor') {
    situations.add('underForest');
  }

  const biomes = normaliseBiomes(biomeSum);
  const rounded = Number(Math.min(1, confidence).toFixed(2));

  return {
    kind: 'texture',
    name,
    type,
    family: getTextureFamily(name),
    biomes,
    climate: getClimateHint(biomes),
    situations: [...situations],
    slope,
    weight: Number(weight.toFixed(3)),
    colour: colour && [colour[0], colour[1], colour[2]],
    ...(tones ? { tones } : {}),
    confidence: rounded,
    isUsable: rounded >= USABLE_CONFIDENCE && type !== 'special',
    evidence,
  };
};
