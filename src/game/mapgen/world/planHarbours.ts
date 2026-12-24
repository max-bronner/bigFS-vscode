import { isInsidePolygon } from '../../../formats/map/mapGround';
import { findStandingCell } from '../../../formats/map/mapCheck';
import { l10n } from '../../../core/l10n';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';
import { measureChamfer } from '../plan/planGrid';
import { forEachInDisc } from '../plan/planTerraces';
import { hasSketchSites } from '../sketch/sketchPlan';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { measureWalks, toWalkNode } from '../terrain/validateTerrain';
import { CAPTURE_OWNER } from './objectSets';
import { KEPT_BRIDGE, KEPT_FARM, KEPT_FORD, KEPT_PAD, KEPT_RAMP, KEPT_SITE, type PlacementGround } from './placementGround';
import type { CaptureInput } from './planCaptures';

export const HARBOUR_FOOTPRINT = { back: -97, front: 63, side: 45 } as const;

export const SHIP_DEPTH = 6;

export const OCEAN_SHARE = 0.25;

const OPEN_WATER_REACH = 15;
const FIGHT_WATER = 15_000;

const SHIP_ROOM = 3;

const DRAWN_WATER = 5000;

const HARBOUR_TO_OPEN = 45;

const BERTH: readonly (readonly [number, number])[] = [[140, 0], [140, 25], [140, -25], [200, 0], [250, 0]];

const WET_SHARE: readonly [number, number] = [0.5, 0.9];
const ORIGIN_DEPTH: readonly [number, number] = [-6, 16];

const BACK_RISE = 35;

const PILE_DEPTH = 5;

const FLAG_DISTANCES = [110, 135, 160, 185, 210, 240, 270, 300] as const;

const FLAG_ROOM = 25;
const OTHER_BUILDING_GAP = 230;

const HARBOUR_START_GAP = 600;
const HARBOUR_GAP = 700;
const HARBOUR_SITE_GAP = 350;

const HARBOUR_DISTANCE = 1000;
const HARBOUR_REACH = 2400;

const SHORE_WINDOW = 12;

const DRAWN_HARBOUR_REACH = 800;
const IMAGE_REACH = 300;

const HARBOUR_CLEARING = 170;
const FLAG_CLEARING = 50;

export interface ShipWater {
  surfaces: Float32Array;
  toSail: Float32Array;
  toOpen: Float32Array;
  open: number;
  share: number;
}

interface HarbourSpot {
  point: WorldPoint;
  angle: number;
  z: number;
  flag: WorldPoint;
  cost: number;
}

const listJoined = (isTaken: (cell: number) => boolean, width: number, count: number): number[][] => {
  const seen = new Uint8Array(count);
  const groups: number[][] = [];

  for (let first = 0; first < count; first++) {
    if (seen[first] || !isTaken(first)) {
      continue;
    }
    const joined = [first];

    seen[first] = 1;
    for (let at = 0; at < joined.length; at++) {
      const column = joined[at] % width;

      for (const next of [column ? joined[at] - 1 : -1, column < width - 1 ? joined[at] + 1 : -1, joined[at] - width, joined[at] + width]) {
        if (next >= 0 && next < count && !seen[next] && isTaken(next)) {
          seen[next] = 1;
          joined.push(next);
        }
      }
    }
    groups.push(joined);
  }
  return groups.sort((a, b) => b.length - a.length);
};

