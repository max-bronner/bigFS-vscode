import { CELL_SIZE } from '../../../formats/map/mapGround';
import { l10n } from '../../../core/l10n';
import type { RegionRole, RimStyle } from '../archetypes/archetypeTypes';
import { createImages, toPlainAnchors, type ImageKind, type LayoutAnchors, type WorldPoint } from '../layoutAnchors';
import { getFractalNoise } from '../noise';
import type { FarmZone } from '../farmZones';
import type { RolePlan } from '../plan/growRoles';
import type { LayerPlan } from '../plan/planLayers';
import type { Place } from '../plan/planLayoutGraph';
import { measureChamfer, type PlanGrid } from '../plan/planGrid';
import { getEdgeKey, type RegionGraph } from '../plan/planRegions';
import type { RimPlan } from '../plan/planRims';
import { SITE_RADIUS, measureSiteRoom, type SiteInput } from '../plan/planSites';
import { toLevel, type WaterPlan } from '../plan/planWater';
import { STATION_STEP, toStations } from '../plan/planWaterCourses';
import type { SketchMarker, SketchSymmetry } from './layoutSketch';
import type { SketchPoint } from './sketchGeometry';
import { SKETCH_GROUNDS, type SketchGrid, type SketchGround } from './sketchRaster';

export interface SketchMasks {
  ground: Uint8Array;
  cliffs: Uint8Array;
  forests: Uint8Array;
  biomes: Uint8Array;
  biomeIds: string[];
  starts: WorldPoint[];
  rivers: { points: WorldPoint[]; halfWidth: number }[];
  paths: WorldPoint[][];
  markers: { marker: Exclude<SketchMarker, 'start'>; point: WorldPoint }[];
  symmetry: SketchSymmetry;
  notes: string[];
}

const BIOME_WANDER = 260;
const BIOME_FRAY = 90;

const REGION_SHARE = 0.3;

const RIVER_EDGE_SHARE = 0.03;

const OFF_MAP = 20;

const RIVER_HALF_WIDTHS: [number, number] = [50, 160];

const START_WATER_GAP = 300;

const LEAST_CLIFF_SAMPLES = 3;

const PATH_STEP = 40;

const SITE_SEARCH = 350;

const SITE_ROOM = 160;
const LEAST_SITE_ROOM = 40;

const SYMMETRY_IMAGES: Readonly<Record<SketchSymmetry, [ImageKind, number]>> = {
  none: ['none', 1],
  mirrorX: ['mirrorX', 1],
  mirrorY: ['mirrorY', 1],
  rotate2: ['rotation', 2],
  rotate3: ['rotation', 3],
  rotate4: ['rotation', 4],
};

const code = (ground: SketchGround) => SKETCH_GROUNDS.indexOf(ground);

const toCell = (grid: SketchGrid, size: [number, number], [x, y]: WorldPoint): number => {
  const column = Math.min(grid.columns - 1, Math.max(0, Math.floor((x / size[0]) * grid.columns)));
  const row = Math.min(grid.rows - 1, Math.max(0, Math.floor((1 - y / size[1]) * grid.rows)));

  return row * grid.columns + column;
};

