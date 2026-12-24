import type { CancellationToken, Uri } from 'vscode';
import { describeError } from '../../core/errors';
import { l10n } from '../../core/l10n';
import { formatCount } from '../../core/messages';
import { checkMapName } from '../../formats/map/mapBuilder';
import { MAX_MAP_CELLS, createMapChecker, type MapCheckFacts, type MapCheckInput, type MapCheckReport, type ObjectLimits } from '../../formats/map/mapCheck';
import { parseMap, type MapFile, type MapScriptNode } from '../../formats/map/mapFile';
import { countMapPositions } from '../../formats/map/mapPositions';
import { countRoads } from '../../formats/map/mapRoads';
import { getGameFiles } from '../../game/install/gameView';
import { DEBUG_CHECKS, createDebugChecker } from '../../game/mapdebug/createDebugChecker';
import type { DebugCheckId } from '../../game/mapdebug/debugFinding';
import { readDebugMapInput } from '../../game/mapdebug/readDebugMapInput';
import { ARCHETYPES, ARCHETYPE_IDS } from '../../game/mapgen/archetypes/listArchetypes';
import { BIOME_CHOICES, BIOME_CHOICE_IDS, MAX_BIOMES } from '../../game/mapgen/biomeChoices';
import { findBiomeProfile } from '../../game/mapgen/biomes/biomeProfiles';
import { CATALOGUE_BIOMES, OBJECT_TYPES, TEXTURE_TYPES, USABLE_CONFIDENCE, type CatalogueEntry } from '../../game/mapgen/catalogue/catalogueModel';
import type { MergedCatalogue } from '../../game/mapgen/catalogue/userCatalogue';
import type { GeneratedMap } from '../../game/mapgen/generatorBackend';
import { BUILT_IN_PRESETS, applyPreset, type GeneratorPreset } from '../../game/mapgen/generatorPresets';
import { OPTION_FIELDS, type OptionKey } from '../../game/mapgen/optionFields';
import { DEFAULT_PANEL_SETTINGS, readPanelSettings, type PanelSettings } from '../../game/mapgen/panelGenerator';
import { getVerticalScale } from '../../game/terrain/verticalScale';
import { AgentToolError, defineAgentTool } from './agentTool';
import type { AgentToolContext, AgentWriteTarget, PlannedChanges, TouchedFile } from './agentTool';
import { recordChange } from './changeJournal';
import { formatDryRun, formatMoreLine } from './formatToolResult';
import { DRY_RUN_INPUT, FOLDER_INPUT, TARGET_INPUT, resolveToolFolder, resolveToolTarget, type ToolFolder } from './resolveToolFolder';
import { CANCELLED, waitForIndex } from './waitForIndex';

export const MAX_MAP_BYTES = 64 * 1024 * 1024;

const INSPECT_SECTIONS = ['summary', 'objects', 'waypoints', 'areas', 'scripts', 'check', 'debug'] as const;

type InspectSection = (typeof INSPECT_SECTIONS)[number];

const DEFAULT_SECTIONS: readonly InspectSection[] = INSPECT_SECTIONS.filter((section) => section !== 'debug');

const DEFAULT_LIMIT = 30;

const MAX_SCRIPT_DEPTH = 32;

const ROAD_POINT_FLAGS = 0x2 | 0x4;

const START_NAME = /^Player_(\d+)_Start$/i;

const DEBUG_IDS: readonly DebugCheckId[] = DEBUG_CHECKS.map(({ id }) => id).filter((id) => id !== 'farmSpots');

const formatNumber = (value: number | undefined): string => (value === undefined ? '?' : value.toLocaleString('en-US'));

const formatPoint = ([x, y]: readonly [number, number]): string => `(${Math.round(x)}, ${Math.round(y)})`;

const listLines = (lines: readonly string[], limit: number, narrowHint: string): string[] =>
  [...lines.slice(0, limit), formatMoreLine(Math.min(limit, lines.length), lines.length, narrowHint)].filter(Boolean);

const readEntry = (entries: readonly { key: string; value: { value: unknown } }[], key: string): string | undefined => {
  const value = entries.find((entry) => entry.key === key)?.value.value;

  return value === undefined ? undefined : String(value);
};

const getWaypointName = (object: MapFile['objects'][number]): string | undefined => readEntry(object.properties.entries, 'waypointName');

const readMapCheckInput = (map: MapFile): MapCheckInput => {
  const debug = (() => {
    try {
      return readDebugMapInput(map);
    } catch {
      return undefined;
    }
  })();

  return {
    objects: map.objects.map(({ x, y, template, flags, properties }) => ({ x, y, template, flags, properties: properties.entries })),
    waypointLinks: map.waypointLinks,
    triggerAreas: map.triggerAreas,
    scriptListCount: map.scripts.length,
    heights: debug?.heights ?? (map.heights && { ...map.heights, verticalScale: getVerticalScale(map.heights.sampleBytes) }),
    water: (map.standingWater ?? []).map(({ height, points }) => ({ height, points })),
    textureTileCount: map.blendTiles?.textureClasses.reduce((total, textureClass) => total + textureClass.tileCount, 0),
    missingTextures: [],
    players: map.sides.map((side) => readEntry(side.entries, 'playerName') ?? ''),
    mpPositionCount: countMapPositions(map),
  };
};