export const measureShipWater = (terrain: ShapedTerrain, ground: PlacementGround, isDrawn = false): ShipWater | undefined => {
  const { width, height, grid } = ground;
  const count = width * height;
  const surfaces = new Float32Array(count).fill(-Infinity);
  const depths = new Float32Array(count).fill(-1);
  const isPlayable = Uint8Array.from({ length: count }, (_, cell) => (grid.getEdgeDistance(...ground.getCentre(cell)) > 0 ? 1 : 0));

  for (const body of terrain.water.standing.filter(({ kind }) => kind === 'sea' || kind === 'lake')) {
    const xs = body.points.map(([x]) => x);
    const ys = body.points.map(([, y]) => y);

    for (let cell = 0; cell < count; cell++) {
      const [x, y] = ground.getCentre(cell);

      if (isPlayable[cell] && body.height > surfaces[cell] && isInsidePolygon(xs, ys, x, y)) {
        surfaces[cell] = body.height;
        depths[cell] = body.height - terrain.ground.getHeight(x, y);
      }
    }
  }
  const offShallows = measureChamfer(Uint8Array.from(depths, (depth) => (depth >= SHIP_DEPTH ? 1 : 0)), width, height, 0);
  const sailable = listJoined((cell) => offShallows[cell] > SHIP_ROOM, width, count);
  const openOf = (cells: number[]) => cells.filter((cell) => offShallows[cell] > OPEN_WATER_REACH);
  const bodies = isDrawn ? sailable.filter((cells) => cells.length >= DRAWN_WATER / 4) : sailable.map((cells) => ({ cells, open: openOf(cells).length })).sort((a, b) => b.open - a.open).slice(0, 1).map(({ cells }) => cells);

  if (!bodies.length) {
    return undefined;
  }
  const sail = new Uint8Array(count);
  const open = new Uint8Array(count);
  let openCells = 0;

  for (const cells of bodies) {
    cells.forEach((cell) => (sail[cell] = 1));
    openOf(cells).forEach((cell) => {
      open[cell] = 1;
      openCells++;
    });
  }
  const water = listJoined((cell) => depths[cell] > 0, width, count).find((cells) => cells.some((cell) => sail[cell])) ?? [];

  return {
    surfaces,
    toSail: measureChamfer(sail, width, height, 1),
    toOpen: measureChamfer(open, width, height, 1),
    open: openCells,
    share: water.length / Math.max(1, isPlayable.reduce((sum, value) => sum + value, 0)),
  };
};

const createReach = (terrain: ShapedTerrain) => {
  const { walked } = terrain;
  const columns = Math.ceil(walked.columns / 2);
  const walks = terrain.graph.anchors.starts.map(([x, y]) => {
    const cell = findStandingCell(walked, x, y);

    return cell >= 0 ? measureWalks(walked, cell) : undefined;
  });

  return ([x, y]: WorldPoint): boolean => {
    const cell = walked.getCell(x, y);

    if (cell < 0) {
      return false;
    }
    const node = toWalkNode(walked, cell);

    return walks.every((walk) => !!walk && [0, -1, 1, -columns, columns].some((step) => Number.isFinite(walk[node + step])));
  };
};

