import { buildNewMapBody, planGollumSpawns, type PlannedStart } from '../../../formats/map/mapBuilder';
import { parseMap, parseMapBody, writeMap, type MapFile } from '../../../formats/map/mapFile';
import { isPassable } from '../../../formats/map/mapGround';
import { CIVILIAN_FACTION, buildSideProperties, getStartWaypointName, type SkirmishFaction } from '../../../formats/map/mapSides';
import { applyTerrainPatch, countTerrainBlendRecords } from '../../../formats/map/mapTerrain';
import { getMapTerrain, withTerrain } from '../../../formats/map/mapTerrainEdit';
import { addTextureClass, readTextureClassList } from '../../../formats/map/mapTextureClasses';
import type { Catalogue } from '../catalogue/buildCatalogue';
import { resolveGroundSets } from './groundSets';
import { paintForestFloor } from './paintForestFloor';
import { paintWornGround } from './paintWornGround';
import { paintGround, type PaintedGround } from './paintGround';
import { softenGround } from './softenGround';
import { GROUND_PARTS, planGroundTypes, type GroundPlan } from './planGroundTypes';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { CarvedStandingWater, CarvedWater } from '../terrain/carveWater';
import { createRandom } from '../noise';
import { buildCliffRecords, CLIFF_RECORD_RANGE, SHEER_RANGE } from '../../terrain/cliffRecords';
import { getFlowSpeed, type WaterLookKind } from '../waterLooks';
import { getLoopArea } from '../waterBodies';
import { pickBiomeWaterLook } from '../biomes/biomeProfiles';
import { DEFAULT_LAKE, DEFAULT_RIVER, DEFAULT_WAVE } from '../../../formats/map/mapWaterEdit';
import type { MapRiver, MapStandingWater, MapStandingWave } from '../../../formats/map/mapWater';
import type { ResolvedObjectSets } from './objectSets';
import { paintFields } from './paintFields';
import { populateWorld, type GeneratedWorld, type WorldBudget } from './populateWorld';

export interface MapBuildOptions {
  mapName: string;
  classWidths?: ReadonlyMap<string, number>;
  hasType?: (name: string) => boolean;
  factions: readonly SkirmishFaction[];
  factionSides: ReadonlyMap<string, string>;
  world?: { objects: ResolvedObjectSets; budget: WorldBudget };
  catalogue?: Catalogue;
  plan?: GroundPlan;
}

export interface MapBuild {
  bytes: Uint8Array;
  map: MapFile;
  ground: GroundPlan;
  painted: PaintedGround;
  world?: GeneratedWorld;
}

const FALLBACK_CLASS_WIDTH = 4;

const FACE_ROUNDS = 2;

const ENVIRONMENT_VERSION = 3;

const WATER_ALPHA: Record<CarvedWater['mainKind'], { depth: [number, number]; alpha: [number, number] }> = {
  none: { depth: [3, 3], alpha: [1, 1] },
  river: { depth: [3, 5], alpha: [0.86, 1] },
  lake: { depth: [6, 9], alpha: [0.86, 0.95] },
  sea: { depth: [20, 25], alpha: [1, 1] },
};

const SHALLOW_WATER_ALPHA = { depth: [3, 3] as [number, number], alpha: [0.9, 1] as [number, number] };

const RIBBON_ALPHA: [number, number] = [0.86, 1];
const FORD_ALPHA: [number, number] = [0.75, 0.88];

const BODY_NAMES: Record<CarvedStandingWater['kind'], string> = { river: 'River water', stream: 'Stream water', lake: 'Lake', sea: 'Sea' };
const BODY_LOOKS: Record<CarvedStandingWater['kind'], WaterLookKind> = { river: 'river', stream: 'stream', lake: 'lake', sea: 'sea' };

const within = ([low, high]: [number, number], share: number) => low + (high - low) * share;

const buildEnvironment = (terrain: ShapedTerrain): Uint8Array => {
  const random = createRandom(terrain.settings.seed, 0xe11e);
  const hasShallows = terrain.water.ribbons.some((ribbon) => ribbon.isFord || ribbon.kind === 'stream');
  const { depth, alpha } = hasShallows ? SHALLOW_WATER_ALPHA : WATER_ALPHA[terrain.water.mainKind];
  const strings = ['TSNoiseUrb.tga', 'TSCloudMed.tga'].map((text) => new TextEncoder().encode(text));
  const bytes = new Uint8Array(9 + strings.reduce((sum, text) => sum + 2 + text.length, 0));
  const view = new DataView(bytes.buffer);
  let at = 0;

  view.setFloat32(at, Math.round(within(depth, random.next())), true);
  view.setFloat32((at += 4), Math.round(within(alpha, random.next()) * 100) / 100, true);
  view.setUint8((at += 4), 0);
  at += 1;
  for (const text of strings) {
    view.setUint16(at, text.length, true);
    bytes.set(text, at + 2);
    at += 2 + text.length;
  }
  return bytes;
};