const countScripts = (nodes: readonly MapScriptNode[], depth = 0): { groups: number; scripts: number; inactive: number } =>
  depth > MAX_SCRIPT_DEPTH
    ? { groups: 0, scripts: 0, inactive: 0 }
    : nodes.reduce(
        (total, node) => {
          if (node.kind === 'script') {
            return { ...total, scripts: total.scripts + 1, inactive: total.inactive + (node.active ? 0 : 1) };
          }

          const inner = countScripts(node.children, depth + 1);

          return { groups: total.groups + 1 + inner.groups, scripts: total.scripts + inner.scripts, inactive: total.inactive + inner.inactive };
        },
        { groups: 0, scripts: 0, inactive: 0 },
      );

const listScriptNames = (nodes: readonly MapScriptNode[], group = '', depth = 0): string[] =>
  depth > MAX_SCRIPT_DEPTH
    ? []
    : nodes.flatMap((node) =>
        node.kind === 'script'
          ? [`${group ? `${group} / ` : ''}${node.name}${node.active ? '' : ' (off)'}`]
          : listScriptNames(node.children, group ? `${group} / ${node.name}` : node.name, depth + 1),
      );

const formatSummary = (map: MapFile, report: MapCheckReport): string[] => {
  const { heights } = map;
  const sides = map.sides.map((side) => ({ name: readEntry(side.entries, 'playerName') ?? '', faction: readEntry(side.entries, 'playerFaction') ?? '' }));
  const players = sides.filter(({ name }) => name && !/^(Plyr|Skirmish)/i.test(name));
  const starts = map.objects
    .flatMap((object) => {
      const match = START_NAME.exec(getWaypointName(object) ?? '');

      return match ? [{ number: Number(match[1]), at: [object.x, object.y] as const }] : [];
    })
    .sort((a, b) => a.number - b.number);
  const roads = countRoads(map.objects);
  const scale = heights && getVerticalScale(heights.sampleBytes);
  const range = heights?.samples.length ? heights.samples.reduce(([low, high], sample) => [Math.min(low, sample), Math.max(high, sample)], [Infinity, -Infinity]) : undefined;

  return [
    heights
      ? `Size: ${heights.width} x ${heights.height} samples, border ${heights.border}, playable ${heights.width - 2 * heights.border} x ${heights.height - 2 * heights.border}; ground heights ${range && scale ? `${Math.round(range[0] * scale)} to ${Math.round(range[1] * scale)}` : '?'}`
      : 'Size: no height map',
    `Players (${players.length} of ${sides.length} sides): ${players.map(({ name, faction }) => `${name}${faction ? ` (${faction})` : ''}`).join(', ') || 'none'}`,
    `Starts (${starts.length}): ${starts.map(({ number, at }) => `Player_${number}_Start ${formatPoint(at)}`).join(', ') || 'none'}`,
    `Objects: ${formatNumber(report.counts.total)} placed; trees ${formatNumber(report.counts.trees)}, shrubs ${formatNumber(report.counts.shrubs)}, props ${formatNumber(report.counts.props)}; waypoints ${formatNumber(report.counts.waypoints)}, trigger areas ${map.triggerAreas.length}`,
    `Water: ${formatCount((map.standingWater ?? []).length, 'standing water area')}${(map.standingWater ?? []).length ? ` (${(map.standingWater ?? []).map(({ name, height }) => `${name || 'unnamed'} at ${Math.round(height)}`).join(', ')})` : ''}, ${formatCount((map.rivers ?? []).length, 'river')}, ${formatCount((map.waves ?? []).length, 'wave')}`,
    `Roads: ${formatCount(roads.segments, 'segment')} of ${formatCount(roads.types.size, 'type')}${roads.types.size ? ` (${[...roads.types].sort().join(', ')})` : ''}`,
    `Scripts: ${formatCount(map.scripts.length, 'player list')}, ${formatCount(map.scripts.reduce((total, list) => total + countScripts(list).scripts, 0), 'script')}`,
    ...(map.problems.length ? [`Read problems: ${map.problems.slice(0, 10).join('; ')}`] : []),
  ];
};

const formatObjects = (map: MapFile, limit: number): string[] => {
  const counts = new Map<string, number>();

  for (const object of map.objects) {
    if (getWaypointName(object) === undefined && !(object.flags & ROAD_POINT_FLAGS)) {
      counts.set(object.template, (counts.get(object.template) ?? 0) + 1);
    }
  }
  const lines = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([template, count]) => `  ${template} x${count}`);

  return [`Objects by template (${counts.size} templates, road points and waypoints left out):`, ...listLines(lines, limit, 'Raise limit to see more.')];
};

const formatWaypoints = (map: MapFile, limit: number): string[] => {
  const lines = map.objects.flatMap((object) => {
    const name = getWaypointName(object);

    return name === undefined ? [] : [`  ${name || '(unnamed)'} ${formatPoint([object.x, object.y])}`];
  });

  return [`Waypoints (${lines.length}, ${formatCount(map.waypointLinks.length, 'link')}):`, ...listLines(lines, limit, 'Raise limit to see more.')];
};

const formatAreas = (map: MapFile, limit: number): string[] => {
  const lines = map.triggerAreas.map(({ name, points }) => `  ${name || '(unnamed)'}: ${formatCount(points.length, 'point')}`);

  return [`Trigger areas (${lines.length}):`, ...listLines(lines, limit, 'Raise limit to see more.')];
};

