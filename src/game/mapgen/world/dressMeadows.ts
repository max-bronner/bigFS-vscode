import { pickWeighted } from '../../../core/pickWeighted';
import { listDistinctImages } from '../farmZones';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import type { DetailLevel } from '../terrain/terrainPlanSettings';
import { findBiomeProfile } from '../biomes/biomeProfiles';
import { DARK_STUMPS, FLOWERS, STUMPS } from './dressingTemplates';
import { CIVILIAN_OWNER, type ResolvedName, type ResolvedObjectSets, type WorldObject } from './objectSets';
import { KEPT_ALL, PARTS, createPointIndex, type PlacementGround } from './placementGround';

const PATCHES_PER_1000: Record<DetailLevel, number> = { low: 0.25, medium: 0.45, high: 0.65 };
const SOLITAIRES_PER_1000: Record<DetailLevel, number> = { low: 0.3, medium: 0.5, high: 0.7 };

const PATCH_SIZE: readonly [number, number] = [3, 7];
const PATCH_RADIUS: readonly [number, number] = [18, 45];

export const PATCH_ROOM = 100;
const SOLITAIRE_ROOM = 80;

const START_CLEAR = 500;

const FLOWER_BIOMES: ReadonlySet<string> = new Set(['temperate', 'woodland', 'shire', 'ithilien', 'belfalas', 'dale', 'rohan', 'dunland', 'lorien']);
const DARK_BIOMES: ReadonlySet<string> = new Set(['fangorn', 'mirkwood']);
const TREELESS_BIOMES: ReadonlySet<string> = new Set(['mordor', 'harad']);

export interface MeadowOptions {
  objects: ResolvedObjectSets;
  level: DetailLevel;
  placed: readonly WorldObject[];
}

export const dressMeadows = (terrain: ShapedTerrain, ground: PlacementGround, { objects, level, placed }: MeadowOptions): WorldObject[] => {
  const { settings, graph } = terrain;
  const anchors = terrain.hasNaturalDetails ? toPlainAnchors(graph.anchors) : graph.anchors;
  const random = createRandom(settings.seed, 0x3ead);
  const dressed: WorldObject[] = [];
  const taken = createPointIndex(100);
  const playable = (settings.width - 2 * settings.border) * (settings.height - 2 * settings.border);
  const isSymmetric = anchors.imageKind !== 'none';

  placed.filter(({ role }) => role !== 'sound').forEach(({ x, y }) => taken.add([x, y]));
  const within = ([least, most]: readonly [number, number]) => least + (most - least) * random.next();
  const imagesOf = (point: WorldPoint) => (isSymmetric ? listDistinctImages(anchors, ...point) : [point]);
  const isOpen = (point: WorldPoint) => {
    const cell = ground.getCell(point);

    if (cell < 0 || !ground.walkable[cell] || ground.wet[cell] || ground.kept[cell] & KEPT_ALL || ground.slopes[cell] > 0.35 || ground.toWater[cell] < 3) {
      return false;
    }
    const part = ground.parts[cell];

    return part !== PARTS.path && part !== PARTS.stone && part !== PARTS.shore && part !== PARTS.cliff && ground.starts.every(([x, y]) => Math.hypot(x - point[0], y - point[1]) >= START_CLEAR);
  };
  const setAt = (point: WorldPoint) => objects.sets[Math.min(objects.sets.length - 1, ground.biomes[Math.max(0, ground.getCell(point))])];
  const listScenery = (names: readonly string[]): ResolvedName[] => names.flatMap((name) => objects.scenery[name.toLowerCase()] ?? []);
  const lay = (entry: ResolvedName, role: WorldObject['role'], images: readonly WorldPoint[], scale: readonly [number, number]) => {
    const angle = random.next() * Math.PI * 2;
    const sized = Math.round(within(scale) * 100) / 100;

    for (const [x, y] of images) {
      dressed.push({ template: entry.template, role, x: Math.round(x), y: Math.round(y), angle, scale: sized, owner: CIVILIAN_OWNER });
    }
  };
  const findRoom = (room: number): WorldPoint | undefined => {
    const point = ground.getCentre(Math.floor(random.next() * ground.width * ground.height));

    return anchors.isCanonical(...point) && imagesOf(point).every((image) => isOpen(image) && taken.isClear(image, room)) ? point : undefined;
  };
  const fill = (perThousand: number, room: number, layAt: (point: WorldPoint) => boolean) => {
    const wanted = Math.round((perThousand * playable) / 1000);

    for (let tries = 0, laid = 0; tries < wanted * 60 && laid < wanted; tries++) {
      const point = findRoom(room);

      if (point && layAt(point)) {
        laid += imagesOf(point).length;
        imagesOf(point).forEach((image) => taken.add(image));
      }
    }
  };

  fill(PATCHES_PER_1000[level], PATCH_ROOM, (centre) => {
    const set = setAt(centre);
    const flowers = set && FLOWER_BIOMES.has(set.id) ? listScenery(FLOWERS) : [];
    const grass = set?.undergrowth.filter(({ template }) => /grass/i.test(template)) ?? [];
    const bushes = set?.undergrowth.filter(({ template }) => /shrub|bush|fern/i.test(template)) ?? [];
    const kinds = [flowers, grass, bushes].filter((list) => list.length);

    if (!kinds.length) {
      return false;
    }
    const kind = kinds[Math.floor(random.next() * kinds.length)];
    const leader = pickWeighted(kind, random.next())!;
    const radius = within(PATCH_RADIUS);
    let laid = 0;

    for (let count = Math.round(within(PATCH_SIZE)), tries = 0; laid < count && tries < count * 4; tries++) {
      const turn = random.next() * Math.PI * 2;
      const reach = radius * Math.sqrt(random.next());
      const images = imagesOf([centre[0] + Math.cos(turn) * reach, centre[1] + Math.sin(turn) * reach]);

      if (images.every(isOpen)) {
        const other = grass.length && random.next() < 0.2 ? pickWeighted(grass, random.next())! : leader;

        lay(other, 'undergrowth', images, [0.8, 1.2]);
        laid++;
      }
    }
    return laid > 0;
  });

  fill(SOLITAIRES_PER_1000[level], SOLITAIRE_ROOM, (point) => {
    const set = setAt(point);

    if (!set) {
      return false;
    }
    const base = findBiomeProfile(set.id)?.base ?? set.id;
    const stumps = TREELESS_BIOMES.has(set.id) || base === 'mordor' ? [] : listScenery(DARK_BIOMES.has(set.id) ? DARK_STUMPS : STUMPS);
    const roll = random.next();
    const [list, role, scale] =
      roll < 0.45 ? ([set.rock, 'rock', [0.55, 1.15]] as const) : roll < 0.8 && stumps.length ? ([stumps, 'deadTree', [0.85, 1.1]] as const) : ([set.undergrowth, 'undergrowth', [0.9, 1.3]] as const);
    const entry = pickWeighted(list, random.next());

    if (entry) {
      lay(entry, role, imagesOf(point), scale);
    }
    return !!entry;
  });
  return dressed;
};