const resampleLine = (points: readonly WorldPoint[]): WorldPoint[] => {
  const result: WorldPoint[] = [points[0]];
  let carried = 0;

  for (let at = 1; at < points.length; at++) {
    const [a, b] = [points[at - 1], points[at]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let along = STATION_STEP - carried;

    for (; along <= length; along += STATION_STEP) {
      result.push([a[0] + ((b[0] - a[0]) * along) / length, a[1] + ((b[1] - a[1]) * along) / length]);
    }
    carried = length - (along - STATION_STEP);
  }
  const last = points[points.length - 1];

  if (Math.hypot(last[0] - result[result.length - 1][0], last[1] - result[result.length - 1][1]) > STATION_STEP / 2) {
    result.push(last);
  }
  return result;
};

export const listSketchRivers = (grid: SketchGrid, size: [number, number], border: number): { points: WorldPoint[]; halfWidth: number }[] => {
  const outside = border * CELL_SIZE + OFF_MAP;
  const toEdge = ([u, v]: SketchPoint) => Math.min(u, v, 1 - u, 1 - v);
  const runOut = ([x, y]: WorldPoint): WorldPoint => {
    const distances = [x, y, size[0] - x, size[1] - y];
    const side = distances.indexOf(Math.min(...distances));

    return [[-outside, y], [x, -outside], [size[0] + outside, y], [x, size[1] + outside]][side] as WorldPoint;
  };

  return grid.lines
    .filter(({ line, points }) => line === 'river' && points.length >= 2)
    .map(({ points: drawn, width }) => {
      const shares = toEdge(drawn[drawn.length - 1]) < toEdge(drawn[0]) ? [...drawn].reverse() : drawn;
      let points = shares.map(([u, v]): WorldPoint => [u * size[0], (1 - v) * size[1]]);

      if (toEdge(shares[0]) <= RIVER_EDGE_SHARE) {
        points = [runOut(points[0]), ...points];
      }
      if (toEdge(shares[shares.length - 1]) <= RIVER_EDGE_SHARE) {
        points = [...points, runOut(points[points.length - 1])];
      }
      const halfWidth = Math.min(RIVER_HALF_WIDTHS[1], Math.max(RIVER_HALF_WIDTHS[0], (width * Math.max(...size)) / 2));

      return { points: resampleLine(points), halfWidth };
    });
};

export const sampleSketch = (grid: SketchGrid, plan: PlanGrid, seed: number): SketchMasks => {
  const size: [number, number] = [(plan.width - 2 * plan.border) * CELL_SIZE, (plan.height - 2 * plan.border) * CELL_SIZE];
  const count = plan.width * plan.height;
  const toWorld = ([u, v]: SketchPoint): WorldPoint => [u * size[0], (1 - v) * size[1]];
  const masks: SketchMasks = {
    ground: new Uint8Array(count),
    cliffs: new Uint8Array(count),
    forests: new Uint8Array(count),
    biomes: new Uint8Array(count),
    biomeIds: [...grid.biomeIds],
    starts: grid.starts.map(toWorld),
    rivers: listSketchRivers(grid, size, plan.border),
    paths: grid.lines.filter(({ line }) => line === 'path').map(({ points }) => points.map(toWorld)),
    markers: grid.markers.map(({ marker, point }) => ({ marker, point: toWorld(point) })),
    symmetry: grid.symmetry,
    notes: [],
  };
  const hasBiomes = grid.biomes.some(Boolean);

  for (let row = 0; row < plan.height; row++) {
    for (let column = 0; column < plan.width; column++) {
      const at = row * plan.width + column;
      const point = plan.toWorld(column, row);
      const cell = toCell(grid, size, point);

      masks.ground[at] = grid.ground[cell];
      masks.cliffs[at] = grid.cliffs[cell];
      masks.forests[at] = grid.forests[cell];
      if (hasBiomes) {
        const [x, y] = point;
        const wander = (salt: number) => (getFractalNoise(x, y, 900, seed ^ salt, 3) - 0.5) * 2 * BIOME_WANDER + (getFractalNoise(x, y, 160, seed ^ (salt * 7), 2) - 0.5) * 2 * BIOME_FRAY;

        masks.biomes[at] = grid.biomes[toCell(grid, size, [x + wander(0x51a7), y + wander(0x2e93)])];
      }
    }
  }
  return masks;
};

const SYMMETRY_TOLERANCE = 2 * CELL_SIZE;

export const placeSketchStarts = (anchors: LayoutAnchors, masks: SketchMasks, margin: number): LayoutAnchors => {
  if (!masks.starts.length) {
    return anchors;
  }
  const [width, height] = anchors.size;
  const starts = masks.starts.map(([x, y], at): WorldPoint => {
    const kept: WorldPoint = [Math.round(Math.min(Math.max(x, margin), width - margin)), Math.round(Math.min(Math.max(y, margin), height - margin))];

    if (Math.hypot(kept[0] - x, kept[1] - y) > 2 * CELL_SIZE) {
      masks.notes.push(l10n.t('start {0} moved {1} cells in from the edge, for its castle and farms', at + 1, Math.round(Math.hypot(kept[0] - x, kept[1] - y) / CELL_SIZE)));
    }
    return kept;
  });

  starts.forEach(([x, y], at) =>
    starts.slice(0, at).forEach(([ox, oy], other) => {
      if (Math.hypot(x - ox, y - oy) < margin) {
        masks.notes.push(l10n.t('starts {0} and {1} stand too close for both their farms', other + 1, at + 1));
      }
    }),
  );
  const plain = { ...toPlainAnchors(anchors), starts };
  const [kind, turns] = SYMMETRY_IMAGES[masks.symmetry];

  if (kind === 'none' || starts.length < 2) {
    return plain;
  }
  const centre: WorldPoint = [width / 2, height / 2];
  const images = createImages(kind, turns, centre, [width / 2, height / 2], starts[0]);
  const isFollowed = starts.every((start) => images.getImages(...start).every(([ix, iy]) => starts.some(([x, y]) => Math.hypot(ix - x, iy - y) <= SYMMETRY_TOLERANCE)));

  if (!isFollowed) {
    masks.notes.push(l10n.t('the starts do not follow the sketch\'s symmetry, so the map is not symmetric'));
    return plain;
  }
  return { ...plain, imageKind: kind, imageCentre: centre, ...images };
};

const countRegionGround = (graph: RegionGraph, masks: SketchMasks): Uint32Array[] => {
  const counts = graph.regions.map(() => new Uint32Array(SKETCH_GROUNDS.length));

  graph.labels.forEach((region, at) => region >= 0 && counts[region] && counts[region][masks.ground[at]]++);
  return counts;
};

const listRegionAreas = (graph: RegionGraph, masks: SketchMasks): number[] =>
  countRegionGround(graph, masks).map((counts) => {
    const total = counts.reduce((sum, value) => sum + value, 0);
    let best = 1;

    for (let each = 2; each < counts.length; each++) {
      best = counts[each] > counts[best] ? each : best;
    }
    return total && counts[best] >= REGION_SHARE * total ? best : 0;
  });

export interface SketchRegions {
  areas: number[];
  channels: Set<number>;
}

const regionAt = (grid: PlanGrid, graph: RegionGraph, [x, y]: WorldPoint): number => {
  const [column, row] = grid.toSample(x, y);
  const at = Math.min(grid.height - 1, Math.max(0, Math.round(row))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.round(column)));

  return graph.labels[at];
};

