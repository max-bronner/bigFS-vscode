import type { ObjectLimits } from '../../../formats/map/mapCheck';
import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { drawObjectSets, type ResolvedName, type ResolvedObjectSets, type WorldObject } from './objectSets';
import { findStandingCell } from '../../../formats/map/mapCheck';
import { toPlainAnchors, type LayoutAnchors, type WorldPoint } from '../layoutAnchors';
import { measureWalks, toWalkNode } from '../terrain/validateTerrain';
import { createObjectLayer } from './createObjectLayer';
import { createRoomSearch } from './createRoomSearch';
import { readPlacementGround, type PlacementGround } from './placementGround';
import { layCaptures, layTowers } from './planCaptures';
import { layHarbours } from './planHarbours';
import { planAmbience } from './planAmbience';
import { planDetails } from './planDetails';
import { WOOD_REACH, planForests } from './planForests';
import type { PlannedField } from './layField';
import { layScenes } from './planScenes';
import { layLandings } from './planLandings';
import { layLumberCamps } from './planLumberCamps';
import { getStoneRadius, settleStone } from '../settleStone';
import { dressCliffs } from './dressCliffs';
import { dressMeadows } from './dressMeadows';
import { dressSites } from './dressSites';
import { MASSIVE_TREES } from './sceneKits';
import { laySpray } from './planSpray';
import { layGushes } from './planGushes';
import type { WaterEffectSlot } from './sprayIni';
import type { GroundPlan } from './planGroundTypes';

export interface WorldBudget {
  total: number;
  trees: number;
  shrubs: number;
  props: number;
  treeModels: number;
  shrubModels: number;
  propModels: number;
}

export const getWorldBudget = (limits: ObjectLimits): WorldBudget => ({
  total: limits.total.soft,
  trees: limits.trees.soft,
  shrubs: limits.shrubs.soft,
  props: limits.props.soft,
  treeModels: limits.treeModels.soft,
  shrubModels: limits.shrubModels.soft,
  propModels: limits.propModels.soft,
});

export interface GeneratedWorld {
  objects: WorldObject[];
  counts: WorldBudget & { creeps: number; captures: number; harvestable: number };
  budget: WorldBudget;
  wood: number[];
  spray: WaterEffectSlot[];
  fields: PlannedField[];
}

const WALK_REACH_NODES = 2;

const createWalkTo = (terrain: ShapedTerrain): ((start: number, point: WorldPoint) => number) => {
  const ground = terrain.walked;
  const walks = terrain.graph.anchors.starts.map(([x, y]) => {
    const cell = findStandingCell(ground, x, y);

    return cell >= 0 ? measureWalks(ground, cell) : undefined;
  });
  const columns = Math.ceil(ground.columns / 2);
  const rows = Math.ceil(ground.rows / 2);

  return (start, [x, y]) => {
    const walk = walks[start];
    const cell = ground.getCell(x, y);

    if (!walk || cell < 0) {
      return Infinity;
    }
    const node = toWalkNode(ground, cell);
    const column = node % columns;
    const row = (node - column) / columns;
    let least = Infinity;

    for (let dy = -WALK_REACH_NODES; dy <= WALK_REACH_NODES; dy++) {
      for (let dx = -WALK_REACH_NODES; dx <= WALK_REACH_NODES; dx++) {
        const c = column + dx;
        const r = row + dy;

        if (c >= 0 && r >= 0 && c < columns && r < rows) {
          least = Math.min(least, walk[r * columns + c] + Math.hypot(dx, dy) * 20);
        }
      }
    }
    return least;
  };
};

const isSketchForest = (terrain: ShapedTerrain) => {
  const { width, height, border } = terrain.settings;
  const forests = terrain.sketch!.forests;

  return ([x, y]: WorldPoint): boolean => {
    const column = Math.round(x / CELL_SIZE + border);
    const row = Math.round(y / CELL_SIZE + border);

    return column >= 0 && row >= 0 && column < width && row < height && forests[row * width + column] === 1;
  };
};

const FOREST_SHARE = 0.9;

