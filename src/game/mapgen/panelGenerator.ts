import { checkMapSize } from '../../formats/map/mapBuilder';
import type { GeneratorPreview, GeneratorRules, MapGeneratorBackend, PreviewPlan } from './generatorBackend';
import type { SymmetryMode } from './generatorSettings';
import { buildGeneratedMap } from './world/buildGeneratedMap';
import { BIOME_CHOICES, BIOME_CHOICE_IDS, MAX_BIOMES, getBiomeTimeOfDay, getBiomeWeather } from './biomeChoices';
import { resolveBiomeMix } from './biomes/biomeMix';
import { findBiomeProfile } from './biomes/biomeProfiles';
import { HEIGHT_STEP } from './terrain/shapedTerrain';
import { listGroundSetTypes, resolveGroundSets } from './world/groundSets';
import type { ResolvedObjectSets } from './world/objectSets';
import { writeSprayIni } from './world/sprayIni';
import { PREVIEW_ROLES, selectObjectSets } from './world/previewWorld';
import { FIELD_TEXTURES } from './world/sceneKits';
import { planGroundTypes } from './world/planGroundTypes';
import { populateWorld, type GeneratedWorld } from './world/populateWorld';
import { formatGeneratorReport } from './generatorReport';
import { REGION_ROLES, RIM_STYLES, type ArchetypeId } from './archetypes/archetypeTypes';
import { ARCHETYPES, ARCHETYPE_IDS, getArchetype } from './archetypes/listArchetypes';
import { generateTerrain, type GeneratedTerrain, type TerrainOptions } from './terrain/generateTerrain';
import { DEFAULT_GENERATION_SETTINGS, readGenerationSettings, resolveSettings, type GenerationSettings, type OptionChoice, type ResolvedSettings } from './generationSettings';
import { planMap, type MapPlan } from './plan/planMap';
import { getEdgeKey } from './plan/planRegions';
import { getStageSeed } from './plan/stageSeeds';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import { encodeLayoutSketch, listSketchBiomes, listSketchStarts, type LayoutSketch } from './sketch/layoutSketch';
import { getSketchSize, rasterizeSketch } from './sketch/sketchRaster';
import { readLayoutSketch } from './sketch/sketchTrace';

export interface PanelSettings extends Omit<GenerationSettings, 'archetype' | 'symmetry'> {
  archetype: ArchetypeId | 'random';
  symmetry: OptionChoice<SymmetryMode>;
  biomes: string[];
  weather: number;
  sketch?: LayoutSketch;
}

export const DEFAULT_PANEL_SETTINGS: PanelSettings = {
  ...DEFAULT_GENERATION_SETTINGS,
  archetype: 'random',
  symmetry: { mode: 'auto' },
  biomes: ['temperate'],
  weather: 0,
};

const SYMMETRIES: readonly SymmetryMode[] = ['none', 'rotational', 'mirror'];

const readPanelSketch = (value: unknown): LayoutSketch | undefined => {
  const sketch = readLayoutSketch(value, (id) => BIOME_CHOICE_IDS.includes(id));

  return sketch?.shapes.length ? sketch : undefined;
};

export const readPanelSettings = (value: unknown): PanelSettings | { refusal: string } => {
  const given = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof PanelSettings, unknown>>;
  const read = readGenerationSettings({ ...given, symmetry: undefined });
  const refusal = checkMapSize(Number(given.width ?? read.width), Number(given.height ?? read.height), Number(given.border ?? read.border)).refusal;

  if (refusal) {
    return { refusal };
  }
  const symmetry = given.symmetry as { mode?: unknown; value?: unknown } | undefined;
  const biomes = (Array.isArray(given.biomes) ? given.biomes : []).filter((id): id is string => typeof id === 'string' && BIOME_CHOICE_IDS.includes(id));
  const kept = Array.isArray(given.biomes) ? [...new Set(biomes)].slice(0, MAX_BIOMES) : DEFAULT_PANEL_SETTINGS.biomes;

  const sketch = readPanelSketch(given.sketch);

  return {
    ...read,
    ...(sketch ? { sketch: encodeLayoutSketch(sketch), players: listSketchStarts(sketch).length || read.players } : {}),
    archetype: given.archetype === 'random' ? 'random' : read.archetype,
    symmetry:
      symmetry?.mode === 'random'
        ? { mode: 'random' }
        : symmetry?.mode === 'set' && SYMMETRIES.includes(symmetry.value as SymmetryMode)
          ? { mode: 'set', value: symmetry.value as SymmetryMode }
          : { mode: 'auto' },
    biomes: kept,
    weather: given.weather === 0 || given.weather === 1 ? given.weather : getBiomeWeather(kept),
  };
};