export const applySketchWater = (grid: PlanGrid, graph: RegionGraph, roles: RolePlan, water: WaterPlan, masks: SketchMasks): { roles: RolePlan; regions: SketchRegions } => {
  const areas = listRegionAreas(graph, masks);
  const nextRoles: RegionRole[] = [...roles.roles];
  const owners = [...roles.owners];
  const starts = new Set(roles.startRegions);
  const channels = new Set<number>();
  const set = (region: number, role: RegionRole) => {
    if (starts.has(region)) {
      const start = roles.startRegions.indexOf(region) + 1;

      masks.notes.push(role === 'wild' ? l10n.t('start {0} stands on drawn mountains; its base kept', start) : l10n.t('start {0} stands on drawn water; its base kept', start));
      return;
    }
    nextRoles[region] = role;
    owners[region] = -1;
  };

  for (const { points } of masks.rivers) {
    points.forEach((point) => {
      const region = regionAt(grid, graph, point);

      if (region >= 0 && grid.getEdgeDistance(...point) >= 0 && !starts.has(region)) {
        channels.add(region);
      }
    });
  }
  areas.forEach((area, region) => {
    if (area === code('water') || channels.has(region)) {
      set(region, 'water');
    } else if (area === code('mountains')) {
      set(region, 'wild');
    } else if ((area === code('high') || area === code('low')) && (nextRoles[region] === 'water' || nextRoles[region] === 'wild')) {
      set(region, 'open');
    }
  });
  const laid = new Set(water.lakes.flatMap((lake) => lake.regions));
  const seen = new Set<number>();

  areas.forEach((area, first) => {
    if (area !== code('water') || nextRoles[first] !== 'water' || seen.has(first) || laid.has(first)) {
      return;
    }
    const body = [first];

    seen.add(first);
    for (let at = 0; at < body.length; at++) {
      for (const next of graph.regions[body[at]].neighbours) {
        if (!seen.has(next) && !laid.has(next) && areas[next] === code('water') && nextRoles[next] === 'water') {
          seen.add(next);
          body.push(next);
        }
      }
    }
    water.lakes.push({ regions: body, level: toLevel(0) });
  });
  if (masks.ground.includes(code('water')) && !areas.includes(code('water'))) {
    masks.notes.push(l10n.t('water drawn too thin to hold a region: draw it wider'));
  }
  if (masks.ground.includes(code('mountains')) && !areas.includes(code('mountains'))) {
    masks.notes.push(l10n.t('mountains drawn too thin to hold a region: draw them wider'));
  }
  masks.rivers.forEach(({ points }, river) =>
    roles.starts.forEach(([x, y], start) => {
      if (points.some(([px, py]) => Math.hypot(px - x, py - y) < START_WATER_GAP)) {
        masks.notes.push(l10n.t('river {0} runs through start {1}\'s castle ground', river + 1, start + 1));
      }
    }),
  );
  for (const { points, halfWidth } of masks.rivers) {
    const stations = toStations(points, () => halfWidth);

    water.armOrbits.push([water.courses.length]);
    water.courses.push({ kind: 'river', stations, endsInLake: false });
    water.courseLevels.push(stations.map(() => toLevel(0)));
  }
  return { roles: { ...roles, roles: nextRoles, owners }, regions: { areas, channels } };
};

