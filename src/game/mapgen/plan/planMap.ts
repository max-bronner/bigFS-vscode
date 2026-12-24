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
import { planWideSea } from './planWideSea';
import { planWater, toLevel, type WaterPlan } from './planWater';
import { layRivers } from './planRivers';
import { planCrossings, type CrossingPlan } from './planCrossings';
import type { Place } from './planLayoutGraph';
import { planSites } from './planSites';
import { getStageSeed, type GenerationStage } from './stageSeeds';
import {
  applySketchRoutes,
  applySketchWater,
  clearPlanWater,
  hasSketchSites,
  hasSketchWater,
  levelSketchGround,
  listSketchFarms,
  listSketchRoutes,
  placeSketchSites,
  placeSketchStarts,
  raiseSketchCliffs,
  sampleSketch,
  styleSketchCliffs,
  type SketchMasks,
} from '../sketch/sketchPlan';

export interface PlanRules {
  castleRadius: number;
  farmRadius: number;
}

export const DEFAULT_PLAN_RULES: PlanRules = { castleRadius: 140, farmRadius: 300 };

const WATERLESS_CANDIDATE = 3;

const WIDE_SEA_INSET = 95;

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
  sketch?: SketchMasks;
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

export const planMap = (given: ResolvedSettings, rules: PlanRules = DEFAULT_PLAN_RULES, options: PlanOptions = {}): MapPlan => {
  const settings = given.hasChanceWater && (options.candidate ?? 0) >= WATERLESS_CANDIDATE ? { ...given, river: 'none' as const, lake: false } : given;
  const grid = createPlanGrid(settings.width, settings.height, settings.border);
  const sketch = settings.sketch && sampleSketch(settings.sketch, grid, getStageSeed(settings.seed, 'paint'));
  const planned = planAnchors(settings, rules);
  const laid = sketch ? placeSketchStarts(planned, sketch, rules.castleRadius + rules.farmRadius + START_MARGIN) : planned;
  const wideSea =
    settings.sea === 'wide'
      ? planWideSea({ anchors: laid, isFree: settings.layout === 'free' && laid.imageKind === 'none' && !sketch?.starts.length, margin: rules.castleRadius + rules.farmRadius + START_MARGIN, seed: getStageSeed(settings.seed, 'layout') })
      : undefined;
  const anchors = wideSea ? { ...laid, starts: wideSea.starts } : laid;
  const stageSeed = (stage: GenerationStage) => getStageSeed(settings.seed, stage, options.candidate);
  const graph = planRegions(grid, anchors, stageSeed('regions'), anchors.starts);
  const grown = growRoles(graph, anchors, settings.archetype, anchors.starts, settings.players, stageSeed('roles'), {
    ...options,
    coastEdges: wideSea ? 1 : settings.river === 'none' ? undefined : 2,
    isWideSea: wideSea && ((centre) => wideSea.measure(centre) < WIDE_SEA_INSET),
  });
  const { water, roles: plannedRoles } = planWater(grid, graph, anchors, sketch && hasSketchWater(sketch) ? clearPlanWater(grown) : grown, settings, stageSeed('water'));
  const varied = settings.lake || settings.river !== 'none' ? layRivers({ grid, graph, anchors, roles: plannedRoles, settings, seed: stageSeed('water') }, water) : plannedRoles;
  const sketched = sketch && applySketchWater(grid, graph, varied, water, sketch);
  const watered = sketched ? applySketchRoutes(grid, graph, sketched.roles, sketched.regions, sketch) : varied;
  const baseFarms = planFarms(grid, anchors, graph, watered, rules, settings.players);
  const bankLevels = water.courseLevels.map((levels, course) => (water.tidal.has(course) ? levels.map((level) => Math.max(toLevel(0), level)) : levels));
  const terraceInput = { grid, anchors, graph, farms: baseFarms, castleRadius: rules.castleRadius, farmRadius: rules.farmRadius, layerStep: settings.layerStep, players: settings.players, seed: getStageSeed(settings.seed, 'terrain'), courses: water.courses, courseLevels: bankLevels, lakes: settings.lake ? water.pools : [] };
  const regionLayers = planLayers(graph, watered, settings, stageSeed('layers'));
  const merged = layTerraces({ ...terraceInput, roles: watered, layers: regionLayers });
  const settled = settleMergedRegions(graph, watered, regionLayers, merged);
  const { roles } = settled;
  const lifted = liftPits(graph, roles, settled.layers);
  const { rimRise } = settings.archetype.layers;
  const holdsBase = graph.regions.map((_, region) => roles.roles[region] === 'base');

  merged.merged.forEach((value, at) => value && (holdsBase[graph.labels[at]] = true));
  const layers = rimRise === undefined ? lifted : limitRimRise(graph, roles, lifted, rimRise, holdsBase);
  if (sketched) {
    levelSketchGround(graph, roles, layers, sketched.regions, sketch, merged.merged);
  }
  const cliffEdges = sketch ? raiseSketchCliffs(grid, graph, roles, layers, sketch) : new Set<number>();
  const terraces = layTerraces({ ...terraceInput, roles, layers });
  const rims = planRims(graph, roles, layers, settings, getStageSeed(settings.seed, 'rims'));

  styleSketchCliffs(rims, cliffEdges);
  const farms = sketch ? [...baseFarms, ...listSketchFarms(anchors.starts.slice(0, settings.players), sketch, rules.farmRadius)] : baseFarms;
  const drawnRoutes = sketch ? listSketchRoutes(grid, graph, roles, layers, sketch) : [];
  const routes = planRoutes(grid, anchors, graph, roles, layers, rims, farms, terraces, water.courses, settings, stageSeed('routes'), water.seas, drawnRoutes);
  const plan = { settings, rules, grid, anchors, graph, roles, water, layers, farms, terraces, rims, routes };

  const crossings = planCrossings(plan, stageSeed('water'));
  const sites = sketch && hasSketchSites(sketch) ? placeSketchSites({ ...plan, crossings }, sketch) : planSites({ ...plan, crossings });

  return { ...plan, crossings, sites, sketch };
};