const toWaterRecords = (terrain: ShapedTerrain): { areas: MapStandingWater[]; waves: MapStandingWave[]; rivers: MapRiver[] } => {
  const { standing, shores, ribbons } = terrain.water;
  const { seed, biomes } = terrain.settings;
  const random = createRandom(seed, 0x7a1e);
  const lowest = Math.min(...standing.map((body) => body.height), ...ribbons.map((ribbon) => ribbon.height));
  const getBodyWidth = (points: CarvedStandingWater['points']) =>
    (2 * Math.abs(getLoopArea(points))) / Math.max(1, points.reduce((sum, [x, y], at) => sum + Math.hypot(points[(at + 1) % points.length][0] - x, points[(at + 1) % points.length][1] - y), 0));
  const getRibbonWidth = (lines: (typeof ribbons)[number]['lines']) => lines.reduce((sum, { a, b }) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0) / Math.max(1, lines.length);

  return {
    areas: standing.map((body, at) => ({
      ...DEFAULT_LAKE,
      ...pickBiomeWaterLook(seed, biomes[0] ?? '', BODY_LOOKS[body.kind]),
      uvScrollSpeed: getFlowSpeed(BODY_LOOKS[body.kind], getBodyWidth(body.points), body.height - lowest, random.next()),
      id: at + 1,
      name: `${BODY_NAMES[body.kind]} ${at + 1}`,
      points: body.points.map(([x, y]): [number, number] => [x, y]),
      height: body.height,
    })),
    waves: shores.map((points, at) => ({
      ...DEFAULT_WAVE,
      settings: { ...DEFAULT_WAVE.settings },
      pcaWave: 1,
      id: standing.length + at + 1,
      name: `Shore ${at + 1}`,
      points: points.map(([x, y]): [number, number] => [x, y]),
    })),
    rivers: ribbons.map((ribbon, at) => ({
      ...DEFAULT_RIVER,
      color: [...DEFAULT_RIVER.color],
      alpha: Math.fround(within(ribbon.isFord ? FORD_ALPHA : RIBBON_ALPHA, random.next())),
      uvScrollSpeed: getFlowSpeed(ribbon.kind, getRibbonWidth(ribbon.lines), ribbon.height - lowest, random.next()),
      id: standing.length + shores.length + at + 1,
      name: ribbon.name,
      height: ribbon.height,
      lines: ribbon.lines.map(({ a, b }) => ({ a: [a[0], a[1]], b: [b[0], b[1]] })),
    })),
  };
};

const paintFacesAlike = (plan: GroundPlan, cliffs: Uint32Array, cliffPart: number, isSteep: (at: number) => boolean): GroundPlan => {
  const { width } = plan;
  const types = Uint16Array.from(plan.types);
  const parts = Uint8Array.from(plan.parts);
  const ranks = Uint8Array.from(plan.ranks);
  const seen = new Uint8Array(cliffs.length);

  for (let first = 0; first < cliffs.length; first++) {
    if (!cliffs[first] || seen[first]) {
      continue;
    }
    const face = [first];

    seen[first] = 1;
    for (let at = 0; at < face.length; at++) {
      const cell = face[at];
      const x = cell % width;

      for (const next of [x > 0 ? cell - 1 : -1, x < width - 1 ? cell + 1 : -1, cell - width, cell + width]) {
        if (next >= 0 && next < cliffs.length && (cliffs[next] || isSteep(next)) && !seen[next]) {
          seen[next] = 1;
          face.push(next);
        }
      }
    }
    const counts = new Map<number, number>();

    for (const cell of face) {
      if (plan.parts[cell] === cliffPart) {
        counts.set(plan.types[cell], (counts.get(plan.types[cell]) ?? 0) + 1);
      }
    }
    const type = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];

    if (type === undefined) {
      continue;
    }
    for (const cell of face) {
      types[cell] = type;
      parts[cell] = cliffPart;
      ranks[cell] = cliffPart + 1;
    }
  }
  return { ...plan, types, parts, ranks };
};