const planPlaces = (terrain: ShapedTerrain, ground: PlacementGround, objects: ResolvedObjectSets, natural: LayoutAnchors): { objects: WorldObject[]; fields: PlannedField[]; placed: WorldPoint[] } => {
  const { settings, graph } = terrain;
  const rooms = createRoomSearch(ground);
  const layer = createObjectLayer(graph.anchors);
  const input = { terrain, ground, rooms, objects, layer };
  const placed: WorldPoint[] = [];

  if (settings.hasCreeps) {
    if (settings.players >= 2 || graph.places.some((place) => place.marker)) {
      layCaptures(input, placed);
    }
    layHarbours(input, placed);
  }
  const towers = layTowers(input, placed);

  layLandings({ terrain, ground, objects, layer: createObjectLayer(natural, layer.objects) }, placed);

  const isDrawnForest = terrain.sketch?.forests.includes(1) ? isSketchForest(terrain) : undefined;

  const fields = layScenes({ ground, rooms, objects, layer: createObjectLayer(natural, layer.objects), anchors: natural, level: settings.details, seed: settings.seed, hasPeople: settings.players > 0, isDrawnForest, chosenBiomes: settings.chosenBiomes ?? [] }, placed, towers);
  return { objects: layer.objects, fields, placed };
};

const TREE_REACH = 40;
const EDGE_REACH = 15;

export const isOutsideMap = ({ ground }: Pick<ShapedTerrain, 'ground'>, { template, x, y, scale = 1 }: Pick<WorldObject, 'template' | 'x' | 'y' | 'scale'>): boolean =>
  !/waterfall/i.test(template) && ground.getEdgeDistance(x, y) < -Math.max(/tree/i.test(template) ? TREE_REACH : EDGE_REACH, /rock|stone|boulder/i.test(template) ? getStoneRadius(template) * scale : 0);

const CROWN_REACH: readonly number[] = [45, 90];
const EDGE_DROP = 30;

const isMassiveAtEdge = ({ ground }: Pick<ShapedTerrain, 'ground'>, { template, x, y }: Pick<WorldObject, 'template' | 'x' | 'y'>): boolean =>
  MASSIVE_TREES.test(template) &&
  CROWN_REACH.some((reach) => Array.from({ length: 8 }, (_, at) => (at * Math.PI) / 4).some((angle) => ground.getHeight(x, y) - ground.getHeight(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach) > EDGE_DROP));

