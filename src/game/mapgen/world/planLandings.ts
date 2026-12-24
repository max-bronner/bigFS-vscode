import { isInsidePolygon } from '../../../formats/map/mapGround';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';
import { forEachInDisc } from '../plan/planTerraces';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { ObjectLayer } from './createObjectLayer';
import type { ResolvedObjectSets } from './objectSets';
import { KEPT_ALL, KEPT_SITE, type PlacementGround } from './placementGround';
import { pickOne, within } from './sceneFrame';
import { FISHING_KIT, UNFISHED_BIOMES } from './sceneKits';

export interface LandingInput {
  terrain: ShapedTerrain;
  ground: PlacementGround;
  objects: ResolvedObjectSets;
  layer: ObjectLayer;
}

const FREE_CHANCE = 0.85;

const HARBOUR_BAND: readonly [number, number] = [190, 420];

const BOAT_GAP = 220;
const START_GAP = 800;
const PLACED_GAP = 170;

const TRIES = 3000;

const ROWING_DEPTH: readonly [number, number] = [5, 45];
const SAILING_DEPTH = 18;

const BEACH_SLOPE = 0.45;
const BEACH_RISE = 14;

const WATER_PROBES = [40, 70, 100, 140] as const;

const CLEARING = 55;

const SHORE_WINDOW = 8;

const createDepthReader = ({ water, ground }: ShapedTerrain): ((point: WorldPoint) => number) => {
  const bodies = water.standing
    .filter(({ kind }) => kind === 'sea' || kind === 'lake')
    .map(({ height, points }) => ({ height, xs: points.map(([x]) => x), ys: points.map(([, y]) => y) }));

  return ([x, y]) => {
    let depth = 0;

    for (const { height, xs, ys } of bodies) {
      if (isInsidePolygon(xs, ys, x, y)) {
        depth = Math.max(depth, height - ground.getHeight(x, y));
      }
    }
    return depth;
  };
};

