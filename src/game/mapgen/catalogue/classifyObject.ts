import type { DrawBufferKind } from '../../../formats/map/mapCheck';
import {
  CATALOGUE_BIOMES,
  GENERATED_OBJECT_TYPES,
  USABLE_CONFIDENCE,
  getClimateHint,
  type CatalogueBiome,
  type CatalogueEvidence,
  type ClusterHint,
  type ObjectEntry,
  type ObjectSituation,
  type ObjectType,
} from './catalogueModel';
import type { TemplateFacts } from './readTemplateFacts';
import type { TemplateUsage } from './surveyCatalogueUsage';
import { formatCount } from '../../../core/messages';
import { l10n } from '../../../core/l10n';

export interface ObjectFacts {
  name: string;
  template?: TemplateFacts;
  usage?: TemplateUsage;
}

const NAME_BIOMES: readonly [RegExp, Partial<Record<CatalogueBiome, number>>][] = [
  [/snow|frozen|ice/i, { snow: 1, alpine: 0.9 }],
  [/mordor|morgul|ash|burnt|charred|lava/i, { wasteland: 1 }],
  [/mirkwood|oldforest|fangorn|lothlorien|lorien|mallorn|ettenmoors/i, { woodland: 1, temperate: 0.4 }],
  [/desert|harad|rhun|dry|cactus|acacia|palm/i, { dry: 1 }],
  [/dead|bones?|skull|skeleton/i, { wasteland: 0.8, dry: 0.7 }],
  [/gladden|reed|cattail|lily/i, { temperate: 1, woodland: 0.8, dry: 0.5 }],
];

const getTreeSubtype = (name: string): string =>
  /dead|fall|stump|log|burnt|trunk|snag/i.test(name) ? 'dead' : /evergreen|pine|spruce|fir\b|conifer|cedar|larch/i.test(name) ? 'conifer' : 'broadleaf';

const getRockSubtype = (name: string): string => (/pebble|small|tiny|gravel/i.test(name) ? 'small' : /large|big|huge|clump|outcrop|monolith/i.test(name) ? 'large' : 'medium');

const TYPE_SITUATIONS: Partial<Record<ObjectType, ObjectSituation[]>> = {
  tree: ['forest', 'forestEdge'],
  shrub: ['forestEdge', 'openField'],
  grass: ['openField', 'forestEdge'],
  reed: ['waterEdge'],
  rock: ['openField', 'cliffFoot'],
  boulder: ['openField', 'cliffFoot'],
  cliffRock: ['cliffFoot'],
  ruin: ['openField', 'nearPath'],
  prop: ['nearPath', 'base'],
  waterLife: ['inWater'],
  critter: ['openField', 'forestEdge'],
  lair: ['openField'],
  capture: ['openField'],
  flag: ['openField'],
  sound: ['openField'],
};

const TYPE_CLUSTERS: Partial<Record<ObjectType, ClusterHint>> = {
  tree: { group: [3, 20], spacing: 40 },
  shrub: { group: [2, 8], spacing: 25 },
  grass: { group: [3, 12], spacing: 15 },
  reed: { group: [3, 10], spacing: 15 },
  rock: { group: [1, 4], spacing: 40 },
  boulder: { group: [1, 3], spacing: 60 },
  cliffRock: { group: [2, 6], spacing: 30 },
  ruin: { group: [1, 3], spacing: 60 },
  prop: { group: [1, 4], spacing: 30 },
  waterLife: { group: [1, 4], spacing: 60 },
  critter: { group: [1, 3], spacing: 120 },
};

interface TypeReading {
  type: ObjectType;
  subtype?: string;
  confidence: number;
  note: string;
}