const formatScripts = (map: MapFile, limit: number): string[] => {
  const players = map.sides.map((side) => readEntry(side.entries, 'playerName') || '(neutral)');

  const lines = map.scripts.flatMap((list, at) => {
      const { groups, scripts, inactive } = countScripts(list);

      return scripts || groups
        ? [`  ${players[at] ?? `list ${at + 1}`}: ${formatCount(scripts, 'script')} in ${formatCount(groups, 'group')}${inactive ? `, ${inactive} off` : ''}`, ...listLines(listScriptNames(list).map((name) => `    ${name}`), limit, 'Raise limit to see more.')]
        : [];
  });

  return [`Scripts by player list (${map.scripts.length}):`, ...(lines.length ? lines : ['  none'])];
};

const formatCheck = (report: MapCheckReport, limit: number, note: string): string[] => {
  const { findings } = report;
  const count = (severity: string) => findings.filter((finding) => finding.severity === severity).length;

  return [
    `Map check (as the map editor runs it${note}): ${formatCount(count('error'), 'error')}, ${formatCount(count('warning'), 'warning')}, ${formatCount(count('note'), 'note')}`,
    ...listLines(
      findings.map(({ severity, message, at }) => `  ${severity}: ${message}${at ? ` at ${formatPoint(at)}` : ''}`),
      limit,
      'Raise limit to see more.',
    ),
  ];
};

const formatDebug = (map: MapFile, facts: MapCheckFacts | undefined, limit: number): string[] => {
  const input = (() => {
    try {
      return readDebugMapInput(map, facts?.castle?.radius);
    } catch {
      return undefined;
    }
  })();

  if (!input) {
    return ['Debug checks: none run, the map has no readable height map.'];
  }
  return [
    'Debug checks (as the map editor\'s debug view runs them; farm spots left out):',
    ...createDebugChecker()
      .run(input, new Set(DEBUG_IDS))
      .flatMap(({ id, findings }) => [
        `  ${DEBUG_CHECKS.find((check) => check.id === id)?.label ?? id}: ${formatCount(findings.length, 'finding')}`,
        ...listLines(
          findings.map(({ severity, message, at }) => `    ${severity}: ${message} at ${formatPoint(at)}`),
          limit,
          'Raise limit to see more.',
        ),
      ]),
  ];
};

const checkMapFile = (map: MapFile, facts: MapCheckFacts | undefined, limits: ObjectLimits): MapCheckReport =>
  createMapChecker().check(readMapCheckInput(map), facts, limits);

const formatMap = (map: MapFile, report: MapCheckReport, facts: MapCheckFacts | undefined, sections: readonly InspectSection[], limit: number, note: string): string[] =>
  sections.flatMap((section) => {
    switch (section) {
      case 'summary':
        return formatSummary(map, report);
      case 'objects':
        return formatObjects(map, limit);
      case 'waypoints':
        return formatWaypoints(map, limit);
      case 'areas':
        return formatAreas(map, limit);
      case 'scripts':
        return formatScripts(map, limit);
      case 'check':
        return formatCheck(report, limit, note);
      case 'debug':
        return formatDebug(map, facts, limit);
    }
  });

const readFacts = async (context: AgentToolContext, near: Uri, map: MapFile, token: CancellationToken): Promise<{ facts?: MapCheckFacts; note: string }> => {
  const waited = await waitForIndex(context, token).then(
    () => undefined,
    (error: Error) => error.message,
  );

  if (waited === CANCELLED) {
    throw new AgentToolError(CANCELLED);
  }
  if (waited) {
    return { note: '; the INI facts were not read, the index is still building, so the draw buffer, castle and farm checks were skipped' };
  }
  try {
    return { facts: await context.maps.readCheckFacts(near, [...new Set(map.objects.map((object) => object.template))]), note: '' };
  } catch (error) {
    return { note: `; the INI facts could not be read (${describeError(error)})` };
  }
};

const resolveMapUri = async (context: AgentToolContext, given: string, resolved: ToolFolder): Promise<Uri> => {
  if (!/\.(map|bse)$/i.test(given.trim())) {
    throw new AgentToolError(`${given} is not a map: give a .map (or .bse) file.`);
  }

  const uri = context.parseAddress(given);

  if (uri) {
    return uri;
  }

  const wanted = given.replace(/\\/g, '/').toLowerCase().replace(/^\/+/, '');
  const node = getGameFiles(await context.getGameRoot(resolved.from)).find((each) => each.path === wanted);

  if (!node) {
    throw new AgentToolError(
      [resolved.header, `No map ${given} in this load order. Give a path on disk, an address from another bigfs tool, or an exact game path ("maps/map fords of isen/map fords of isen.map"); bigfs_listGameFiles lists them.`].join('\n'),
    );
  }
  return context.getRefUri(node.winner!.ref);
};

interface InspectMapInput {
  path: string;
  folder?: string;
  sections?: InspectSection[];
  limit?: number;
}