export const hasSketchWater = (masks: SketchMasks): boolean => masks.rivers.length > 0 || masks.ground.includes(code('water'));

export const clearPlanWater = (roles: RolePlan): RolePlan => ({ ...roles, roles: roles.roles.map((role) => (role === 'water' ? 'open' : role)) });

const countMarkers = (masks: SketchMasks, at: number): number => masks.markers.slice(0, at + 1).filter(({ marker }) => marker === masks.markers[at].marker).length;

const SITE_NAMES: Readonly<Record<SketchSite, string>> = { outpost: l10n.t('outpost'), signalFire: l10n.t('signal fire'), inn: l10n.t('inn'), lair: l10n.t('lair') };

type SketchSite = 'outpost' | 'signalFire' | 'inn' | 'lair';

export const isSketchSite = (marker: SketchMarker): marker is SketchSite => marker === 'outpost' || marker === 'signalFire' || marker === 'inn' || marker === 'lair';

const listLineRegions = (grid: PlanGrid, graph: RegionGraph, line: readonly WorldPoint[]): number[] => {
  const regions: number[] = [];

  line.forEach((point, at) => {
    const next = line[at + 1] ?? point;
    const steps = Math.max(1, Math.ceil(Math.hypot(next[0] - point[0], next[1] - point[1]) / PATH_STEP));

    for (let step = 0; step < steps; step++) {
      const region = regionAt(grid, graph, [point[0] + ((next[0] - point[0]) * step) / steps, point[1] + ((next[1] - point[1]) * step) / steps]);

      if (region >= 0 && region !== regions[regions.length - 1]) {
        regions.push(region);
      }
    }
  });
  return regions;
};