const readType = (name: string, facts: TemplateFacts): TypeReading | undefined => {
  const kinds = new Set(facts.kindOf);
  const draws = facts.draws.map((draw) => draw.toLowerCase());
  const behaviors = facts.behaviors.map((behavior) => behavior.toLowerCase());
  const sorting = facts.editorSorting ?? '';
  const side = (facts.side ?? '').toLowerCase();
  const isNeutral = !side || /^(neutral|civilian|creep|creeps)$/.test(side);

  const isSilentDraw = draws.every((draw) => draw === 'w3ddefaultdraw');

  if (kinds.has('AMBIENTSOUND') || sorting === 'AUDIO' || (facts.soundAmbient && isSilentDraw)) {
    return { type: 'sound', confidence: 0.5, note: sorting === 'AUDIO' ? 'EditorSorting = AUDIO' : l10n.t('SoundAmbient = {0}, drawing nothing', facts.soundAmbient ?? 'none') };
  }
  if (kinds.has('CAPTUREFLAG')) {
    return { type: 'flag', confidence: 0.55, note: 'KindOf CAPTUREFLAG' };
  }
  if (kinds.has('BRIDGE') || kinds.has('BRIDGE_TOWER') || sorting === 'BRIDGE') {
    return { type: 'bridge', confidence: 0.55, note: 'KindOf BRIDGE' };
  }
  if (kinds.has('TACTICAL_MARKER') || /waypoint/i.test(name)) {
    return { type: 'marker', confidence: 0.5, note: kinds.has('TACTICAL_MARKER') ? 'KindOf TACTICAL_MARKER' : l10n.t('a waypoint') };
  }
  if (behaviors.includes('animalaiupdate')) {
    return /fish|duck|swan|frog|heron|crane|gull/i.test(name)
      ? { type: 'waterLife', subtype: /fish/i.test(name) ? 'fish' : 'bird', confidence: 0.5, note: l10n.t('Behavior AnimalAIUpdate, a water animal by name') }
      : { type: 'critter', confidence: 0.5, note: 'Behavior AnimalAIUpdate' };
  }
  if (kinds.has('STRUCTURE')) {
    if (isNeutral && behaviors.includes('spawnbehavior') && /lair|camp|nest|den|cave|hole|tomb|barrow/i.test(name)) {
      return { type: 'lair', confidence: 0.55, note: `STRUCTURE with SpawnBehavior, Side = ${facts.side ?? 'none'}` };
    }
    if (isNeutral && (kinds.has('LINKED_TO_FLAG') || kinds.has('CAPTURABLE') || kinds.has('ECONOMY_STRUCTURE'))) {
      return { type: 'capture', confidence: 0.55, note: `STRUCTURE ${kinds.has('LINKED_TO_FLAG') ? 'LINKED_TO_FLAG' : 'CAPTURABLE'}, Side = ${facts.side ?? 'none'}` };
    }
    return { type: 'structure', confidence: 0.5, note: `KindOf STRUCTURE${side ? `, Side = ${facts.side}` : ''}` };
  }
  if (draws.includes('w3dtreedraw')) {
    if (kinds.has('SHRUB') && !kinds.has('TREE')) {
      const isGrass = /grass|fern|weed|flower|tuft/i.test(name);

      return { type: isGrass ? 'grass' : 'shrub', confidence: 0.45, note: 'Draw = W3DTreeDraw, KindOf SHRUB' };
    }
    return { type: 'tree', subtype: getTreeSubtype(name), confidence: 0.5, note: `Draw = W3DTreeDraw${kinds.has('TREE') ? ', KindOf TREE' : ''}` };
  }
  if (kinds.has('TREE') || (sorting === 'SHRUBBERY' && /tree/i.test(name))) {
    return { type: 'tree', subtype: getTreeSubtype(name), confidence: 0.4, note: kinds.has('TREE') ? 'KindOf TREE' : 'EditorSorting = SHRUBBERY' };
  }
  if (sorting === 'SHRUBBERY') {
    return { type: /grass|fern|weed|flower/i.test(name) ? 'grass' : 'shrub', confidence: 0.35, note: 'EditorSorting = SHRUBBERY' };
  }
  if (/waterfall|haze|mist|fog|smoke|steam|fx_|emitter/i.test(name)) {
    return { type: 'effect', subtype: /waterfall/i.test(name) ? 'waterfall' : /haze|mist|fog/i.test(name) ? 'haze' : undefined, confidence: 0.3, note: l10n.t('an effect by name') };
  }
  if (sorting === 'MISC_NATURAL') {
    if (/rock|stone|boulder|pebble|crag|clump|scree|outcrop/i.test(name) || kinds.has('ROCK_VENDOR')) {
      const subtype = getRockSubtype(name);

      return /boulder/i.test(name)
        ? { type: 'boulder', confidence: 0.4, note: l10n.t('EditorSorting = MISC_NATURAL, a boulder by name') }
        : { type: 'rock', subtype, confidence: 0.4, note: `EditorSorting = MISC_NATURAL${kinds.has('ROCK_VENDOR') ? ', KindOf ROCK_VENDOR' : ''}` };
    }
    if (/crow|dove|egret|heron|gull|eagle|hawk|raven|butterfl|\bbats?\b|bird/i.test(name)) {
      return { type: 'critter', subtype: 'bird', confidence: 0.35, note: l10n.t('EditorSorting = MISC_NATURAL, a bird by name') };
    }
    if (/lily|ripple/i.test(name)) {
      return { type: 'waterLife', subtype: /ripple/i.test(name) ? 'ripple' : 'plant', confidence: 0.35, note: l10n.t('EditorSorting = MISC_NATURAL, water life by name') };
    }
    return { type: 'prop', subtype: 'nature', confidence: 0.25, note: 'EditorSorting = MISC_NATURAL' };
  }
  if (sorting === 'MISC_MAN_MADE' || sorting === 'DEBRIS') {
    const isRuin = sorting === 'DEBRIS' || /ruin|rubble|statue|pillar|column|broken|skeleton|bone|skull|wreck|grave|tomb|debris/i.test(name);

    return isRuin
      ? { type: 'ruin', confidence: 0.4, note: `EditorSorting = ${sorting}${sorting === 'DEBRIS' ? '' : l10n.t(', a ruin by name')}` }
      : { type: 'prop', subtype: /fence|wall|gate/i.test(name) ? 'fence' : undefined, confidence: 0.35, note: `EditorSorting = ${sorting}` };
  }
  if (sorting === 'SYSTEM') {
    if (/ripple/i.test(name)) {
      return { type: 'waterLife', subtype: 'ripple', confidence: 0.4, note: l10n.t('EditorSorting = SYSTEM, ripples by name') };
    }
    return { type: 'marker', confidence: 0.35, note: 'EditorSorting = SYSTEM' };
  }
  if (sorting) {
    return { type: 'structure', confidence: 0.3, note: l10n.t('EditorSorting = {0}, not decoration', sorting) };
  }
  return undefined;
};