const inspectMap = defineAgentTool<InspectMapInput>({
  name: 'bigfs_inspectMap',
  displayName: 'Inspect Map',
  toolReferenceName: 'bigfsInspectMap',
  userDescription: 'Summarises a map and runs the map editor\'s map check on it: size, players and starts, objects, waypoints, trigger areas, water, roads and scripts.',
  modelDescription:
    'Reads a BFME map file (.map) and returns a compact summary: size and border, players and their factions, start waypoints, objects by template, waypoints, trigger areas, standing water, rivers, roads and each player\'s scripts, then the findings of bigFS\'s map check (object and draw buffer limits read against the INI, starts, farm room, building ground, waypoints, players, textures), as the map editor shows them. ' +
    'path is a path on disk, an address another bigfs tool returned, or a game path ("maps/map fords of isen/map fords of isen.map") resolved in the folder\'s load order. ' +
    'sections narrows the result; "debug" adds the debug view\'s checks (unreachable ground, hard texture edges, visible water edges, stretched cliffs, misplaced objects, roads that miss, crowded starts), which take a few seconds on a large map. limit caps each list.',
  tags: ['bigfs', 'map', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path on disk, a bigfs: address, or a game path of a .map file.', minLength: 1, maxLength: 1000 },
      folder: FOLDER_INPUT,
      sections: {
        type: 'array',
        description: `Sections to return, in this order: ${INSPECT_SECTIONS.join(', ')}. Default: all but debug.`,
        items: { type: 'string', enum: INSPECT_SECTIONS },
        minItems: 1,
        maxItems: INSPECT_SECTIONS.length,
      },
      limit: { type: 'integer', description: `Items each list holds. Default ${DEFAULT_LIMIT}.`, minimum: 1, maximum: 500 },
    },
    required: ['path'],
    additionalProperties: false,
  },
  isReadOnly: true,
  narrowHint: 'Ask for fewer sections or a lower limit.',
  describeInvocation: ({ path }) => l10n.t('Inspecting the map {0}', path),
  run: async ({ path, folder, sections, limit = DEFAULT_LIMIT }, context, token) => {
    const resolved = resolveToolFolder(context, folder);
    const uri = await resolveMapUri(context, path, resolved);
    let bytes: Uint8Array;

    try {
      bytes = await context.maps.readFile(uri, MAX_MAP_BYTES);
    } catch (error) {
      throw new AgentToolError(`${path} could not be read: ${describeError(error)}`);
    }

    let map: MapFile;

    try {
      map = parseMap(bytes);
    } catch (error) {
      throw new AgentToolError(`${path} does not read as a map: ${describeError(error)}`);
    }

    const place = context.describeFile(uri);
    const near = place.sourceId ? uri : resolved.from;
    const { facts, note } = await readFacts(context, near, map, token);
    const report = checkMapFile(map, facts, context.maps.getObjectLimits());
    const asked = INSPECT_SECTIONS.filter((section) => (sections ?? DEFAULT_SECTIONS).includes(section));

    return [`${place.gamePath ?? place.address}  [${place.container}]  ${place.address}`, ...formatMap(map, report, facts, asked, limit, note)].join('\n');
  },
});

const GENERATOR_TOPICS = ['generator', 'catalogue'] as const;

interface DescribeGeneratorInput {
  topic?: (typeof GENERATOR_TOPICS)[number];
  kind?: 'texture' | 'object';
  type?: string;
  biome?: string;
  name?: string;
  usable?: boolean;
  limit?: number;
  folder?: string;
}

const OPTION_KEYS = OPTION_FIELDS.map(({ key }) => key).filter((key): key is Exclude<OptionKey, 'symmetry'> => key !== 'symmetry');

const listOptionValues = (key: OptionKey, archetype: PanelSettings['archetype'] = 'random'): string[] =>
  OPTION_FIELDS.find((field) => field.key === key)?.listValues(archetype).map(({ value }) => String(value)) ?? [];

const formatSettings = (): string[] => {
  const defaults = DEFAULT_PANEL_SETTINGS;

  return [
    'Settings generateMap takes (each left out takes its default; a preset sets archetype, symmetry, options and biomes first):',
    `  width, height: samples across and down, border included, 80 to ${MAX_MAP_CELLS}; over 600 is past what WorldBuilder makes. Default ${defaults.width} x ${defaults.height}`,
    `  border: samples of unplayable border, leaving at least a playable middle. Default ${defaults.border}`,
    `  players: 0 for a natural world, 1 for a campaign or fun map, 2 to 8 for skirmish. Default ${defaults.players}`,
    `  seed: a whole number 0 to 4294967295; the same settings and seed in the same load order give the same map. Default ${defaults.seed}`,
    `  archetype: the map type, one of ${[...ARCHETYPE_IDS, 'random'].join(', ')}; random picks one fitting the player count from the seed. Default ${defaults.archetype}`,
    '  layout: where the starts go, one of corners, ring, lines, free, if the map type lays it. Default: the map type\'s',
    `  symmetry: auto, random, ${listOptionValues('symmetry').join(', ')}. Default auto (the map type's)`,
    `  biomes: up to ${MAX_BIOMES} biome ids painting the ground, the home biome first; [] leaves them to the map type. Default ${JSON.stringify(defaults.biomes)}`,
    '  weather: normal or snowy. Default: snowy when every biome is',
    '  options: each auto (the map type\'s), random (from the seed) or a value:',
    ...OPTION_KEYS.map((key) => `    ${key}: ${listOptionValues(key).join(', ')}`),
  ];
};