export const applySketchRoutes = (grid: PlanGrid, graph: RegionGraph, roles: RolePlan, regions: SketchRegions, masks: SketchMasks): RolePlan => {
  const nextRoles: RegionRole[] = [...roles.roles];
  const owners = [...roles.owners];
  const starts = new Set(roles.startRegions);
  const pathRegions = new Set(masks.paths.flatMap((line) => listLineRegions(grid, graph, line)));
  const open = (region: number) => {
    if (region >= 0 && (nextRoles[region] === 'wild' || (nextRoles[region] === 'water' && !regions.channels.has(region) && regions.areas[region] !== code('water')))) {
      nextRoles[region] = 'open';
      owners[region] = -1;
    }
  };

  pathRegions.forEach(open);
  masks.markers.filter(({ marker }) => marker !== 'harbour').forEach(({ point }) => open(regionAt(grid, graph, point)));
  masks.paths.forEach((line, path) => {
    if (listLineRegions(grid, graph, line).some((region) => regions.areas[region] === code('water') && !starts.has(region))) {
      masks.notes.push(l10n.t('path {0} crosses drawn water, which it cannot ford', path + 1));
    }
  });
  masks.markers.forEach(({ marker, point }, at) => {
    if (marker !== 'choke') {
      return;
    }
    const region = regionAt(grid, graph, point);

    if (region < 0) {
      return;
    }
    if (!pathRegions.has(region)) {
      masks.notes.push(l10n.t('choke {0} stands on no path: the ground round it narrows all the same', countMarkers(masks, at)));
    }
    for (const next of graph.regions[region].neighbours) {
      if (!pathRegions.has(next) && !starts.has(next) && nextRoles[next] !== 'water' && nextRoles[next] !== 'base') {
        nextRoles[next] = 'wild';
        owners[next] = -1;
      }
    }
  });
  return { ...roles, roles: nextRoles, owners };
};

export const listSketchRoutes = (grid: PlanGrid, graph: RegionGraph, roles: RolePlan, layers: LayerPlan, masks: SketchMasks): number[][] => {
  const routes: number[][] = [];
  const isWalkable = (region: number) => roles.roles[region] !== 'wild' && roles.roles[region] !== 'water';

  for (const line of masks.paths) {
    let route: number[] = [];

    for (const region of listLineRegions(grid, graph, line)) {
      if (route.length && !graph.regions[route[route.length - 1]].neighbours.includes(region)) {
        routes.push(route);
        route = [];
      }
      route.push(region);
    }
    routes.push(route);
  }
  masks.markers.forEach(({ marker, point }, at) => {
    if (marker !== 'ramp') {
      return;
    }
    const region = regionAt(grid, graph, point);
    const pairs = region < 0 ? [] : [region, ...graph.regions[region].neighbours].flatMap((a) => graph.regions[a].neighbours.filter((b) => a < b).map((b) => [a, b]));
    const [best] = pairs
      .filter(([a, b]) => isWalkable(a) && isWalkable(b) && layers.layers[a] !== layers.layers[b])
      .map(([a, b]) => {
        const [ca, cb] = [graph.regions[a].centre, graph.regions[b].centre];

        return { pair: [a, b], distance: Math.hypot((ca[0] + cb[0]) / 2 - point[0], (ca[1] + cb[1]) / 2 - point[1]) };
      })
      .sort((a, b) => a.distance - b.distance);

    if (best) {
      routes.push(best.pair);
    } else {
      masks.notes.push(l10n.t('ramp {0} stands by no edge between two layers: draw it on a high ground\'s edge', countMarkers(masks, at)));
    }
  });
  return routes.filter((route) => route.length >= 2);
};

export const hasSketchSites = (masks: SketchMasks): boolean => masks.markers.some(({ marker }) => isSketchSite(marker));