export const pickArchetype = (settings: Pick<PanelSettings, 'archetype' | 'players' | 'seed'>): ArchetypeId => {
  if (settings.archetype !== 'random') {
    return settings.archetype;
  }
  const fitting = ARCHETYPES.filter(({ players: [low, high] }) => settings.players >= low && settings.players <= high);
  const choices = fitting.length ? fitting : ARCHETYPES;

  return choices[getStageSeed(settings.seed, 'options') % choices.length].id;
};

export const resolvePanelSettings = (settings: PanelSettings): ResolvedSettings => {
  const archetype = pickArchetype(settings);
  const drawn = readPanelSketch(settings.sketch);
  const size = getSketchSize(settings.width - 2 * settings.border, settings.height - 2 * settings.border);
  const sketch = drawn && rasterizeSketch(drawn, size.columns, size.rows);
  const isStepped = !!drawn?.shapes.some((shape) => (shape.kind === 'area' && (shape.area === 'high' || shape.area === 'low')) || (shape.kind === 'line' && shape.line === 'cliff'));
  const options = isStepped && (settings.options.layers?.mode ?? 'auto') === 'auto' ? { ...settings.options, layers: { mode: 'set' as const, value: Math.max(2, getArchetype(archetype).layers.defaultCount) } } : settings.options;
  const { layouts } = getArchetype(archetype);
  const symmetry =
    settings.symmetry.mode === 'set'
      ? settings.symmetry.value
      : settings.symmetry.mode === 'random'
        ? SYMMETRIES[1 + (getStageSeed(settings.seed, 'layout') % 2)]
        :
          'none';

  const resolved = resolveSettings({
    ...settings,
    options,
    archetype,
    moisture: findBiomeProfile(resolvePanelBiomes(settings)[0])?.climate.moisture,
    layout: settings.layout && (settings.layout === 'free' || layouts.includes(settings.layout)) ? settings.layout : undefined,
    symmetry: settings.players && !sketch?.starts.length ? symmetry : 'none',
  });

  if (!sketch) {
    return resolved;
  }
  const isLeft = (choice: { mode: string } | undefined) => (choice?.mode ?? 'auto') === 'auto';

  return {
    ...resolved,
    sketch,
    river: isLeft(options.river) ? 'none' : resolved.river,
    lake: !isLeft(options.lake) && resolved.lake,
    sea: isLeft(options.sea) ? 'narrow' : resolved.sea,
    ...(isLeft(options.coast) ? { coast: 'beaches', seaDrop: resolved.layerStep } : {}),
  };
};

export const resolvePanelBiomes = (settings: Pick<PanelSettings, 'archetype' | 'players' | 'seed' | 'biomes' | 'sketch'>): string[] => {
  const mix = resolveBiomeMix(settings.biomes, getArchetype(pickArchetype(settings)).biomes, settings.seed);
  const sketch = readPanelSketch(settings.sketch);
  const painted = sketch ? listSketchBiomes(sketch).filter((id) => !mix.includes(id)) : [];

  return [...mix, ...painted];
};

export const generatePanelTerrain = (settings: PanelSettings, rules: GeneratorRules, options: TerrainOptions = {}): GeneratedTerrain => {
  const terrain = generateTerrain(resolvePanelSettings(settings), rules, options);
  const biomes = resolvePanelBiomes(settings);
  const sketch = readPanelSketch(settings.sketch);

  terrain.shaped.settings = {
    ...terrain.shaped.settings,
    biomes,
    chosenBiomes: [...settings.biomes, ...(sketch ? listSketchBiomes(sketch) : [])],
    weather: settings.biomes.length ? settings.weather : getBiomeWeather(biomes),
    timeOfDay: getBiomeTimeOfDay(biomes),
  };
  return terrain;
};