export const populateWorld = (terrain: ShapedTerrain, plan: GroundPlan, offered: ResolvedObjectSets, budget: WorldBudget): GeneratedWorld => {
  const objects = drawObjectSets(offered, terrain.settings.seed);
  const ground = readPlacementGround(terrain, plan);
  const { anchors } = terrain.graph;
  const natural = terrain.hasNaturalDetails ? toPlainAnchors(anchors) : anchors;
  const { objects: places, fields, placed } = planPlaces(terrain, ground, objects, natural);
  const forests = planForests(ground, natural, terrain.settings, {
    walkTo: terrain.hasNaturalDetails ? createWalkTo(terrain) : undefined,
    sets: objects.sets,
    isEqualised: !(terrain.sketch?.starts.length && terrain.graph.anchors.imageKind === 'none'),
    maxTrees: Math.floor(budget.trees * FOREST_SHARE),
    maxShrubs: Math.floor(budget.shrubs * FOREST_SHARE * 0.8),
    isSketchForest: terrain.sketch?.forests.includes(1) ? isSketchForest(terrain) : undefined,
  });
  layLumberCamps({ terrain, ground, rooms: createRoomSearch(ground), objects, layer: createObjectLayer(natural, places) }, forests.objects, placed);
  const siteDressing = dressSites(terrain, ground, objects, [...places, ...forests.objects]);
  const details = planDetails(terrain, ground, {
    objects,
    level: terrain.settings.details,
    placed: places,
    maxShrubs: Math.floor(budget.shrubs * FOREST_SHARE * 0.2),
  });
  const ambience = planAmbience(terrain, ground, { objects, level: terrain.settings.details, trees: forests.objects.filter((each) => each.role === 'tree') });
  const water: WorldObject[] = terrain.water.objects.map((object) => ({ ...object, role: /rock/i.test(object.template) ? 'rock' : /^amb_/i.test(object.template) ? 'sound' : 'waterLife' }));
  const gushes = layGushes(terrain, objects);
  const spray = laySpray(terrain, objects, places, new Set(gushes.slots.map(({ proxy }) => proxy)));
  const cliffs = dressCliffs(terrain, ground, objects, places);
  const meadows = dressMeadows(terrain, ground, { objects, level: terrain.settings.details, placed: [...places, ...forests.objects, ...siteDressing, ...cliffs, ...details, ...water, ...gushes.objects, ...spray.objects] });
  const byTemplate = new Map<string, ResolvedName>();

  for (const set of objects.sets) {
    for (const list of Object.values(set)) {
      if (Array.isArray(list)) {
        for (const entry of list as ResolvedName[]) {
          byTemplate.set(entry.template.toLowerCase(), entry);
        }
      }
    }
  }
  for (const entry of [...Object.values(objects.shared), ...Object.values(objects.scenery)]) {
    byTemplate.set(entry.template.toLowerCase(), entry);
  }

  const counts: GeneratedWorld['counts'] = { total: 0, trees: 0, shrubs: 0, props: 0, treeModels: 0, shrubModels: 0, propModels: 0, creeps: 0, captures: 0, harvestable: 0 };
  const models = { tree: new Set<string>(), shrub: new Set<string>(), prop: new Set<string>() };
  const kept: WorldObject[] = [];
  const limits = { tree: budget.trees, shrub: budget.shrubs, prop: budget.props };
  const modelLimits = { tree: budget.treeModels, shrub: budget.shrubModels, prop: budget.propModels };
  const countKeys = { tree: 'trees', shrub: 'shrubs', prop: 'props' } as const;
  const modelKeys = { tree: 'treeModels', shrub: 'shrubModels', prop: 'propModels' } as const;

  for (const object of [...places, ...forests.objects.filter((each) => each.role === 'tree' || each.role === 'deadTree'), ...forests.objects.filter((each) => each.role === 'undergrowth'), ...siteDressing, ...cliffs, ...ambience, ...details, ...water, ...gushes.objects, ...spray.objects, ...meadows]) {
    if (counts.total >= budget.total) {
      break;
    }
    if (isOutsideMap(terrain, object) || isMassiveAtEdge(terrain, object)) {
      continue;
    }
    if ((object.role === 'rock' || object.role === 'waterStone') && (object.z ?? 0) <= 0 && /rock|stone|boulder/i.test(object.template)) {
      const sink = settleStone((point) => terrain.ground.getHeight(...point), [object.x, object.y], getStoneRadius(object.template) * (object.scale ?? 1));

      if (sink === undefined) {
        continue;
      }
      object.z = Math.min(object.z ?? 0, sink) || undefined;
    }
    const buffer = byTemplate.get(object.template.toLowerCase())?.buffer;

    if (buffer) {
      const model = byTemplate.get(object.template.toLowerCase())!.model;

      if (counts[countKeys[buffer]] >= limits[buffer] || (!models[buffer].has(model) && models[buffer].size >= modelLimits[buffer])) {
        continue;
      }
      models[buffer].add(model);
      counts[countKeys[buffer]]++;
      counts[modelKeys[buffer]] = models[buffer].size;
    }
    counts.total++;
    counts.creeps += object.role === 'creep' ? 1 : 0;
    counts.captures += object.role === 'capture' ? 1 : 0;
    counts.harvestable += object.isHarvestable ? 1 : 0;
    kept.push(object);
  }
  const siteTrees = siteDressing.filter((each) => each.isHarvestable && kept.includes(each));
  const wood = forests.wood.map((count, start) => count + siteTrees.filter(({ x, y }) => Math.hypot(x - ground.starts[start][0], y - ground.starts[start][1]) <= WOOD_REACH).length);

  return { objects: kept, counts, budget, wood, spray: [...gushes.slots, ...spray.slots], fields };
};