export const placeSketchSites = (input: SiteInput, masks: SketchMasks): Place[] => {
  const { grid } = input;
  const room = measureSiteRoom(input);
  const sites: Place[] = [];

  masks.markers.forEach(({ marker, point }, at) => {
    if (!isSketchSite(marker)) {
      return;
    }
    let best: { score: number; sample: number } | undefined;

    for (const reach of [SITE_SEARCH, 2 * SITE_SEARCH]) {
      for (const sample of best ? [] : listSamplesNear(grid, point, reach)) {
        const [x, y] = grid.toWorld(sample % grid.width, Math.floor(sample / grid.width));
        const score = Math.min(room[sample], SITE_ROOM) - 0.4 * Math.hypot(x - point[0], y - point[1]);

        if (room[sample] >= LEAST_SITE_ROOM && (!best || score > best.score)) {
          best = { score, sample };
        }
      }
    }
    if (!best) {
      masks.notes.push(l10n.t('{0} {1} has no flat ground near it for its building', SITE_NAMES[marker], countMarkers(masks, at)));
      return;
    }
    sites.push({ kind: marker === 'lair' ? 'creep' : 'centre', point: grid.toWorld(best.sample % grid.width, Math.floor(best.sample / grid.width)), radius: SITE_RADIUS, owner: -1, marker });
  });
  return sites;
};

const listSamplesNear = (grid: PlanGrid, [x, y]: WorldPoint, distance: number): number[] => {
  const [column, row] = grid.toSample(x, y);
  const reach = distance / CELL_SIZE;
  const samples: number[] = [];

  for (let each = Math.max(0, Math.floor(row - reach)); each <= Math.min(grid.height - 1, Math.ceil(row + reach)); each++) {
    for (let other = Math.max(0, Math.floor(column - reach)); other <= Math.min(grid.width - 1, Math.ceil(column + reach)); other++) {
      if (Math.hypot(other - column, each - row) <= reach) {
        samples.push(each * grid.width + other);
      }
    }
  }
  return samples;
};

export const listSketchFarms = (starts: readonly WorldPoint[], masks: SketchMasks, farmRadius: number): FarmZone[] =>
  starts.length
    ? masks.markers
        .filter(({ marker }) => marker === 'farm')
        .map(({ point }) => {
          const distances = starts.map(([x, y]) => Math.hypot(x - point[0], y - point[1]));

          return { start: distances.indexOf(Math.min(...distances)), centre: point, radius: farmRadius };
        })
    : [];

const HELD_SHARE = 0.3;

export const levelSketchGround = (graph: RegionGraph, roles: RolePlan, layers: LayerPlan, regions: SketchRegions, masks: SketchMasks, merged: Uint8Array): void => {
  const top = layers.heights.length - 1;
  const [high, low] = [code('high'), code('low')];
  const isDrawn = (ground: number) => regions.areas.includes(ground);

  for (const [ground, note] of [
    [high, l10n.t('high ground drawn too thin to hold a region: draw it wider')],
    [low, l10n.t('low ground drawn too thin to hold a region: draw it wider')],
  ] as const) {
    if (!isDrawn(ground) && masks.ground.includes(ground)) {
      masks.notes.push(note);
    }
  }
  if (!isDrawn(high) && !isDrawn(low)) {
    return;
  }
  if (top < 1) {
    masks.notes.push(l10n.t('high and low ground need two layers or more'));
    return;
  }
  const mergedSamples = new Uint32Array(graph.regions.length);

  merged.forEach((value, at) => value && graph.labels[at] >= 0 && mergedSamples[graph.labels[at]]++);
  let held = 0;

  regions.areas.forEach((area, region) => {
    if (area !== high && area !== low) {
      return;
    }
    if (roles.roles[region] === 'base' || mergedSamples[region] > HELD_SHARE * graph.regions[region].samples) {
      held++;
    } else {
      layers.layers[region] = area === high ? top : 0;
    }
  });
  if (held) {
    masks.notes.push(l10n.t('high or low ground on a base\'s ground keeps the base\'s layer'));
  }
};

