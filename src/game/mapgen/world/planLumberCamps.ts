import type { WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';
import { forEachInDisc } from '../plan/planTerraces';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { ObjectLayer } from './createObjectLayer';
import type { RoomSearch } from './createRoomSearch';
import type { ResolvedObjectSets, WorldObject } from './objectSets';
import { createPointIndex, KEPT_ALL, KEPT_SITE, type PlacementGround } from './placementGround';
import { pickOne } from './sceneFrame';
import { LUMBER_KIT, UNFELLED_BIOMES } from './sceneKits';

export interface LumberInput {
  terrain: ShapedTerrain;
  ground: PlacementGround;
  rooms: RoomSearch;
  objects: ResolvedObjectSets;
  layer: ObjectLayer;
}

const CAMP_CHANCE = 0.7;
const CAMPS = 2;
const MEASURED_CELLS = 340 * 340;

const FROM_EDGE = 95;
const CAMP_ROOM = 70;
const TREE_GAP = 55;

const WOOD_REACH = 220;
const WOOD_TREES = 8;

const PIECE_TREE_GAP = 16;
const PIECE_GAP = 20;

const START_GAP = 750;
const PLACED_GAP = 300;

const TRIES = 600;

const CLEARING = 25;

export const layLumberCamps = ({ terrain, ground, rooms, objects, layer }: LumberInput, trees: readonly WorldObject[], placed: WorldPoint[]): void => {
  const has = (template: string) => template.toLowerCase() in objects.scenery;
  const kit = { piles: LUMBER_KIT.piles.filter(has), stumps: LUMBER_KIT.stumps.filter(has), logs: LUMBER_KIT.logs.filter(has), snowyLogs: LUMBER_KIT.snowyLogs.filter(has), tools: LUMBER_KIT.tools.filter(has) };
  const standing = trees.filter(({ role, isHarvestable }) => role === 'tree' && isHarvestable);
  const random = createRandom(terrain.settings.seed, 0x10c5);

  if (terrain.settings.players === 0 || !kit.piles.length || !standing.length || random.next() >= CAMP_CHANCE) {
    return;
  }
  const { anchors } = terrain.graph;
  const wood = createPointIndex();
  const taken = createPointIndex();
  const count = Math.max(1, Math.round((CAMPS * ground.width * ground.height) / MEASURED_CELLS));
  const getBiome = (point: WorldPoint) => objects.sets[Math.min(objects.sets.length - 1, ground.biomes[Math.max(0, ground.getCell(point))])]?.id ?? '';
  const isOpen = (point: WorldPoint) => {
    const cell = ground.getCell(point);

    return cell >= 0 && !ground.wet[cell] && ground.walkable[cell] === 1 && !(ground.kept[cell] & KEPT_ALL);
  };

  standing.forEach(({ x, y }) => wood.add([x, y]));
  for (let laid = 0, tries = 0; laid < count && tries < TRIES; tries++) {
    const tree = standing[Math.floor(random.next() * standing.length)];
    const from = random.next() * Math.PI * 2;
    const point: WorldPoint = [tree.x + Math.cos(from) * FROM_EDGE, tree.y + Math.sin(from) * FROM_EDGE];
    const images = layer.imagesOf(point);
    const isCamp = ([x, y]: WorldPoint) =>
      isOpen([x, y]) &&
      rooms.getRoom([x, y]) >= CAMP_ROOM &&
      wood.isClear([x, y], TREE_GAP) &&
      wood.countNear([x, y], WOOD_REACH) >= WOOD_TREES &&
      ground.starts.every(([sx, sy]) => Math.hypot(sx - x, sy - y) >= START_GAP) &&
      placed.every(([px, py]) => Math.hypot(px - x, py - y) >= PLACED_GAP);

    if (!anchors.isCanonical(...point) || UNFELLED_BIOMES.has(getBiome(point)) || !images.every(isCamp) || images.some(([x, y], at) => images.some(([ox, oy], other) => at !== other && Math.hypot(ox - x, oy - y) < PLACED_GAP))) {
      continue;
    }
    const logs = /snow|alpine|angmar|forochel|misty/i.test(getBiome(point)) && kit.snowyLogs.length ? kit.snowyLogs : kit.logs;
    const toWood = from + Math.PI;
    const before = layer.objects.length;
    const lay = (templates: readonly string[], back: number, along: number, angle: number) => {
      const at: WorldPoint = [point[0] + Math.cos(toWood) * back - Math.sin(toWood) * along, point[1] + Math.sin(toWood) * back + Math.cos(toWood) * along];
      const template = pickOne(templates, random);

      if (template && layer.imagesOf(at).every((image) => isOpen(image) && wood.isClear(image, PIECE_TREE_GAP) && taken.isClear(image, PIECE_GAP))) {
        layer.lay(template, 'lumber', at, toWood + angle);
        layer.imagesOf(at).forEach((image) => taken.add(image));
      }
    };
    const scatter = (span: number) => (random.next() - 0.5) * span;

    for (let each = 0, piles = 2 + Math.floor(random.next() * 2); each < piles; each++) {
      lay(kit.piles, -25 + scatter(10), (each - (piles - 1) / 2) * 62, scatter(0.15));
    }
    for (let each = 1 + Math.floor(random.next() * 2); each > 0; each--) {
      lay(logs, 20 + scatter(30), scatter(120), Math.PI / 2 + scatter(0.8));
    }
    for (let each = 3 + Math.floor(random.next() * 3); each > 0; each--) {
      lay(kit.tools, scatter(60), scatter(130), random.next() * Math.PI * 2);
    }
    for (let each = 6 + Math.floor(random.next() * 5); each > 0; each--) {
      lay(kit.stumps, 35 + random.next() * 70, scatter(170), random.next() * Math.PI * 2);
    }
    for (const piece of layer.objects.slice(before)) {
      forEachInDisc(ground.grid, [piece.x, piece.y], CLEARING, (at) => (ground.kept[at] |= KEPT_SITE));
    }
    if (layer.objects.length > before) {
      placed.push(...images);
      laid += images.length;
    }
  }
};