const formatArchetypes = (): string[] => [
  `Map types (archetype), ${ARCHETYPES.length}:`,
  ...ARCHETYPES.map(
    ({ id, label, summary, players, symmetries, layouts, biomes }) =>
      `  ${id} (${label}): ${summary} Players ${players[0]} to ${players[1]}; symmetry ${symmetries.join('/')}; layout ${layouts.join('/')}; biomes ${biomes.join(', ')}`,
  ),
];

const formatBiomes = (): string[] => [
  `Biomes, ${BIOME_CHOICES.length}:`,
  ...BIOME_CHOICES.map(({ id, label, weather }) => {
    const profile = findBiomeProfile(id);

    return `  ${id} (${label}): scored as ${profile?.base ?? id}${weather ? ', snowy' : ''}${profile?.references.length ? `; looks like ${profile.references.slice(0, 3).join(', ')}` : ''}`;
  }),
];

const formatPresetSettings = ({ archetype, symmetry, options, biomes }: GeneratorPreset['settings']): string =>
  [
    `archetype ${archetype}`,
    `symmetry ${symmetry.mode === 'set' ? symmetry.value : symmetry.mode}`,
    ...Object.entries(options).flatMap(([key, choice]) => (choice && choice.mode !== 'auto' ? [`${key} ${choice.mode === 'set' ? String(choice.value) : choice.mode}`] : [])),
    `biomes ${biomes.length ? biomes.join(', ') : 'auto'}`,
  ].join(', ');

const formatPresets = (saved: readonly GeneratorPreset[]): string[] => [
  `Presets (preset input, matched by name), ${BUILT_IN_PRESETS.length} built in:`,
  ...BUILT_IN_PRESETS.map((preset) => `  "${preset.name}": ${formatPresetSettings(preset.settings)}`),
  saved.length ? `The user's presets, ${saved.length}:` : 'The user saved no presets.',
  ...saved.map((preset) => `  "${preset.name}": ${formatPresetSettings(preset.settings)}`),
];

const formatEntry = (entry: CatalogueEntry): string => {
  const biomes = Object.entries(entry.biomes)
    .filter(([, score]) => (score ?? 0) > 0)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([biome, score]) => `${biome} ${(score ?? 0).toFixed(1)}`);
  const subtype = entry.kind === 'object' && entry.subtype ? `/${entry.subtype}` : '';

  return [
    `  ${entry.name}: ${entry.type}${subtype}, confidence ${entry.confidence.toFixed(2)}, ${entry.isUsable ? 'laid' : 'not laid'}, weight ${entry.weight.toFixed(2)}`,
    `    biomes: ${biomes.join(', ') || 'none'}; situations: ${entry.situations.join(', ') || 'none'}${entry.kind === 'object' && entry.buffer ? `; draw buffer ${entry.buffer}` : ''}`,
    `    evidence: ${entry.evidence.map(({ source, note }) => `${source}: ${note}`).join('; ') || 'none'}`,
  ].join('\n');
};

const formatCatalogue = (catalogue: MergedCatalogue, input: DescribeGeneratorInput): string[] => {
  const wanted = input.name?.toLowerCase();
  const entries = [...(input.kind !== 'object' ? catalogue.textures : []), ...(input.kind !== 'texture' ? catalogue.objects : [])].filter(
    (entry) =>
      (!input.type || entry.type === input.type) &&
      (!input.biome || ((entry.biomes as Record<string, number | undefined>)[input.biome] ?? 0) > 0) &&
      (!wanted || entry.name.toLowerCase().includes(wanted)) &&
      (input.usable === undefined || entry.isUsable === input.usable),
  );
  const sorted = entries.sort(
    (a, b) => ((input.biome ? ((b.biomes as Record<string, number | undefined>)[input.biome] ?? 0) - ((a.biomes as Record<string, number | undefined>)[input.biome] ?? 0) : 0) || b.confidence - a.confidence || a.name.localeCompare(b.name)),
  );
  const tally = (list: readonly CatalogueEntry[]) => {
    const byType = new Map<string, number>();

    list.forEach((entry) => byType.set(entry.type, (byType.get(entry.type) ?? 0) + (entry.isUsable ? 1 : 0)));
    return [...byType].filter(([, count]) => count).map(([type, count]) => `${type} ${count}`).join(', ');
  };

  return [
    'Generation catalogue: every terrain type and placeable template of the load order, classified from its INI (its Class, KindOf and draw), the shipped maps\' use of it, its texture\'s colour and its name, then corrected by bigFS\'s overrides and the user\'s generation list (evidence names each source).',
    `An entry is laid by the generator when its confidence is at least ${USABLE_CONFIDENCE}, its type is one the generator lays, and the user did not exclude it.`,
    `Terrain types: ${catalogue.textures.length} (${catalogue.textures.filter((entry) => entry.isUsable).length} laid: ${tally(catalogue.textures)})`,
    `Templates: ${catalogue.objects.length} (${catalogue.objects.filter((entry) => entry.isUsable).length} laid: ${tally(catalogue.objects)})`,
    ...(catalogue.missing.length ? [`The user's list adds ${catalogue.missing.length} the load order lacks: ${catalogue.missing.slice(0, 20).join(', ')}`] : []),
    `Matching entries (${sorted.length}), the most fitting first:`,
    ...listLines(sorted.map(formatEntry), input.limit ?? 40, 'Filter by kind, type, biome or name, or raise limit.'),
  ];
};

