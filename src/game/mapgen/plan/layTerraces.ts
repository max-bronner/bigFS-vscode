import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { FarmZone } from '../farmZones';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { getValueNoise } from '../noise';
import { measureChamfer, type PlanGrid } from './planGrid';
import { NATURAL_SHARES, sampleNaturalField } from './naturalFields';
import type { RolePlan } from './growRoles';
import type { LayerPlan } from './planLayers';
import type { RegionGraph } from './planRegions';
import { toLevel } from './planWater';
import type { WaterCourse } from './planWaterCourses';
import { forEachInDisc } from './planTerraces';

export const PAD_MARGIN = 40;

export const SLOPE_BAND_GRADIENT = 0.28;

const FARM_MARGIN = 30;

const ROOM_SHARE = 0.97;

const RIVER_BANKS = 190;
const GORGE_BANKS = 110;

const LAKE_WANDER = 260;
const LAKE_WANDER_SCALE = 330;

const ROOM_WANDER = 220;
const ROOM_WANDER_SCALE = 700;

const SIDE_GAP = 160;

const CLOSING = 170;

const WANDER = 70;

const WANDER_SCALE = 260;

export interface TerraceGrid {
  layers: Uint8Array;
  wild: Uint8Array;
  merged: Uint8Array;
}

export interface TerraceInput {
  grid: PlanGrid;
  anchors: LayoutAnchors;
  graph: RegionGraph;
  roles: RolePlan;
  layers: LayerPlan;
  farms: readonly FarmZone[];
  castleRadius: number;
  farmRadius: number;
  layerStep: number;
  players: number;
  seed: number;
  courses?: readonly WaterCourse[];
  courseLevels?: readonly (readonly number[])[];
  lakes?: readonly { centre: WorldPoint; radius: number }[];
}

export const getPadRadius = (castleRadius: number, layerStep: number): number => castleRadius + PAD_MARGIN + layerStep / SLOPE_BAND_GRADIENT / 2;

export const getRoomRadius = (castleRadius: number, farmRadius: number): number => (castleRadius + 2 * farmRadius) * ROOM_SHARE;