const listHarbourSpots = ({ terrain, ground, rooms, layer }: CaptureInput, water: ShipWater): HarbourSpot[] => {
  const { width, height, grid } = ground;
  const { surfaces, toSail } = water;
  const reaches = createReach(terrain);
  const buildings = layer.objects.filter(({ role }) => role === 'capture');
  const flags = layer.objects.filter(({ role }) => role === 'flag');
  const isWet = (cell: number) => surfaces[cell] > -Infinity && surfaces[cell] > terrain.ground.getHeight(...ground.getCentre(cell));
  const spots: HarbourSpot[] = [];
  const lands = new Int32Array(width * height);

  listJoined((cell) => !isWet(cell), width, width * height).forEach((cells, at) => cells.forEach((cell) => (lands[cell] = at + 1)));

  const fit = ([x, y]: WorldPoint, angle: number, surface: number) => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const at = (u: number, v: number): WorldPoint => [x + u * cos - v * sin, y + u * sin + v * cos];
    const depthAt = (point: WorldPoint) => surface - terrain.ground.getHeight(...point);
    const origin = depthAt([x, y]);
    const isBerthDeep = BERTH.every(([u, v]) => {
      const point = at(u, v);
      const cell = ground.getCell(point);

      return cell >= 0 && surfaces[cell] === surface && depthAt(point) >= SHIP_DEPTH && grid.getEdgeDistance(...point) > 0;
    });

    if (origin < ORIGIN_DEPTH[0] || origin > ORIGIN_DEPTH[1] || !isBerthDeep || toSail[ground.getCell(at(200, 0))] > SHIP_ROOM + 1) {
      return undefined;
    }
    let wet = 0;
    let dryBack = 0;
    let samples = 0;

    for (let u = HARBOUR_FOOTPRINT.back; u <= HARBOUR_FOOTPRINT.front; u += 16) {
      for (let v = -HARBOUR_FOOTPRINT.side; v <= HARBOUR_FOOTPRINT.side; v += 15) {
        const point = at(u, v);
        const cell = ground.getCell(point);
        const depth = depthAt(point);

        if (cell < 0 || grid.getEdgeDistance(...point) <= 0 || depth < -BACK_RISE || ground.kept[cell] & (KEPT_PAD | KEPT_FARM | KEPT_RAMP | KEPT_BRIDGE | KEPT_FORD)) {
          return undefined;
        }
        samples++;
        wet += depth > 0 ? 1 : 0;
        dryBack += depth <= 0 && u === HARBOUR_FOOTPRINT.back ? 1 : 0;
      }
    }
    const share = wet / samples;

    return share >= WET_SHARE[0] && share <= WET_SHARE[1] && dryBack >= 4
      ? { z: Math.max(0, Math.round(origin - PILE_DEPTH)), cost: Math.abs(share - 0.65) + Math.abs(origin - 3) / 40, land: lands[ground.getCell(at(HARBOUR_FOOTPRINT.back, 0))] }
      : undefined;
  };
  const findFlag = ([x, y]: WorldPoint, angle: number, surface: number, land: number): WorldPoint | undefined => {
    for (const distance of FLAG_DISTANCES) {
      for (const turn of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
        const at = angle + Math.PI + (turn * Math.PI) / 8;
        const point: WorldPoint = [x + Math.cos(at) * distance, y + Math.sin(at) * distance];
        const along = (point[0] - x) * Math.cos(angle) + (point[1] - y) * Math.sin(angle);
        const across = (point[1] - y) * Math.cos(angle) - (point[0] - x) * Math.sin(angle);
        const cell = ground.getCell(point);

        if (
          cell >= 0 &&
          ground.walkable[cell] &&
          !ground.wet[cell] &&
          lands[cell] === land &&
          ground.slopes[cell] < 0.6 &&
          terrain.ground.getHeight(...point) > surface &&
          (along < HARBOUR_FOOTPRINT.back - 10 || along > HARBOUR_FOOTPRINT.front + 10 || Math.abs(across) > HARBOUR_FOOTPRINT.side + 15) &&
          grid.getEdgeDistance(...point) > FLAG_ROOM &&
          !(ground.kept[cell] & (KEPT_PAD | KEPT_FARM | KEPT_RAMP | KEPT_BRIDGE)) &&
          rooms.getRoom(point) >= FLAG_ROOM &&
          buildings.every((each) => Math.hypot(each.x - point[0], each.y - point[1]) >= OTHER_BUILDING_GAP) &&
          flags.every((each) => Math.hypot(each.x - x, each.y - y) > distance + FLAG_ROOM) &&
          reaches(point)
        ) {
          return point;
        }
      }
    }
    return undefined;
  };

  for (let cell = 0; cell < width * height; cell++) {
    const column = cell % width;
    const row = (cell - column) / width;

    if (
      column < SHORE_WINDOW || row < SHORE_WINDOW || column >= width - SHORE_WINDOW || row >= height - SHORE_WINDOW ||
      (column + row) % 2 || !isWet(cell) || [-1, 1, -width, width].every((step) => isWet(cell + step))
    ) {
      continue;
    }
    let seawardX = 0;
    let seawardY = 0;

    for (let dy = -SHORE_WINDOW; dy <= SHORE_WINDOW; dy++) {
      for (let dx = -SHORE_WINDOW; dx <= SHORE_WINDOW; dx++) {
        if (dx * dx + dy * dy <= SHORE_WINDOW * SHORE_WINDOW && isWet(cell + dy * width + dx)) {
          seawardX += dx;
          seawardY += dy;
        }
      }
    }
    const [x, y] = ground.getCentre(cell);
    const seaward = Math.atan2(seawardY, seawardX);
    const surface = surfaces[cell];
    let best: (Omit<HarbourSpot, 'flag'> & { land: number }) | undefined;

    for (const turn of [0, 0.3, -0.3]) {
      const angle = seaward + turn;

      for (let off = -70; off <= 70; off += 10) {
        const point: WorldPoint = [x + Math.cos(angle) * off, y + Math.sin(angle) * off];
        const stands = fit(point, angle, surface);

        if (stands && (!best || stands.cost + Math.abs(turn) / 3 < best.cost)) {
          best = { point, angle, z: stands.z, cost: stands.cost + Math.abs(turn) / 3, land: stands.land };
        }
      }
    }
    const flag = best?.land ? findFlag(best.point, best.angle, surface, best.land) : undefined;

    if (best && flag) {
      spots.push({ ...best, flag, cost: best.cost + Math.hypot(flag[0] - best.point[0], flag[1] - best.point[1]) / 600 });
    }
  }
  return spots;
};

const noteOnce = (terrain: ShapedTerrain, note: string) => {
  if (terrain.sketch && !terrain.sketch.notes.includes(note)) {
    terrain.sketch.notes.push(note);
  }
};