const describeMapGenerator = defineAgentTool<DescribeGeneratorInput>({
  name: 'bigfs_describeMapGenerator',
  displayName: 'Describe Map Generator',
  toolReferenceName: 'bigfsMapGenerator',
  userDescription: 'Lists the map generator\'s map types, biomes, presets and settings, or the generation catalogue of a load order.',
  modelDescription:
    'Describes bigFS\'s map generator, the one behind the map editor\'s Create panel and bigfs_generateMap. topic "generator" (default) lists the settings generateMap takes with their ranges and defaults, the map types (archetypes) with the players and biomes they suit, the biomes and the presets (built in and the user\'s). ' +
    'topic "catalogue" lists the generation catalogue of a folder\'s load order: how each terrain type and placeable template is classified (type, biomes, situations, confidence, whether the generator lays it) with the evidence, filtered by kind, type, biome, name and usable. Reading a load order\'s catalogue the first time takes a while.',
  tags: ['bigfs', 'map', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      topic: { type: 'string', description: '"generator" (default) or "catalogue".', enum: GENERATOR_TOPICS },
      kind: { type: 'string', description: 'Catalogue: only terrain types ("texture") or templates ("object").', enum: ['texture', 'object'] },
      type: { type: 'string', description: `Catalogue: one type. Terrain types: ${TEXTURE_TYPES.join(', ')}. Templates: ${OBJECT_TYPES.join(', ')}.`, enum: [...new Set([...TEXTURE_TYPES, ...OBJECT_TYPES])] },
      biome: { type: 'string', description: 'Catalogue: only entries suiting a biome, the most fitting first.', enum: CATALOGUE_BIOMES },
      name: { type: 'string', description: 'Catalogue: only names holding this text.', maxLength: 200 },
      usable: { type: 'boolean', description: 'Catalogue: true for only the entries the generator lays, false for only the rest.' },
      limit: { type: 'integer', description: 'Catalogue: entries listed. Default 40.', minimum: 1, maximum: 300 },
      folder: FOLDER_INPUT,
    },
    additionalProperties: false,
  },
  isReadOnly: true,
  narrowHint: 'Filter by kind, type, biome or name, or lower limit.',
  describeInvocation: ({ topic }) => (topic === 'catalogue' ? l10n.t('Reading the generation catalogue') : l10n.t('Describing the map generator')),
  run: async (input, context, token) => {
    if (input.topic !== 'catalogue') {
      return [...formatSettings(), ...formatArchetypes(), ...formatBiomes(), ...formatPresets(context.maps.readSavedPresets())].join('\n');
    }

    const resolved = resolveToolFolder(context, input.folder);

    await waitForIndex(context, token);

    let catalogue: MergedCatalogue;

    try {
      catalogue = await context.maps.readCatalogue(resolved.from);
    } catch (error) {
      throw new AgentToolError(`${resolved.header}\nThe generation catalogue could not be read: ${describeError(error)}`);
    }
    return [resolved.header, ...formatCatalogue(catalogue, input)].join('\n');
  },
});

interface GenerateMapInput {
  name: string;
  preset?: string;
  width?: number;
  height?: number;
  border?: number;
  players?: number;
  seed?: number;
  archetype?: string;
  layout?: string;
  symmetry?: string;
  biomes?: string[];
  weather?: 'normal' | 'snowy';
  options?: Partial<Record<string, string>>;
  target?: string;
  addToMapCache?: boolean;
  dryRun?: boolean;
}

const readOptionChoice = (key: OptionKey, text: string, archetype: PanelSettings['archetype']): { mode: 'auto' } | { mode: 'random' } | { mode: 'set'; value: string | number | boolean } | undefined => {
  const wanted = text.trim().toLowerCase();

  if (wanted === 'auto' || wanted === 'random') {
    return { mode: wanted };
  }

  const found = OPTION_FIELDS.find((field) => field.key === key)
    ?.listValues(archetype)
    .find(({ value }) => String(value).toLowerCase() === wanted);

  return found && { mode: 'set', value: found.value };
};

const toPanelSettings = (input: GenerateMapInput, saved: readonly GeneratorPreset[]): PanelSettings | { refusal: string } => {
  const presets = [...BUILT_IN_PRESETS, ...saved];
  const preset = input.preset && presets.find(({ name }) => name.toLowerCase() === input.preset!.trim().toLowerCase());

  if (input.preset && !preset) {
    return { refusal: `No preset is called "${input.preset}". The presets are: ${presets.map(({ name }) => `"${name}"`).join(', ')}.` };
  }

  const base = preset ? applyPreset(DEFAULT_PANEL_SETTINGS, preset) : DEFAULT_PANEL_SETTINGS;
  const archetype = (input.archetype ?? base.archetype) as PanelSettings['archetype'];
  const options: Record<string, unknown> = { ...base.options };
  let symmetry: unknown = base.symmetry;

  for (const [key, text] of Object.entries({ ...input.options, ...(input.symmetry ? { symmetry: input.symmetry } : {}) })) {
    if (text === undefined) {
      continue;
    }

    const choice = readOptionChoice(key as OptionKey, text, archetype);

    if (!choice) {
      return { refusal: `${key === 'symmetry' ? 'symmetry' : `options.${key}`} takes auto, random or one of ${listOptionValues(key as OptionKey, archetype).join(', ')}${archetype === 'random' ? '' : ` for ${archetype}`}, not "${text}".` };
    }
    if (key === 'symmetry') {
      symmetry = choice;
    } else {
      options[key] = choice;
    }
  }

  return readPanelSettings({
    ...base,
    ...(input.width === undefined ? {} : { width: input.width }),
    ...(input.height === undefined ? {} : { height: input.height }),
    ...(input.border === undefined ? {} : { border: input.border }),
    ...(input.players === undefined ? {} : { players: input.players }),
    ...(input.seed === undefined ? {} : { seed: input.seed }),
    archetype,
    layout: input.layout,
    symmetry,
    options,
    biomes: input.biomes ?? base.biomes,
    weather: input.weather === undefined ? undefined : input.weather === 'snowy' ? 1 : 0,
  });
};