const getBuffer = (facts: TemplateFacts | undefined): DrawBufferKind | undefined => {
  const draws = facts?.draws.map((draw) => draw.toLowerCase()) ?? [];

  if (draws.includes('w3dtreedraw')) {
    return facts!.kindOf.includes('SHRUB') ? 'shrub' : 'tree';
  }
  return draws.includes('w3dpropdraw') ? 'prop' : undefined;
};

export const classifyObject = ({ name, template, usage }: ObjectFacts): ObjectEntry => {
  const evidence: CatalogueEvidence[] = [];
  const reading = template && readType(name, template);
  let type: ObjectType = reading?.type ?? 'structure';
  let subtype = reading?.subtype;
  let confidence = reading?.confidence ?? 0;

  if (reading) {
    evidence.push({ source: 'ini', note: reading.note });
  } else if (!template) {
    evidence.push({ source: 'ini', note: l10n.t('not declared in the load order') });
  }

  const biomeSum = Object.fromEntries(CATALOGUE_BIOMES.map((biome) => [biome, 0])) as Record<CatalogueBiome, number>;
  const nameBiomes = NAME_BIOMES.find(([pattern]) => pattern.test(name))?.[1];
  const situations = new Set<ObjectSituation>();
  let cluster = TYPE_CLUSTERS[type];
  let slope: [number, number] = type === 'cliffRock' ? [0, 0.98] : [0, 0.6];
  let weight = 0.2;

  if (nameBiomes) {
    for (const biome of CATALOGUE_BIOMES) {
      biomeSum[biome] += (nameBiomes[biome] ?? 0) * 0.3;
    }
    evidence.push({ source: 'name', note: l10n.t('named for {0}', Object.keys(nameBiomes).join(', ')) });
  }
  if (usage && usage.maps > 0) {
    const best = Math.max(...usage.frequency, 1e-9);
    const strength = Math.min(1, usage.maps / 3);

    CATALOGUE_BIOMES.forEach((biome, at) => (biomeSum[biome] += (usage.frequency[at] / best) * 1.5 * strength));
    confidence += usage.maps >= 3 ? 0.35 : 0.2;
    weight = best;
    evidence.push({
      source: 'retail',
      note: l10n.t('{0} on {1}, most in {2}', usage.count, formatCount(usage.maps, l10n.t('map'), l10n.t('maps')), CATALOGUE_BIOMES.map((biome, at) => [biome, usage.frequency[at]] as const)
        .filter(([, value]) => value > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([biome]) => biome)
        .join(' and ')),
    });
    if ((type === 'shrub' || type === 'grass') && usage.inWater + usage.waterEdge >= 0.5) {
      type = 'reed';
      evidence.push({ source: 'retail', note: l10n.t('{0}% in or beside water', Math.round((usage.inWater + usage.waterEdge) * 100)) });
    } else if ((type === 'rock' || type === 'boulder') && usage.cliffFoot >= 0.5 && usage.inWater < 0.3) {
      type = 'cliffRock';
      evidence.push({ source: 'retail', note: l10n.t('{0}% at a cliff\'s foot', Math.round(usage.cliffFoot * 100)) });
    } else if (type === 'prop' && usage.inWater >= 0.6) {
      type = 'waterLife';
      subtype ??= 'plant';
      evidence.push({ source: 'retail', note: l10n.t('{0}% in water', Math.round(usage.inWater * 100)) });
    }
    const shares: [ObjectSituation, number][] = [
      ['inWater', usage.inWater],
      ['waterEdge', usage.waterEdge],
      ['ford', usage.ford],
      ['forest', usage.forest],
      ['forestEdge', usage.forestEdge],
      ['cliffFoot', usage.cliffFoot],
      ['base', usage.base],
      ['openField', usage.open],
    ];

    for (const [situation, share] of shares) {
      if (share >= 0.25) {
        situations.add(situation);
      }
    }
    if (usage.spacing !== undefined) {
      cluster = { group: [Math.max(1, usage.group[0]), Math.max(1, usage.group[1])], spacing: usage.spacing };
    }
    slope = [0, Math.max(0.2, Math.min(3, Number((usage.slope * 2.5).toFixed(2))))];
  }
  if (!situations.size) {
    TYPE_SITUATIONS[type]?.forEach((situation) => situations.add(situation));
  }
  if (type === 'tree' && subtype === undefined) {
    subtype = getTreeSubtype(name);
  }
  if ((type === 'rock' || type === 'cliffRock') && subtype === undefined) {
    subtype = getRockSubtype(name);
  }

  if (!usage?.maps && !nameBiomes && GENERATED_OBJECT_TYPES.has(type)) {
    for (const biome of CATALOGUE_BIOMES) {
      biomeSum[biome] += biome === 'snow' ? 0.1 : 0.5;
    }
  }
  const best = Math.max(...Object.values(biomeSum));
  const biomes: Partial<Record<CatalogueBiome, number>> = {};

  for (const biome of CATALOGUE_BIOMES) {
    const value = best > 0 ? biomeSum[biome] / best : 0;

    if (value >= 0.25) {
      biomes[biome] = Number(value.toFixed(2));
    }
  }
  confidence += nameBiomes ? 0.1 : 0;

  const rounded = Number(Math.min(1, confidence).toFixed(2));

  return {
    kind: 'object',
    name,
    type,
    subtype,
    biomes,
    climate: getClimateHint(biomes),
    situations: [...situations],
    slope,
    cluster,
    buffer: getBuffer(template),
    model: template?.model?.toLowerCase(),
    isHarvestable: template?.isHarvestable ?? false,
    weight: Number(weight.toFixed(3)),
    confidence: rounded,
    isUsable: rounded >= USABLE_CONFIDENCE && GENERATED_OBJECT_TYPES.has(type),
    evidence,
  };
};