export const layHarbours = (input: CaptureInput, placed: WorldPoint[]): void => {
  const { terrain, ground, objects, layer } = input;
  const { harbour, flag } = objects.shared;
  const drawn = (terrain.sketch?.markers ?? []).filter(({ marker }) => marker === 'harbour').map(({ point }) => point);

  if (!harbour || !flag || (!drawn.length && (terrain.settings.players < 2 || (terrain.sketch && hasSketchSites(terrain.sketch))))) {
    return;
  }
  const water = measureShipWater(terrain, ground, drawn.length > 0);

  if (!drawn.length && (!water || water.share < OCEAN_SHARE || water.open < FIGHT_WATER)) {
    return;
  }
  const spots = water ? listHarbourSpots(input, water) : [];
  const harbours: WorldPoint[] = [];
  const lay = ({ point, angle, z, flag: flagPoint }: HarbourSpot) => {
    layer.objects.push({ template: harbour.template, role: 'capture', x: Math.round(point[0]), y: Math.round(point[1]), angle, owner: CAPTURE_OWNER, ...(z ? { z } : {}) });
    layer.objects.push({ template: flag.template, role: 'flag', x: Math.round(flagPoint[0]), y: Math.round(flagPoint[1]), angle, owner: CAPTURE_OWNER });
    harbours.push(point);
    placed.push(point);
    forEachInDisc(ground.grid, point, HARBOUR_CLEARING, (at) => (ground.kept[at] |= KEPT_SITE));
    forEachInDisc(ground.grid, flagPoint, FLAG_CLEARING, (at) => (ground.kept[at] |= KEPT_SITE));
  };
  const distanceTo = ([x, y]: WorldPoint, [ox, oy]: WorldPoint) => Math.hypot(ox - x, oy - y);
  const nearest = (point: WorldPoint, reach: number, accept: (spot: HarbourSpot) => boolean) =>
    spots
      .map((spot) => ({ spot, distance: distanceTo(spot.point, point) }))
      .filter(({ spot, distance }) => distance <= reach && accept(spot))
      .sort((a, b) => a.distance - b.distance)
      .at(0)?.spot;

  if (drawn.length) {
    drawn.forEach((point, at) => {
      const spot = nearest(point, DRAWN_HARBOUR_REACH, (each) => harbours.every((other) => distanceTo(each.point, other) >= HARBOUR_GAP / 2));

      if (spot) {
        lay(spot);
      } else {
        noteOnce(terrain, l10n.t('harbour {0} has no shore near it with water deep and wide enough for ships', at + 1));
      }
    });
    return;
  }
  const { anchors } = terrain.graph;
  const { starts } = anchors;
  const random = createRandom(terrain.settings.seed, 0x5419);
  const measured = spots
    .filter(({ point }) => water!.toOpen[ground.getCell(point)] <= HARBOUR_TO_OPEN)
    .map((spot) => {
      const distances = starts.map((start) => distanceTo(spot.point, start));
      const distance = Math.min(...distances);

      return { spot, start: distances.indexOf(distance), distance, cost: Math.abs(distance - HARBOUR_DISTANCE) + spot.cost * 400 + random.next() * 250 };
    })
    .filter(({ distance }) => distance >= HARBOUR_START_GAP && distance <= HARBOUR_REACH)
    .sort((a, b) => a.cost - b.cost);
  const isApart = (point: WorldPoint, others: readonly WorldPoint[]) =>
    others.every((other) => distanceTo(point, other) >= HARBOUR_GAP) && placed.every((other) => distanceTo(point, other) >= HARBOUR_SITE_GAP);

  for (const { spot } of anchors.imageKind === 'none' ? [] : measured) {
    const images: HarbourSpot[] = [];

    for (const [at, image] of layer.imagesOf(spot.point).entries()) {
      const each = at ? nearest(image, IMAGE_REACH, (other) => isApart(other.point, images.map(({ point }) => point))) : isApart(spot.point, []) ? spot : undefined;

      if (!each) {
        break;
      }
      images.push(each);
    }
    if (images.length > 1 && images.length === layer.imagesOf(spot.point).length) {
      images.forEach(lay);
      return;
    }
  }
  const picked: HarbourSpot[] = [];

  starts.forEach((_, start) => {
    const own = measured.find((each) => each.start === start && isApart(each.spot.point, picked.map(({ point }) => point)));

    if (own) {
      picked.push(own.spot);
    }
  });
  if (picked.length > 1) {
    picked.forEach(lay);
  }
};
