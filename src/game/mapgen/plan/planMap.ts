import { DEFAULT_GENERATOR_SETTINGS } from '../generatorSettings';
import { planLayoutAnchors, type LayoutAnchors } from '../layoutAnchors';
import type { FarmZone } from '../farmZones';
import { createPlanGrid, type PlanGrid } from './planGrid';
import type { ResolvedSettings } from '../generationSettings';
import { growRoles, type RoleOptions, type RolePlan } from './growRoles';
import { planFarms } from './planFarms';
import { layTerraces, settleMergedRegions, type TerraceGrid } from './layTerraces';
import { liftPits, limitRimRise, planLayers, type LayerPlan } from './planLayers';
import { planRegions, type RegionGraph } from './planRegions';
import { planRims, type RimPlan } from './planRims';
import { planRoutes, type RoutePlan } from './planRoutes';
import { planWater, type WaterPlan } from './planWater';
import { planCrossings, type CrossingPlan } from './planCrossings';
import type { Place } from './planLayoutGraph';
import { planSites } from './planSites';
import { getStageSeed, type GenerationStage } from './stageSeeds';

export interface PlanRules {
  castleRadius: number;
  farmRadius: number;
}

export const DEFAULT_PLAN_RULES: PlanRules = { castleRadius: 140, farmRadius: 300 };

const START_MARGIN = 20;

export interface MapPlan {
  settings: ResolvedSettings;
  rules: PlanRules;
  grid: PlanGrid;
  anchors: LayoutAnchors;
  graph: RegionGraph;
  roles: RolePlan;
  water: WaterPlan;
  layers: LayerPlan;
  farms: FarmZone[];
  terraces: TerraceGrid;
  rims: RimPlan;
  routes: RoutePlan;
  crossings: CrossingPlan;
  sites: Place[];
}

export interface PlanOptions extends RoleOptions {
  candidate?: number;
}

export const planAnchors = (settings: ResolvedSettings, rules: PlanRules): LayoutAnchors => {
  const anchors = planLayoutAnchors(
    {
      ...DEFAULT_GENERATOR_SETTINGS,
      width: settings.width,
      height: settings.height,
      border: settings.border,
      players: settings.players >= 2 ? settings.players : settings.archetype.typicalPlayers,
      layout: settings.layout,
      symmetry: settings.players >= 2 ? settings.symmetry : 'none',
      water: 'none',
      seed: getStageSeed(settings.seed, 'layout'),
    },
    rules.castleRadius + rules.farmRadius + START_MARGIN,
  );

  return settings.players === 1 ? { ...anchors, starts: anchors.starts.slice(0, 1) } : anchors;
};

export const planMap = (settings: ResolvedSettings, rules: PlanRules = DEFAULT_PLAN_RULES, options: PlanOptions = {}): MapPlan => {
  const grid = createPlanGrid(settings.width, settings.height, settings.border);
  const anchors = planAnchors(settings, rules);
  const stageSeed = (stage: GenerationStage) => getStageSeed(settings.seed, stage, options.candidate);
  const graph = planRegions(grid, anchors, stageSeed('regions'), anchors.starts);
  const grown = growRoles(graph, anchors, settings.archetype, anchors.starts, settings.players, stageSeed('roles'), options);
  const { water, roles: watered } = planWater(grid, graph, anchors, grown, settings, stageSeed('water'));
  const farms = planFarms(grid, anchors, graph, watered, rules, settings.players);
  const terraceInput = { grid, anchors, graph, farms, castleRadius: rules.castleRadius, farmRadius: rules.farmRadius, layerStep: settings.layerStep, players: settings.players, seed: getStageSeed(settings.seed, 'terrain'), courses: water.courses, courseLevels: water.courseLevels };
  const regionLayers = planLayers(graph, watered, settings, stageSeed('layers'));
  const merged = layTerraces({ ...terraceInput, roles: watered, layers: regionLayers });
  const settled = settleMergedRegions(graph, watered, regionLayers, merged);
  const { roles } = settled;
  const lifted = liftPits(graph, roles, settled.layers);
  const { rimRise } = settings.archetype.layers;
  const holdsBase = graph.regions.map((_, region) => roles.roles[region] === 'base');

  merged.merged.forEach((value, at) => value && (holdsBase[graph.labels[at]] = true));
  const layers = rimRise === undefined ? lifted : limitRimRise(graph, roles, lifted, rimRise, holdsBase);
  const terraces = layTerraces({ ...terraceInput, roles, layers });
  const rims = planRims(graph, roles, layers, settings, getStageSeed(settings.seed, 'rims'));
  const routes = planRoutes(grid, anchors, graph, roles, layers, rims, farms, terraces, water.courses, settings, stageSeed('routes'), water.seas);
  const plan = { settings, rules, grid, anchors, graph, roles, water, layers, farms, terraces, rims, routes };

  const crossings = planCrossings(plan, stageSeed('water'));

  return { ...plan, crossings, sites: planSites({ ...plan, crossings }) };
};