const formatRunSettings = (settings: PanelSettings): string =>
  `${settings.width} x ${settings.height} (border ${settings.border}), ${formatCount(settings.players, 'player')}, seed ${settings.seed}, ${formatPresetSettings(settings)}${settings.weather ? ', snowy' : ''}`;

interface GeneratePlan extends PlannedChanges {
  settings?: PanelSettings;
  target?: AgentWriteTarget;
  cacheUri?: Uri;
}

const planGenerateMap = async (context: AgentToolContext, input: GenerateMapInput): Promise<GeneratePlan> => {
  const place = resolveToolTarget(context, input.target);
  const title = l10n.t('Generate the map {0} into {1}', input.name, place.label);
  const nameProblem = checkMapName(input.name);

  if (nameProblem) {
    return { title, files: [], refusal: `"${input.name}" cannot name a map: ${nameProblem}.` };
  }

  const settings = toPanelSettings(input, context.maps.readSavedPresets());

  if ('refusal' in settings) {
    return { title, files: [], refusal: settings.refusal };
  }

  const planned = await context.maps.planNewMap(place, input.name.trim());

  if (planned.refusal) {
    return { title, files: [], refusal: planned.refusal };
  }

  const existing = planned.files.filter(({ exists }) => exists);

  if (existing.length) {
    return {
      title,
      files: [],
      refusal: `${existing.map(({ path }) => path).join(', ')} ${existing.length === 1 ? 'is' : 'are'} there already, and the tools never replace a file. Give the map another name, or another target.`,
    };
  }
  const cacheUri = input.addToMapCache === false ? undefined : planned.cacheUri;

  return {
    title,
    files: [
      ...planned.files.map(({ path, uri }) => ({ path, change: 'create' as const, uri })),
      ...(cacheUri ? [{ path: context.describeFile(cacheUri).address, change: 'change' as const, uri: cacheUri }] : []),
    ],
    notes: [`Generated with ${formatRunSettings(settings)}, in the load order of ${place.source.label}.`],
    settings,
    target: place,
    cacheUri,
  };
};

const generatePlanned = async (
  context: AgentToolContext,
  plan: GeneratePlan & { settings: PanelSettings; target: AgentWriteTarget },
  name: string,
  token: CancellationToken,
): Promise<{ built: GeneratedMap; lines: string[] }> => {
  const near = plan.target.source.baseUri;
  let built: GeneratedMap;

  await waitForIndex(context, token);
  try {
    built = await context.maps.generate(near, plan.settings, name);
  } catch (error) {
    throw new AgentToolError(`The map could not be generated: ${describeError(error)}`);
  }

  const { facts, note } = await readFacts(context, near, built.map, token);
  const report = checkMapFile(built.map, facts, context.maps.getObjectLimits());

  return { built, lines: ['Generator report:', ...built.report.split('\n').map((line) => `  ${line}`), ...formatMap(built.map, report, facts, ['summary', 'check'], 20, note)] };
};

