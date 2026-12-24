import { pickWeighted } from '../../../core/pickWeighted';
import { listDistinctImages } from '../farmZones';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, type Random } from '../noise';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { BONES } from './dressingTemplates';
import { CIVILIAN_OWNER, type ResolvedName, type ResolvedObjectSets, type WorldObject } from './objectSets';
import { KEPT_BRIDGE, KEPT_EDGE, KEPT_FARM, KEPT_FORD, KEPT_PAD, KEPT_RAMP, KEPT_ROUTE, PARTS, createPointIndex, type PlacementGround } from './placementGround';
import { WOOD_REACH } from './planForests';

export const SITE_RING: readonly [number, number] = [90, 200];
const BONE_RING: readonly [number, number] = [90, 135];

export const MOUTH_HALF_ANGLE = Math.PI / 3;

const CLUMPS: readonly [number, number] = [3, 4];
const CLUMP_RADIUS = 38;
const CLUMP_GAP = 110;
const CLUMP_TRIES = 60;

const PLANTS: readonly [number, number] = [1, 3];
const TREES: readonly [number, number] = [0.4, 1.6];
const ROCKS: readonly [number, number] = [0, 1];
const LAIR_BONES: readonly [number, number] = [3, 6];

const BUILDING_GAP = 60;
const OBJECT_GAP = 20;

const START_CLEAR = 400;

const STEEPEST = 0.5;

const KEPT = KEPT_PAD | KEPT_FARM | KEPT_RAMP | KEPT_FORD | KEPT_ROUTE | KEPT_EDGE | KEPT_BRIDGE;

const BUILDINGS: ReadonlySet<WorldObject['role']> = new Set(['capture', 'creep', 'flag', 'tower']);