const listCliffEdges = (grid: PlanGrid, graph: RegionGraph, masks: SketchMasks): Map<number, [number, number]> => {
  const counts = new Map<number, number>();
  const pairs = new Map<number, [number, number]>();
  const { width, height } = grid;

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const at = row * width + column;

      if (!masks.cliffs[at]) {
        continue;
      }
      const region = graph.labels[at];

      for (const next of [column + 1 < width ? at + 1 : -1, row + 1 < height ? at + width : -1]) {
        const other = next >= 0 ? graph.labels[next] : region;

        if (other !== region && other >= 0 && region >= 0) {
          const key = getEdgeKey(region, other);

          counts.set(key, (counts.get(key) ?? 0) + 1);
          pairs.set(key, [Math.min(region, other), Math.max(region, other)]);
        }
      }
    }
  }
  return new Map([...pairs].filter(([key]) => (counts.get(key) ?? 0) >= LEAST_CLIFF_SAMPLES));
};

export const raiseSketchCliffs = (grid: PlanGrid, graph: RegionGraph, roles: RolePlan, layers: LayerPlan, masks: SketchMasks): Set<number> => {
  const edges = listCliffEdges(grid, graph, masks);
  const top = layers.heights.length - 1;
  const hills = countRegionGround(graph, masks).map((counts) => counts[code('high')]);
  const toStart = (region: number) => Math.min(Infinity, ...roles.starts.map(([x, y]) => Math.hypot(graph.regions[region].centre[0] - x, graph.regions[region].centre[1] - y)));
  const isWalkable = (region: number) => roles.roles[region] !== 'wild' && roles.roles[region] !== 'water';

  if (!masks.cliffs.includes(1)) {
    return new Set();
  }
  if (top < 1) {
    masks.notes.push(l10n.t('cliffs need two layers or more'));
    return new Set();
  }
  for (const [a, b] of edges.values()) {
    if (!isWalkable(a) || !isWalkable(b) || layers.layers[a] !== layers.layers[b]) {
      continue;
    }
    const [high, low] = hills[a] !== hills[b] ? (hills[a] > hills[b] ? [a, b] : [b, a]) : toStart(a) >= toStart(b) ? [a, b] : [b, a];

    if (layers.layers[high] < top) {
      layers.layers[high]++;
    } else {
      layers.layers[low]--;
    }
  }
  if (!edges.size) {
    masks.notes.push(l10n.t('cliff lines run along no edge between regions: draw them longer'));
  }
  return new Set(edges.keys());
};

export const styleSketchCliffs = (rims: RimPlan, edges: ReadonlySet<number>): void => {
  const style: RimStyle = 'cliff';

  for (const key of edges) {
    const rim = rims.byEdge.get(key);

    if (!rim || rim.style === style) {
      continue;
    }
    rims.lengths[rim.style] = Math.max(0, (rims.lengths[rim.style] ?? 0) - rim.length);
    rims.lengths[style] = (rims.lengths[style] ?? 0) + rim.length;
    rim.style = style;
  }
  if (edges.size && !rims.styles.includes(style)) {
    rims.styles.push(style);
  }
};

const LAKE_INSET = 2;

export const floodSketchLakes = (
  plan: { grid: PlanGrid; graph: RegionGraph; roles: RolePlan; terraces: { merged: Uint8Array; wild: Uint8Array }; sketch?: SketchMasks },
  lakes: { wet: Uint8Array; levels: Int8Array },
): void => {
  const { grid, graph, roles, terraces, sketch } = plan;
  const water = code('water');

  if (!sketch?.ground.includes(water)) {
    return;
  }
  const drawn = Uint8Array.from(sketch.ground, (ground) => (ground === water ? 1 : 0));
  const fromShore = measureChamfer(drawn, grid.width, grid.height, 0);

  drawn.forEach((value, at) => {
    if (value && fromShore[at] > LAKE_INSET && roles.roles[graph.labels[at]] === 'water' && !terraces.merged[at] && !terraces.wild[at]) {
      lakes.wet[at] = 1;
      lakes.levels[at] = toLevel(0);
    }
  });
};