export const buildGeneratedMap = (terrain: ShapedTerrain, options: MapBuildOptions): MapBuild => {
  const { settings, samples, ground } = terrain;
  const sets = resolveGroundSets(settings.biomes, options.hasType, options.catalogue);
  const planned = options.plan ?? planGroundTypes(terrain, sets);
  const world = options.world && populateWorld(terrain, planned, options.world.objects, options.world.budget);
  const trees = (world?.objects ?? []).filter((object) => object.role === 'tree' || object.role === 'deadTree').map((object): [number, number] => [object.x, object.y]);
  const worn = world ? paintWornGround(planned, terrain, world.objects, sets) : planned;
  const softened = softenGround(trees.length ? paintForestFloor(worn, terrain, trees, sets) : worn, terrain, sets);
  const plan = paintFields(softened, terrain, world?.fields ?? [], options.hasType);
  const widthOf = (name: string) => options.classWidths?.get(name.toLowerCase()) ?? FALLBACK_CLASS_WIDTH;
  const starts: PlannedStart[] = terrain.graph.anchors.starts.map(([x, y], at) => ({ name: getStartWaypointName(at + 1), x, y }));
  const body = buildNewMapBody({
    width: settings.width,
    height: settings.height,
    border: settings.border,
    baseTexture: { name: plan.names[0], width: widthOf(plan.names[0]) },
    baseHeight: terrain.terraces.layerHeights[0],
    players: settings.players,
    weather: settings.weather,
    timeOfDay: settings.timeOfDay,
    mapName: options.mapName,
    factions: options.factions,
    factionSides: options.factionSides,
    heights: samples,
    starts,
    gollumSpawns: planGollumSpawns(settings.width, settings.height, settings.border, starts, (x, y) => isPassable(ground, ground.getCell(x, y))),
    water: toWaterRecords(terrain),
    objects: world?.objects ?? terrain.water.objects,
    template: {
      environment: { version: ENVIRONMENT_VERSION, payload: buildEnvironment(terrain) },
      sides:
        settings.players >= 2
          ? { sides: [buildSideProperties({ name: '', faction: '' }), buildSideProperties({ name: 'PlyrNeutral', faction: 'FactionNeutral' })], teams: [] }
          : terrain.graph.places.some((place) => place.marker)
            ?
              { sides: [buildSideProperties({ name: '', faction: '' }), buildSideProperties({ name: 'PlyrNeutral', faction: 'FactionNeutral' }), buildSideProperties({ name: 'PlyrCivilian', faction: CIVILIAN_FACTION }), buildSideProperties({ name: 'PlyrCreeps', faction: CIVILIAN_FACTION })], teams: [] }
            : undefined,
    },
  });
  const built = parseMapBody(body, 'ear');
  let store = getMapTerrain(built);

  for (const name of plan.names.slice(1)) {
    store = addTextureClass(store, name, widthOf(name));
  }
  const { classes } = readTextureClassList(store.blend!.tail);
  const cliffPart = GROUND_PARTS.indexOf('cliff');
  const { width } = settings;
  const recordFaces = (getCliffClass: (at: number) => number | undefined) =>
    buildCliffRecords({ width, height: settings.height, heights: samples, classes, getCliffClass: (x, y) => getCliffClass(y * width + x), minRange: SHEER_RANGE });
  const reaching = recordFaces((at) => {
    if (plan.parts[at] === cliffPart) {
      return plan.types[at];
    }
    if (plan.steps?.[at]) {
      return undefined;
    }
    const beside = [at - 1, at + 1, at - width, at + width].find((next) => next >= 0 && next < plan.parts.length && plan.parts[next] === cliffPart);

    return beside === undefined ? undefined : plan.types[beside];
  });
  const isSteep = (at: number) => {
    const x = at % width;

    if (plan.steps?.[at] || x >= width - 1 || at >= (settings.height - 1) * width) {
      return false;
    }
    const corners = [samples[at], samples[at + 1], samples[at + width], samples[at + width + 1]];

    return Math.max(...corners) - Math.min(...corners) >= CLIFF_RECORD_RANGE;
  };
  let faced = paintFacesAlike(plan, reaching.cliffs, cliffPart, isSteep);
  let cliffs = recordFaces((at) => (faced.parts[at] === cliffPart ? faced.types[at] : undefined));

  for (let round = 0; round < FACE_ROUNDS; round++) {
    faced = paintFacesAlike(faced, cliffs.cliffs, cliffPart, isSteep);
    cliffs = recordFaces((at) => (faced.parts[at] === cliffPart ? faced.types[at] : undefined));
  }
  const painted = paintGround(faced, classes, undefined, cliffs.cliffs);

  store = applyTerrainPatch(store, {
    rect: { x: 0, y: 0, width: settings.width, height: settings.height },
    tiles: painted.tiles,
    blends: painted.blends,
    extraBlends: painted.extraBlends,
    cliffs: cliffs.cliffs,
    cliffRecords: cliffs.records,
    planes: terrain.planes,
    planeMask: 1,
    blendRecords: { from: countTerrainBlendRecords(store.blend!), records: painted.records },
  });
  const bytes = writeMap(withTerrain(built, store));

  return { bytes, map: parseMap(bytes), ground: faced, painted, world };
};