export const layTerraces = (input: TerraceInput): TerraceGrid => {
  const { grid, graph, roles, layers: plan, farms } = input;
  const { width, height } = grid;
  const layers = Uint8Array.from(graph.labels, (label) => plan.layers[label]);
  const wild = Uint8Array.from(graph.labels, (label) => (roles.roles[label] === 'wild' ? 1 : 0));
  const merged = new Uint8Array(width * height);
  const banks = new Uint8Array(width * height);
  const room = getRoomRadius(input.castleRadius, input.farmRadius);
  const isInRoom = (sample: number) => {
    const [x, y] = grid.toWorld(sample % width, Math.floor(sample / width));

    return (input.players > 0 && roles.starts.some(([sx, sy]) => Math.hypot(x - sx, y - sy) < room)) || farms.some((farm) => Math.hypot(x - farm.centre[0], y - farm.centre[1]) < farm.radius + FARM_MARGIN);
  };

  const lowerBanks = (centre: WorldPoint, radius: number, isBank: (sample: number, distance: number) => boolean = () => true) =>
    forEachInDisc(grid, centre, radius, (sample, distance) => {
      if (isBank(sample, distance) && !wild[sample] && !isInRoom(sample)) {
        banks[sample] = 1;
        layers[sample] = 0;
      }
    });

  (input.courses ?? []).forEach((course, index) => {
    course.stations.forEach(({ point, halfWidth }, at) => {
      if (input.courseLevels?.[index][at] === toLevel(0)) {
        lowerBanks(point, halfWidth + (course.form === 'gorge' ? GORGE_BANKS : RIVER_BANKS));
      }
    });
  });
  (input.lakes ?? []).forEach(({ centre, radius }) => {
    const least = radius + RIVER_BANKS * 0.7;

    lowerBanks(centre, least + LAKE_WANDER, (sample, distance) => distance < least + LAKE_WANDER * getValueNoise(...grid.toWorld(sample % width, Math.floor(sample / width)), LAKE_WANDER_SCALE, input.seed ^ 0x1a6e));
  });

  if (input.players < 1) {
    return { layers, wild, merged };
  }
  const wander = sampleNaturalField(grid, input.anchors, { scale: WANDER_SCALE, seed: input.seed ^ 0x4f2b, octaves: 2 }, NATURAL_SHARES.terraces);
  const reachNoise = sampleNaturalField(grid, input.anchors, { scale: ROOM_WANDER_SCALE, seed: input.seed ^ 0x3c77, octaves: 2 }, NATURAL_SHARES.terraces);
  const padRadius = getPadRadius(input.castleRadius, input.layerStep);
  const reach = (CLOSING + WANDER + ROOM_WANDER) / CELL_SIZE + 3;

  roles.starts.forEach((start, player) => {
    const [sc, sr] = grid.toSample(...start);
    const startLayer = layers[Math.round(sr) * width + Math.round(sc)];
    const discs = [
      { centre: start, radius: padRadius },
      { centre: start, radius: getRoomRadius(input.castleRadius, input.farmRadius) },
      ...farms.filter((farm) => farm.start === player).map((farm) => ({ centre: farm.centre, radius: farm.radius + FARM_MARGIN })),
    ];
    const columns = discs.flatMap(({ centre, radius }) => [grid.toSample(...centre)[0] - radius / CELL_SIZE, grid.toSample(...centre)[0] + radius / CELL_SIZE]);
    const rows = discs.flatMap(({ centre, radius }) => [grid.toSample(...centre)[1] - radius / CELL_SIZE, grid.toSample(...centre)[1] + radius / CELL_SIZE]);
    const left = Math.max(0, Math.floor(Math.min(...columns) - reach));
    const right = Math.min(width - 1, Math.ceil(Math.max(...columns) + reach));
    const top = Math.max(0, Math.floor(Math.min(...rows) - reach));
    const bottom = Math.min(height - 1, Math.ceil(Math.max(...rows) + reach));
    const boxWidth = right - left + 1;
    const boxHeight = bottom - top + 1;
    const isOwnGround = (at: number) => {
      const label = graph.labels[at];
      const [x, y] = grid.toWorld(at % width, Math.floor(at / width));
      const own = Math.hypot(x - start[0], y - start[1]);
      const role = roles.roles[label];

      return (
        !banks[at] &&
        roles.starts.every((other, each) => each === player || Math.hypot(x - other[0], y - other[1]) >= own + SIDE_GAP) &&
        ((role !== 'water' && role !== 'contested') || own <= padRadius + CLOSING / 2) &&
        !(role === 'base' && roles.owners[label] !== player)
      );
    };
    const shape = new Uint8Array(boxWidth * boxHeight);

    for (let row = 0; row < boxHeight; row++) {
      for (let column = 0; column < boxWidth; column++) {
        const at = (row + top) * width + column + left;
        const [x, y] = grid.toWorld(column + left, row + top);
        const label = graph.labels[at];
        const isDisc = discs.some(({ centre, radius }, index) => Math.hypot(x - centre[0], y - centre[1]) <= radius + (index === 1 ? ROOM_WANDER * reachNoise[at] : 0));
        const isOwnBase = roles.roles[label] === 'base' && roles.owners[label] === player && layers[at] === startLayer;

        shape[row * boxWidth + column] = (isDisc && isOwnGround(at)) || isOwnBase ? 1 : 0;
      }
    }
    const outside = measureChamfer(shape, boxWidth, boxHeight, 1);
    const dilated = Uint8Array.from(outside, (distance) => (distance * CELL_SIZE <= CLOSING ? 1 : 0));
    const inside = measureChamfer(dilated, boxWidth, boxHeight, 0);

    for (let row = 0; row < boxHeight; row++) {
      for (let column = 0; column < boxWidth; column++) {
        const at = (row + top) * width + column + left;
        const local = row * boxWidth + column;

        if ((shape[local] || inside[local] * CELL_SIZE > CLOSING - WANDER * wander[at]) && isOwnGround(at)) {
          layers[at] = startLayer;
          wild[at] = 0;
          merged[at] = 1;
        }
      }
    }
  });
  return { layers, wild, merged };
};

const ABSORBED_SHARE = 0.3;
const WILD_SHARE = 0.05;

const EDGE_RING = 380;

export const settleMergedRegions = (graph: RegionGraph, roles: RolePlan, layers: LayerPlan, terraces: TerraceGrid): { roles: RolePlan; layers: LayerPlan } => {
  const merged = new Float64Array(graph.regions.length);
  const raised = new Int32Array(graph.regions.length).fill(-1);

  graph.labels.forEach((label, at) => {
    if (terraces.merged[at]) {
      merged[label]++;
      raised[label] = Math.max(raised[label], terraces.layers[at]);
    }
  });
  const next = [...layers.layers];
  const nextRoles = [...roles.roles];

  graph.images.forEach((images, region) => {
    const orbit = [...new Set(images)];

    if (Math.min(...orbit) !== region) {
      return;
    }
    const share = orbit.reduce((sum, image) => sum + merged[image] / Math.max(1, graph.regions[image].samples), 0) / orbit.length;
    const edge = Math.min(...orbit.map((image) => roles.sectors[image].edge));
    const layer = Math.max(...orbit.map((image) => raised[image]));

    for (const image of orbit) {
      if (share >= ABSORBED_SHARE && layer >= 0 && !['water', 'wild', 'contested'].includes(roles.roles[region])) {
        next[image] = layer;
      } else if (share >= WILD_SHARE && edge < EDGE_RING && ['open', 'flank', 'highland'].includes(roles.roles[region])) {
        nextRoles[image] = 'wild';
      }
    }
  });
  return { roles: { ...roles, roles: nextRoles }, layers: { heights: layers.heights, layers: next } };
};