export const dressSites = (terrain: ShapedTerrain, ground: PlacementGround, objects: ResolvedObjectSets, placed: readonly WorldObject[]): WorldObject[] => {
  const { settings } = terrain;
  const { anchors } = terrain.graph;
  const random = createRandom(settings.seed, 0x517e);
  const dressed: WorldObject[] = [];
  const buildings = createPointIndex(100);
  const taken = createPointIndex(50);
  const isSymmetric = anchors.imageKind !== 'none';

  for (const { role, x, y } of placed) {
    (BUILDINGS.has(role) ? buildings : taken).add([x, y]);
  }
  const sites = placed.filter(({ role }) => role === 'capture' || role === 'creep');
  const bones = BONES.flatMap((name) => objects.scenery[name.toLowerCase()] ?? []);
  const within = ([least, most]: readonly [number, number]) => least + (most - least) * random.next();
  const draw = (range: readonly [number, number]) => Math.floor(within(range) + random.next());
  const isOpen = (point: WorldPoint) => {
    const cell = ground.getCell(point);

    return (
      cell >= 0 &&
      ground.walkable[cell] === 1 &&
      !ground.wet[cell] &&
      !(ground.kept[cell] & KEPT) &&
      ground.slopes[cell] <= STEEPEST &&
      ground.parts[cell] !== PARTS.path &&
      ground.parts[cell] !== PARTS.cliff &&
      buildings.isClear(point, BUILDING_GAP) &&
      taken.isClear(point, OBJECT_GAP)
    );
  };

  for (const site of sites) {
    const centre: WorldPoint = [site.x, site.y];
    const isShared = isSymmetric && anchors.getImages(...centre).every(([x, y]) => sites.some((other) => other.role === site.role && Math.hypot(other.x - x, other.y - y) < 5));
    const isFirst = !isShared || anchors.isCanonical(...centre);

    if (!isFirst && !terrain.hasNaturalDetails) {
      continue;
    }
    const cell = ground.getCell(centre);
    const set = objects.sets[Math.min(objects.sets.length - 1, cell < 0 ? 0 : ground.biomes[cell])];

    if (!set) {
      continue;
    }
    const lay = (entry: ResolvedName | undefined, role: WorldObject['role'], bearing: number, distance: number, scale: readonly [number, number]) => {
      const point: WorldPoint = [centre[0] + Math.cos(bearing) * distance, centre[1] + Math.sin(bearing) * distance];
      const isCopied = isShared && (role === 'tree' || !terrain.hasNaturalDetails);
      const images = (isCopied ? listDistinctImages(anchors, ...point) : [point]).map(([x, y]): WorldPoint => [Math.round(x), Math.round(y)]);
      const turn = Math.atan2(Math.sin(bearing - site.angle), Math.cos(bearing - site.angle));

      if (!entry || (role === 'tree' && !isFirst) || Math.abs(turn) < MOUTH_HALF_ANGLE || distance < SITE_RING[0] || distance > SITE_RING[1] || !images.every(isOpen)) {
        return;
      }
      if (role === 'tree' && images.some(([x, y]) => ground.starts.some(([sx, sy]) => Math.hypot(sx - x, sy - y) < (isCopied ? START_CLEAR : WOOD_REACH)))) {
        return;
      }
      const angle = random.next() * Math.PI * 2;
      const sized = Math.round(within(scale) * 100) / 100;

      for (const [x, y] of images) {
        dressed.push({ template: entry.template, role, x, y, angle, scale: sized, owner: CIVILIAN_OWNER, ...(role === 'tree' && { isHarvestable: entry.isHarvestable }) });
        taken.add([x, y]);
      }
    };
    const scatter = (random: Random, list: readonly ResolvedName[], role: WorldObject['role'], count: number, [bearing, distance]: readonly [number, number], spread: number, scale: readonly [number, number]) => {
      for (let each = 0, tries = 0; each < count && tries < count * 4; tries++) {
        const turn = random.next() * Math.PI * 2;
        const reach = spread * Math.sqrt(random.next());
        const x = Math.cos(bearing) * distance + Math.cos(turn) * reach;
        const y = Math.sin(bearing) * distance + Math.sin(turn) * reach;
        const before = dressed.length;

        lay(pickWeighted(list, random.next()), role, Math.atan2(y, x), Math.hypot(x, y), scale);
        each += dressed.length > before ? 1 : 0;
      }
    };
    const clumps = Math.round(within(CLUMPS));
    const middles: WorldPoint[] = [];

    for (let tries = 0; middles.length < clumps && tries < CLUMP_TRIES; tries++) {
      const bearing = site.angle + MOUTH_HALF_ANGLE + random.next() * 2 * (Math.PI - MOUTH_HALF_ANGLE);
      const distance = within([125, 170]);
      const point: WorldPoint = [centre[0] + Math.cos(bearing) * distance, centre[1] + Math.sin(bearing) * distance];

      if (!isOpen(point) || middles.some(([x, y]) => Math.hypot(x - point[0], y - point[1]) < CLUMP_GAP)) {
        continue;
      }
      middles.push(point);
      const middle = [bearing, distance] as const;

      scatter(random, set.tree, 'tree', draw(TREES), middle, CLUMP_RADIUS, [0.75, 1]);
      scatter(random, set.rock, 'rock', draw(ROCKS), middle, CLUMP_RADIUS, [0.4, 0.85]);
      scatter(random, set.undergrowth, 'undergrowth', draw(PLANTS), middle, CLUMP_RADIUS, [0.8, 1.2]);
    }
    for (let tries = 0, laid = 0, count = site.role === 'creep' ? Math.round(within(LAIR_BONES)) : 0; laid < count && tries < 60; tries++) {
      const before = dressed.length;

      lay(pickWeighted(bones, random.next()), 'bones', site.angle + MOUTH_HALF_ANGLE + random.next() * 2 * (Math.PI - MOUTH_HALF_ANGLE), within(BONE_RING), [0.85, 1.1]);
      laid += dressed.length > before ? 1 : 0;
    }
  }
  return dressed;
};