export const layLandings = ({ terrain, ground, objects, layer }: LandingInput, placed: WorldPoint[]): void => {
  const has = (template: string) => template.toLowerCase() in objects.scenery;
  const kit = {
    rowboats: FISHING_KIT.rowboats.filter(has),
    sailboats: FISHING_KIT.sailboats.filter(has),
    nets: FISHING_KIT.nets.filter(has),
    traps: FISHING_KIT.traps.filter(has),
    goods: FISHING_KIT.goods.filter(has),
  };
  const { harbour } = objects.shared;

  if (terrain.settings.players === 0 || !kit.nets.length || !terrain.water.standing.some(({ kind }) => kind === 'sea' || kind === 'lake')) {
    return;
  }
  const random = createRandom(terrain.settings.seed, 0xf154);
  const getDepth = createDepthReader(terrain);
  const harbours = layer.objects.filter(({ template }) => template === harbour?.template).map(({ x, y }): WorldPoint => [x, y]);
  const landings: WorldPoint[] = [];
  const { anchors } = terrain.graph;
  const isDry = (point: WorldPoint) => {
    const cell = ground.getCell(point);

    return cell >= 0 && getDepth(point) <= 0 && !ground.wet[cell] && ground.slopes[cell] <= BEACH_SLOPE && !(ground.kept[cell] & (KEPT_ALL & ~KEPT_SITE));
  };
  const shores = [...ground.wet.keys()].filter((cell) => !ground.wet[cell] && ground.toWater[cell] <= 2 && getDepth(ground.getCentre(cell)) <= 0 && ground.slopes[cell] <= BEACH_SLOPE);

  if (!shores.length) {
    return;
  }
  const findSeaward = ([x, y]: WorldPoint): number | undefined => {
    let seawardX = 0;
    let seawardY = 0;

    for (let dy = -SHORE_WINDOW; dy <= SHORE_WINDOW; dy++) {
      for (let dx = -SHORE_WINDOW; dx <= SHORE_WINDOW; dx++) {
        if (dx * dx + dy * dy <= SHORE_WINDOW * SHORE_WINDOW && getDepth([x + dx * 10, y + dy * 10]) > 0) {
          seawardX += dx;
          seawardY += dy;
        }
      }
    }
    return seawardX || seawardY ? Math.atan2(seawardY, seawardX) : undefined;
  };
  const layAt = (point: WorldPoint, seaward: number): boolean => {
    const [cos, sin] = [Math.cos(seaward), Math.sin(seaward)];
    const toWorld = (out: number, along: number): WorldPoint => [point[0] + cos * out - sin * along, point[1] + sin * out + cos * along];
    const afloatFrom = WATER_PROBES.find((out) => getDepth(toWorld(out, 0)) >= ROWING_DEPTH[0]);

    if (afloatFrom === undefined) {
      return false;
    }
    const surface = terrain.ground.getHeight(...toWorld(afloatFrom, 0)) + getDepth(toWorld(afloatFrom, 0));

    if (![-15, -45].every((out) => isDry(toWorld(out, 0)) && terrain.ground.getHeight(...toWorld(out, 0)) - surface <= BEACH_RISE)) {
      return false;
    }
    const before = layer.objects.length;
    const lay = (template: string | undefined, out: number, along: number, angle: number, isAfloat = false, least = ROWING_DEPTH[0]) => {
      const at = toWorld(out, along);
      const images = layer.imagesOf(at);
      const isTaken = images.every((image) => (isAfloat ? getDepth(image) >= least && harbours.every(([x, y]) => Math.hypot(x - image[0], y - image[1]) >= BOAT_GAP) : isDry(image)));

      if (template && isTaken) {
        layer.lay(template, 'fishing', at, seaward + angle, isAfloat ? { z: Math.round(getDepth(at)) } : {});
      }
      return !!template && isTaken;
    };
    const scatter = (span: number) => (random.next() - 0.5) * span;
    const side = random.next() < 0.5 ? -1 : 1;
    let nets = 0;

    for (let each = 0; each < 3; each++) {
      nets += lay(pickOne(kit.nets, random), -45 + scatter(14), side * (each * 34 - 10), Math.PI / 2 + scatter(0.4)) ? 1 : 0;
    }
    if (!nets) {
      return false;
    }
    for (let each = 2 + Math.floor(random.next() * 3); each > 0; each--) {
      lay(pickOne(kit.traps, random), -28 + scatter(18), -side * 40 + scatter(24), random.next() * Math.PI * 2);
    }
    for (let each = 2 + Math.floor(random.next() * 3); each > 0; each--) {
      lay(pickOne(kit.goods, random), -60 + scatter(28), scatter(110), random.next() * Math.PI * 2);
    }
    const drawnUp = pickOne(kit.rowboats, random);

    [-14, -28, -42].some((out) => lay(drawnUp, out, -side * 80, scatter(0.3)));
    for (let each = 1 + Math.floor(random.next() * 2), tries = 0; each > 0 && tries < 8; tries++) {
      const out = within([afloatFrom - 5, afloatFrom + 45], random.next());
      const along = scatter(150);

      if (getDepth(toWorld(out, along)) <= ROWING_DEPTH[1] && lay(pickOne(kit.rowboats, random), out, along, Math.PI / 2 + scatter(1), true)) {
        each--;
      }
    }
    if (random.next() < 0.75) {
      for (const out of [afloatFrom + 60, afloatFrom + 100, afloatFrom + 140]) {
        if (lay(pickOne(kit.sailboats, random), out, scatter(90), Math.PI / 2 + scatter(0.7), true, SAILING_DEPTH)) {
          break;
        }
      }
    }
    const pieces = layer.objects.slice(before);

    pieces.forEach(({ x, y }) => forEachInDisc(ground.grid, [x, y], CLEARING, (at) => (ground.kept[at] |= KEPT_SITE)));
    return true;
  };
  const lay = (accept: (point: WorldPoint) => boolean, source: readonly number[]) => {
    for (let tries = 0; tries < TRIES && source.length; tries++) {
      const point = ground.getCentre(pickOne(source, random)!);
      const biome = objects.sets[Math.min(objects.sets.length - 1, ground.biomes[Math.max(0, ground.getCell(point))])]?.id ?? '';

      if (UNFISHED_BIOMES.has(biome) || !anchors.isCanonical(...point) || !accept(point)) {
        continue;
      }
      const images = layer.imagesOf(point);
      const isApart = ([x, y]: WorldPoint) =>
        ground.starts.every(([sx, sy]) => Math.hypot(sx - x, sy - y) >= START_GAP) &&
        placed.every(([px, py]) => Math.hypot(px - x, py - y) >= PLACED_GAP) &&
        landings.every(([px, py]) => Math.hypot(px - x, py - y) >= HARBOUR_BAND[1]);
      const seaward = images.every(isApart) ? findSeaward(point) : undefined;

      if (seaward !== undefined && layAt(point, seaward)) {
        landings.push(...images);
        placed.push(...images);
        return;
      }
    }
  };

  for (const [x, y] of harbours.filter((point) => anchors.isCanonical(...point))) {
    const byHarbour = shores.filter((cell) => {
      const [cx, cy] = ground.getCentre(cell);
      const distance = Math.hypot(cx - x, cy - y);

      return distance >= HARBOUR_BAND[0] && distance <= HARBOUR_BAND[1];
    });

    lay(() => true, byHarbour);
  }
  if (random.next() < FREE_CHANCE) {
    lay((point) => harbours.every(([x, y]) => Math.hypot(x - point[0], y - point[1]) > HARBOUR_BAND[1]), shores);
  }
};