export const toPreviewPlan = (plan: MapPlan): PreviewPlan => {
  const { grid, graph, roles, layers, rims } = plan;
  const { width, height } = grid;
  const rimAt = new Uint8Array(width * height);

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const at = row * width + column;
      const region = graph.labels[at];
      const neighbours = [column + 1 < width ? graph.labels[at + 1] : region, row + 1 < height ? graph.labels[at + width] : region];
      const rim = neighbours.map((other) => (other !== region ? rims.byEdge.get(getEdgeKey(region, other)) : undefined)).find(Boolean);

      rimAt[at] = rim ? RIM_STYLES.indexOf(rim.style) + 1 : 0;
    }
  }
  return {
    labels: Uint16Array.from(graph.labels),
    roles: Uint8Array.from(roles.roles, (role) => REGION_ROLES.indexOf(role)),
    roleNames: REGION_ROLES,
    owners: Int8Array.from(roles.owners),
    layers: Uint8Array.from(layers.layers),
    layerCount: layers.heights.length,
    rims: rimAt,
    rimNames: RIM_STYLES,
    routes: plan.routes.routes.map((route) => route.regions.map((region) => [...graph.regions[region].centre] as [number, number])),
    ramps: plan.routes.ramps.map((ramp) => {
      const [dx, dy] = ramp.direction;
      const half = ramp.length / 2;
      const side = ramp.width / 2;
      const corner = (along: number, across: number): [number, number] => [ramp.centre[0] + dx * along - dy * across, ramp.centre[1] + dy * along + dx * across];

      return [corner(-half, -side), corner(half, -side), corner(half, side), corner(-half, side)];
    }),
  };
};

export const formatPanelReport = (settings: PanelSettings, terrain: GeneratedTerrain, world?: GeneratedWorld): string => {
  const resolved = terrain.plan.settings;
  const options = [
    `${resolved.archetype.label}${settings.archetype === 'random' ? l10n.t(' (random)') : ''}`,
    l10n.t('seed {0}', settings.seed),
    terrain.plan.sketch?.starts.length ? (terrain.plan.anchors.imageKind === 'none' ? 'none' : l10n.t('sketch {0}', terrain.plan.sketch.symmetry)) : `${resolved.symmetry === 'rotational' ? 'rotate' : resolved.symmetry}`,
    l10n.t('{0} {1} apart', formatCount(resolved.layers, l10n.t('layer'), l10n.t('layers')), resolved.layerStep),
    `${formatCount(resolved.entrances, l10n.t('entrance'), l10n.t('entrances'))}`,
    l10n.t('{0} chokes', resolved.chokes),
    l10n.t('{0} rims', resolved.rims),
    l10n.t('{0} mountains', resolved.mountains),
    l10n.t('{0} per arm ({1})', formatCount(resolved.crossings, l10n.t('crossing'), l10n.t('crossings')), resolved.crossingKind),
    resolved.trails ? l10n.t('trails') : l10n.t('no trails'),
    settings.biomes.length
      ? terrain.shaped.settings.biomes.map((id) => findBiomeProfile(id)?.label ?? id).join(', ')
      : l10n.t('{0} (auto)', terrain.shaped.settings.biomes.map((id) => findBiomeProfile(id)?.label ?? id).join(', ')),
  ];
  const measured = formatGeneratorReport(
    { terrain: { ...terrain.shaped, settings: { ...terrain.shaped.settings, seed: settings.seed } }, validation: terrain.validation, retries: terrain.candidate },
    world,
  ).replace(/^seed \d+ · /, '');
  const room = terrain.farmRoom.capacity.length ? l10n.t('farm room {0}', terrain.farmRoom.capacity.map((count, at) => `P${at + 1} ${count}`).join(', ')) : '';
  const failures = terrain.plan.roles.failures;

  const notes = terrain.plan.sketch?.notes ?? [];

  return [options.join(' · '), measured, room, failures.length ? l10n.t('plan: {0}', failures.join('; ')) : '', notes.length ? l10n.t('sketch: {0}', notes.join('; ')) : '']
    .filter(Boolean)
    .join('\n');
};

const isValid = (terrain: GeneratedTerrain) => !terrain.validation.failures.length && !terrain.plan.roles.failures.length;