const generateMap = defineAgentTool<GenerateMapInput>({
  name: 'bigfs_generateMap',
  displayName: 'Generate Map',
  toolReferenceName: 'bigfsGenerateMap',
  userDescription: 'Generates a map with the map editor\'s generator and writes it into your mod folder or mod archive. Asks first.',
  modelDescription:
    'Generates a BFME map with the generator behind the map editor\'s Create panel, from a preset and settings (bigfs_describeMapGenerator lists the map types, biomes, presets and the settings with their ranges and defaults), painted and populated from the target\'s load order. ' +
    'Writes maps/<name>/<name>.map with its map.str and its preview (<name>_art.tga) into a mod folder or a mod archive, as New Map does (below a folder named maps, <name>/<name>.map). It never replaces a file and never writes into a game install or an archive the game ships. ' +
    "With addToMapCache (default true) it also writes the map's record into the target's maps/MapCache.ini, the file the game lists maps from: the target's own, else a copy of the one the load order loads; that file is the one it updates. " +
    'The same settings and seed in the same load order give the same map. dryRun=true generates the map and returns where it would go, the generator\'s report, its summary and its map check, writing nothing; a real run asks the user first. Generating takes seconds, a large map longer.',
  tags: ['bigfs', 'map', 'write'],
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The map\'s name: its folder, its file and the name its map.str gives it. Plain ASCII.', minLength: 1, maxLength: 200 },
      preset: { type: 'string', description: 'A preset by name, which sets archetype, symmetry, options and biomes before the settings given.', maxLength: 100 },
      width: { type: 'integer', description: 'Samples across, border included.', minimum: 80, maximum: MAX_MAP_CELLS },
      height: { type: 'integer', description: 'Samples down, border included.', minimum: 80, maximum: MAX_MAP_CELLS },
      border: { type: 'integer', description: 'Samples of unplayable border.', minimum: 0, maximum: MAX_MAP_CELLS },
      players: { type: 'integer', description: '0 for a natural world, 1 for a campaign map, 2 to 8 for skirmish.', minimum: 0, maximum: 8 },
      seed: { type: 'integer', description: 'Every random choice draws from it. Default 1.', minimum: 0, maximum: 0xffffffff },
      archetype: { type: 'string', description: 'The map type.', enum: [...ARCHETYPE_IDS, 'random'] },
      layout: { type: 'string', description: 'Where the starts go, if the map type lays it.', enum: ['corners', 'ring', 'lines', 'free'] },
      symmetry: { type: 'string', description: 'How each player\'s part copies the first\'s.', enum: ['auto', 'random', ...listOptionValues('symmetry')] },
      biomes: {
        type: 'array',
        description: 'Biome ids painting the ground, the home biome first; [] leaves them to the map type.',
        items: { type: 'string', enum: BIOME_CHOICE_IDS },
        maxItems: MAX_BIOMES,
      },
      weather: { type: 'string', description: 'Default: snowy when every biome is.', enum: ['normal', 'snowy'] },
      options: {
        type: 'object',
        description: 'The generator\'s options, each "auto" (the map type\'s, the default), "random" (from the seed) or one of its values as text.',
        properties: Object.fromEntries(
          OPTION_KEYS.map((key) => [key, { type: 'string', description: `auto, random or one of ${listOptionValues(key).join(', ')}`, maxLength: 40 }]),
        ),
        additionalProperties: false,
      },
      target: TARGET_INPUT,
      addToMapCache: { type: 'boolean', description: "Write the map's record into the target's maps/MapCache.ini so the game lists it. Default true." },
      dryRun: DRY_RUN_INPUT,
    },
    required: ['name'],
    additionalProperties: false,
  },
  isReadOnly: false,
  narrowHint: '',
  describeInvocation: ({ name, dryRun }) => (dryRun ? l10n.t('Planning the map {0}', name) : l10n.t('Generating the map {0}', name)),
  planChanges: (input, context) => planGenerateMap(context, input),
  run: async (input, context, token) => {
    const plan = await planGenerateMap(context, input);

    if (!plan.settings || !plan.target) {
      if (input.dryRun) {
        return formatDryRun(plan);
      }
      throw new AgentToolError(`Nothing written: ${plan.refusal}`);
    }

    const ready = { ...plan, settings: plan.settings, target: plan.target };
    const name = input.name.trim();
    const { built, lines } = await generatePlanned(context, ready, name, token);

    if (input.dryRun) {
      return formatDryRun(plan, lines);
    }
    if (token.isCancellationRequested) {
      return CANCELLED;
    }

    const { cacheUri } = plan;
    let written = undefined as Awaited<ReturnType<AgentToolContext['maps']['writeNewMap']>>;
    const recorded = await recordChange(context, { title: plan.title, tool: 'bigfs_generateMap' }, plan.files, async () => {
      written = await context.maps.writeNewMap(ready.target, { name, bytes: built.bytes, map: built.map, hasPreview: true, mapIni: built.mapIni }, { addToMapCache: input.addToMapCache !== false });
      if (!written) {
        return undefined;
      }

      const touched = plan.files.flatMap(({ uri }): TouchedFile[] => (uri && uri !== cacheUri ? [{ uri, change: 'create' }] : []));

      if (built.mapIni && touched[0]) {
        touched.push({ uri: touched[0].uri.with({ path: touched[0].uri.path.replace(/[^/]*$/, 'map.ini') }), change: 'create' });
      }
      return cacheUri && (await context.snapshotFile(cacheUri)) ? [...touched, { uri: cacheUri, change: 'change' }] : touched;
    });

    if (!written || !recorded) {
      throw new AgentToolError(`Nothing written: a map appeared at ${plan.files[0]?.path} meanwhile, and the tools never replace one.`);
    }
    return {
      files: recorded.files,
      changeId: recorded.changeId,
      text: [
        `Generated ${name} into ${ready.target.label}. Files written:`,
        ...plan.files.filter(({ uri }) => uri !== cacheUri).map(({ path }) => `  ${path}`),
        ...(built.mapIni ? ['  map.ini beside the map: the spray of the waves on its sea cliffs'] : []),
        ...(written.cacheWarning ? [`Map cache: ${written.cacheWarning}`] : input.addToMapCache === false ? [] : ["Map cache: the map's record is in the target's maps/MapCache.ini."]),
        ...(plan.notes ?? []),
        ...lines,
        `Inspect it with bigfs_inspectMap path=${written.address}; open it in the map editor to look at it and edit it.`,
      ].join('\n'),
    };
  },
});

export const MAP_TOOLS = [inspectMap, describeMapGenerator, generateMap];
