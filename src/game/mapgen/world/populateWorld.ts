import type { ObjectLimits } from '../../../formats/map/mapCheck';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { ResolvedName, ResolvedObjectSets, WorldObject } from './objectSets';
import { findStandingCell } from '../../../formats/map/mapCheck';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import { measureWalks, toWalkNode } from '../terrain/validateTerrain';
import { readPlacementGround } from './placementGround';
import { planDetails } from './planDetails';
import { planForests } from './planForests';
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

const FOREST_SHARE = 0.9;

export const populateWorld = (terrain: ShapedTerrain, plan: GroundPlan, objects: ResolvedObjectSets, budget: WorldBudget): GeneratedWorld => {
  const ground = readPlacementGround(terrain, plan);
  const forests = planForests(ground, terrain.hasNaturalDetails ? toPlainAnchors(terrain.graph.anchors) : terrain.graph.anchors, terrain.settings, {
    walkTo: terrain.hasNaturalDetails ? createWalkTo(terrain) : undefined,
    sets: objects.sets,
    maxTrees: Math.floor(budget.trees * FOREST_SHARE),
    maxShrubs: Math.floor(budget.shrubs * FOREST_SHARE * 0.8),
  });
  const details = planDetails(terrain, ground, {
    objects,
    level: terrain.settings.details,
    hasSites: terrain.settings.hasCreeps,
    maxShrubs: Math.floor(budget.shrubs * FOREST_SHARE * 0.2),
  });
  const water: WorldObject[] = terrain.water.objects.map((object) => ({ ...object, role: /rock/i.test(object.template) ? 'rock' : /^amb_/i.test(object.template) ? 'sound' : 'waterLife' }));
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
  for (const entry of Object.values(objects.shared)) {
    byTemplate.set(entry.template.toLowerCase(), entry);
  }

  const counts: GeneratedWorld['counts'] = { total: 0, trees: 0, shrubs: 0, props: 0, treeModels: 0, shrubModels: 0, propModels: 0, creeps: 0, captures: 0, harvestable: 0 };
  const models = { tree: new Set<string>(), shrub: new Set<string>(), prop: new Set<string>() };
  const kept: WorldObject[] = [];
  const limits = { tree: budget.trees, shrub: budget.shrubs, prop: budget.props };
  const modelLimits = { tree: budget.treeModels, shrub: budget.shrubModels, prop: budget.propModels };
  const countKeys = { tree: 'trees', shrub: 'shrubs', prop: 'props' } as const;
  const modelKeys = { tree: 'treeModels', shrub: 'shrubModels', prop: 'propModels' } as const;

  for (const object of [...forests.objects.filter((each) => each.role === 'tree' || each.role === 'deadTree'), ...forests.objects.filter((each) => each.role === 'undergrowth'), ...details, ...water]) {
    if (counts.total >= budget.total) {
      break;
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
  return { objects: kept, counts, budget, wood: forests.wood };
};