export const PANEL_GENERATOR: MapGeneratorBackend<PanelSettings, ResolvedObjectSets> = {
  id: 'regions',
  label: l10n.t('Map generator'),
  defaults: DEFAULT_PANEL_SETTINGS,
  biomes: BIOME_CHOICES,
  readSettings: readPanelSettings,
  listTerrainTypes: (settings, catalogue) => [...new Set([...resolveGroundSets(resolvePanelBiomes(settings), undefined, catalogue).flatMap(listGroundSetTypes), ...FIELD_TEXTURES])],
  preview: ({ id, settings, rules, world: objects, catalogue }): GeneratorPreview => {
    const now = () => (typeof performance === 'undefined' ? Date.now() : performance.now());
    const started = now();
    const terrain = generatePanelTerrain(settings, rules, { erode: false });
    const { shaped, farmRoom } = terrain;
    const { biomes } = shaped.settings;
    const world = objects && populateWorld(shaped, planGroundTypes(shaped, resolveGroundSets(biomes, undefined, catalogue)), selectObjectSets(objects.objects, biomes), objects.budget);
    const laid = world?.objects ?? [];
    const spots = farmRoom.spots;

    return {
      id,
      width: settings.width,
      height: settings.height,
      border: settings.border,
      samples: terrain.samples,
      heightStep: HEIGHT_STEP,
      planes: terrain.planes,
      water: shaped.water.standing.map((body) => body.points),
      starts: shaped.graph.anchors.starts,
      farms: terrain.plan.farms.map((farm) => ({ centre: farm.centre, radius: farm.radius })),
      zoneRadius: shaped.graph.zoneRadius,
      paths: [],
      rivers: shaped.water.ribbons.flatMap(({ lines }) => lines.slice(1).map(({ a, b }, at): [number, number][] => [lines[at].a, a, b, lines[at].b])),
      objects: {
        xs: Float32Array.from(laid, (object) => object.x),
        ys: Float32Array.from(laid, (object) => object.y),
        roles: Uint8Array.from(laid, (object) => PREVIEW_ROLES.indexOf(object.role)),
      },
      roleNames: PREVIEW_ROLES,
      farmSpots: {
        xs: Float32Array.from(spots, (spot) => spot.point[0]),
        ys: Float32Array.from(spots, (spot) => spot.point[1]),
        owners: Int8Array.from(spots, (spot) => spot.owner),
      },
      farmCounts: [...farmRoom.capacity],
      plan: toPreviewPlan(terrain.plan),
      seed: settings.seed,
      report: formatPanelReport(settings, terrain, world),
      isValid: isValid(terrain),
      time: now() - started,
    };
  },
  previewPlan: ({ id, settings, rules }) => {
    const plan = planMap(resolvePanelSettings(settings), { castleRadius: rules.castleRadius, farmRadius: rules.farmRadius });

    return { id, width: settings.width, height: settings.height, border: settings.border, starts: settings.players ? plan.anchors.starts : [], plan: toPreviewPlan(plan) };
  },
  build: (settings, context) => {
    const terrain = generatePanelTerrain(settings, context.rules);
    const built = buildGeneratedMap(terrain.shaped, {
      mapName: context.mapName,
      classWidths: context.classWidths,
      hasType: (name) => context.hasType(name),
      factions: context.factions,
      factionSides: context.factionSides,
      world: { objects: selectObjectSets(context.objects, terrain.shaped.settings.biomes), budget: context.budget },
      catalogue: context.catalogue,
    });

    const spray = built.world?.spray ?? [];

    return { bytes: built.bytes, map: built.map, report: formatPanelReport(settings, terrain, built.world), ...(spray.length && { mapIni: writeSprayIni(spray) }) };
  },
};

export const ARCHETYPE_CARDS: readonly { id: ArchetypeId | 'random'; label: string; summary: string; players: [number, number] }[] = [
  ...ARCHETYPE_IDS.map((id) => {
    const { label, summary, players } = getArchetype(id);

    return { id, label, summary, players };
  }),
  { id: 'random', label: l10n.t('Random'), summary: l10n.t('A map type fitting the player count, drawn from the seed'), players: [0, 8] },
];
