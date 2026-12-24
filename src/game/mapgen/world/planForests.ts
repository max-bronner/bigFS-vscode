import { pickWeighted } from '../../../core/pickWeighted';
import { listDistinctImages } from '../farmZones';
import { createRandom, type Random } from '../noise';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { CIVILIAN_OWNER, type ResolvedName, type ResolvedObjectSet, type WorldObject } from './objectSets';
import { KEPT_ALL, KEPT_BRIDGE, KEPT_EDGE, KEPT_FARM, KEPT_PAD, KEPT_RAMP, KEPT_ROUTE, KEPT_SITE, PARTS, createPointIndex, type PlacementGround } from './placementGround';
import type { TerrainPlanSettings } from '../terrain/terrainPlanSettings';

export interface ForestPlan {
  objects: WorldObject[];
  wood: number[];
}

export interface ForestOptions {
  sets: readonly ResolvedObjectSet[];
  maxTrees: number;
  maxShrubs: number;
  isEqualised?: boolean;
  walkTo?: (start: number, point: WorldPoint) => number;
  isSketchForest?: (point: WorldPoint) => boolean;
}

const SKETCH_GROVES = 1500;
const SKETCH_TREE_SHARE = 0.85;

const SKETCH_SPREAD = 1.5;
const CELL_AREA = 100;

export const WOOD_REACH = 1000;

export const WOOD_FAIRNESS = 1.1;

const WALK_WOOD_FAIRNESS = 1.03;

const TREE_DENSITY: Record<TerrainPlanSettings['forests'], number> = { none: 0, sparse: 1.3, normal: 2.2, dense: 3.2, deep: 4.6 };

const START_WOOD: Record<TerrainPlanSettings['forests'], number> = { none: 0, sparse: 40, normal: 60, dense: 84, deep: 90 };

const MAX_WOOD_SHARE = 1.4;

const START_CLEAR = 400;

const NEAR_SHARE = 0.48;
const NEAR_WOOD = 700;

const TREE_GAP = 30;
const TREE_GAP_SWAY = 8;

const DENSE_GAP = 27;

const AREA_PER_TREE = 1900;

const GROUP_GAP = 70;

const TREE_SLOPE = 0.55;
const FOOT_REACH = 4;

const WATER_GAP = 2.5;

const GROUP_SIZES: readonly { share: number; sizes: [number, number] }[] = [
  { share: 0.2, sizes: [1, 1] },
  { share: 0.48, sizes: [2, 6] },
  { share: 0.32, sizes: [7, 18] },
];

const DENSE_WOOD: [number, number] = [40, 90];

const LEADER_SHARE = 0.7;
const DEAD_SHARE = 0.05;

const TREE_SCALE: [number, number] = [0.85, 1.15];
const SHRUB_SCALE: [number, number] = [0.8, 1.2];

const SHRUBS_PER_TREE = 1.6;
const SHRUB_REACH: [number, number] = [22, 75];

const SHRUB_GAP = 14;
const TRUNK_GAP = 12;

const MAX_EVENING = 400;

interface Group {
  centre: WorldPoint;
  size: number;
  gap: number;
  radius: number;
}

interface Tree {
  point: WorldPoint;
  isHarvestable: boolean;
  object: WorldObject;
}

const within = ([low, high]: [number, number], share: number) => low + (high - low) * share;

const drawGroupSize = (random: Random): number => {
  let roll = random.next();

  for (const { share, sizes } of GROUP_SIZES) {
    roll -= share;
    if (roll < 0) {
      return Math.round(within(sizes, random.next()));
    }
  }
  return 1;
};

export const planForests = (ground: PlacementGround, anchors: LayoutAnchors, settings: TerrainPlanSettings, options: ForestOptions): ForestPlan => {
  const random = createRandom(settings.seed, 0xf0e5);
  const { starts } = ground;
  const objects: WorldObject[] = [];
  const trees: Tree[] = [];
  const treeIndex = createPointIndex(50);
  const groupEdges: { centre: WorldPoint; radius: number }[] = [];
  const playable = (settings.width - 2 * settings.border) * (settings.height - 2 * settings.border);
  const painted = options.isSketchForest ? Array.from({ length: ground.width * ground.height }, (_, cell) => cell).filter((cell) => options.isSketchForest!(ground.getCentre(cell))) : [];
  const maxTrees = Math.min(options.maxTrees, Math.round((TREE_DENSITY[settings.forests] * playable) / 1000 + (painted.length * CELL_AREA) / (AREA_PER_TREE * SKETCH_SPREAD)));
  const startWood = START_WOOD[settings.forests];
  const isSymmetric = anchors.imageKind !== 'none';

  if (!maxTrees || !options.sets.length) {
    return { objects, wood: starts.map(() => 0) };
  }

  const nearestStart = (point: WorldPoint) => Math.min(Infinity, ...starts.map(([sx, sy]) => Math.hypot(point[0] - sx, point[1] - sy)));
  const isTreeGround = ([x, y]: WorldPoint): boolean => {
    const point: WorldPoint = [Math.round(x), Math.round(y)];
    const cell = ground.getCell(point);

    if (cell < 0 || ground.kept[cell] & KEPT_ALL || ground.slopes[cell] > TREE_SLOPE || ground.toWater[cell] < WATER_GAP) {
      return false;
    }
    const part = ground.parts[cell];

    if (part === PARTS.path || part === PARTS.stone || part === PARTS.shore || part === PARTS.cliff || part === PARTS.snow) {
      return false;
    }
    return ground.toWalkable[cell] <= FOOT_REACH && nearestStart(point) >= START_CLEAR;
  };
  const setOf = (point: WorldPoint) => options.sets[Math.min(options.sets.length - 1, ground.biomes[ground.getCell(point)] ?? 0)] ?? options.sets[0];
  const reaches = (point: WorldPoint, start: WorldPoint) =>
    options.walkTo ? options.walkTo(starts.indexOf(start), point) <= WOOD_REACH : Math.hypot(point[0] - start[0], point[1] - start[1]) <= WOOD_REACH;
  const countWood = (start: WorldPoint) => trees.filter((tree) => tree.isHarvestable && reaches(tree.point, start)).length;

  const plantWithImages = (point: WorldPoint, gap: number, leader: ResolvedName | undefined, groupRandom: Random): number => {
    const images = isSymmetric ? listDistinctImages(anchors, point[0], point[1]) : [point];

    if (trees.length + images.length > maxTrees) {
      return 0;
    }
    for (const image of images) {
      if (!isTreeGround(image) || !treeIndex.isClear(image, gap)) {
        return 0;
      }
    }
    for (let a = 0; a < images.length; a++) {
      for (let b = a + 1; b < images.length; b++) {
        if (Math.hypot(images[a][0] - images[b][0], images[a][1] - images[b][1]) < gap) {
          return 0;
        }
      }
    }
    const set = setOf(point);
    const isDead = groupRandom.next() < DEAD_SHARE && set.deadTree.length > 0;
    const pick = isDead ? pickWeighted(set.deadTree, groupRandom.next()) : leader && groupRandom.next() < LEADER_SHARE ? leader : pickWeighted(set.tree, groupRandom.next());

    if (!pick) {
      return 0;
    }
    const angle = groupRandom.next() * Math.PI * 2;
    const scale = Math.round(within(TREE_SCALE, groupRandom.next()) * 100) / 100;

    for (const [x, y] of images) {
      const object: WorldObject = { template: pick.template, role: isDead ? 'deadTree' : 'tree', x: Math.round(x), y: Math.round(y), angle, scale, owner: CIVILIAN_OWNER, isHarvestable: pick.isHarvestable };

      objects.push(object);
      trees.push({ point: [object.x, object.y], isHarvestable: pick.isHarvestable, object });
      treeIndex.add([object.x, object.y]);
    }
    return images.length;
  };

  const plantGroup = (group: Group): number => {
    const groupRandom = createRandom(random.nextUint32(), 0x9a0e);
    const leader = pickWeighted(setOf(group.centre).tree, groupRandom.next());
    const stretch = 1 + groupRandom.next() * 0.8;
    const turn = groupRandom.next() * Math.PI;
    let planted = 0;
    let first = true;

    for (let tries = 0; tries < group.size * 25 && planted < group.size; tries++) {
      const radius = first ? 0 : group.radius * Math.sqrt(groupRandom.next()) * 1.1;
      const angle = groupRandom.next() * Math.PI * 2;
      const u = Math.cos(angle) * radius * stretch;
      const v = (Math.sin(angle) * radius) / stretch;
      const point: WorldPoint = [group.centre[0] + u * Math.cos(turn) - v * Math.sin(turn), group.centre[1] + u * Math.sin(turn) + v * Math.cos(turn)];
      const gap = group.gap + groupRandom.next() * TREE_GAP_SWAY;
      const count = plantWithImages(point, gap, leader, groupRandom);

      first = false;
      planted += count ? 1 : 0;
    }
    if (planted) {
      groupEdges.push({ centre: group.centre, radius: group.radius });
    }
    return planted;
  };

  const toGroup = (centre: WorldPoint, size: number, gap = TREE_GAP): Group => ({ centre, size, gap, radius: Math.sqrt((size * AREA_PER_TREE) / Math.PI) });
  const isGroupRoom = (group: Group) =>
    isTreeGround(group.centre) &&
    groupEdges.every(({ centre, radius }) => Math.hypot(centre[0] - group.centre[0], centre[1] - group.centre[1]) >= radius + group.radius + GROUP_GAP);

  const woodStarts = isSymmetric ? starts.slice(0, 1) : starts;

  for (const start of woodStarts) {
    for (const [reach, share] of [
      [[START_CLEAR + 60, NEAR_WOOD - 40], NEAR_SHARE],
      [[NEAR_WOOD + 20, WOOD_REACH - 40], 1 - NEAR_SHARE],
    ] as [[number, number], number][]) {
      let wanted = Math.round(startWood * share);
      let size = Math.min(wanted, 9 + Math.floor(random.next() * 8));

      for (let tries = 0; tries < 200 && wanted > 0; tries++) {
        const angle = random.next() * Math.PI * 2;
        const distance = within(reach, random.next());
        const group = toGroup([start[0] + Math.cos(angle) * distance, start[1] + Math.sin(angle) * distance], Math.min(size, wanted));

        if (!isGroupRoom(group)) {
          continue;
        }
        wanted -= plantGroup(group);
        size = drawGroupSize(random);
      }
    }
  }

  for (let tries = 0; painted.length && tries < SKETCH_GROVES && trees.length < maxTrees * SKETCH_TREE_SHARE; tries++) {
    const group = toGroup(ground.getCentre(painted[Math.floor(random.next() * painted.length)]), drawGroupSize(random) * 2, DENSE_GAP);

    if (isTreeGround(group.centre)) {
      plantGroup(group);
    }
  }

  for (let wood = 0; wood < settings.denseWoods && trees.length < maxTrees * 0.7; wood++) {
    let best: { point: WorldPoint; score: number } | undefined;

    for (let tries = 0; tries < 120; tries++) {
      const cell = Math.floor(random.next() * ground.width * ground.height);
      const point = ground.getCentre(cell);

      if (!anchors.isCanonical(...point) || !isTreeGround(point)) {
        continue;
      }
      const distances = starts.map(([sx, sy]) => Math.hypot(point[0] - sx, point[1] - sy));
      const nearest = distances.length ? Math.min(...distances) : 0;
      const spread = distances.length ? Math.max(...distances) - nearest : 0;
      const score = Math.min(nearest, WOOD_REACH * 1.6) - (isSymmetric ? 0 : spread * 0.5) + random.next() * 100;

      if (nearest > WOOD_REACH * 0.9 || !starts.length) {
        if (!best || score > best.score) {
          best = { point, score };
        }
      }
    }
    if (best) {
      const group = toGroup(best.point, Math.round(within(DENSE_WOOD, random.next())), DENSE_GAP);

      if (isGroupRoom(group)) {
        plantGroup(group);
      }
    }
  }

  for (let tries = 0; tries < 4000 && trees.length < maxTrees - 1; tries++) {
    const point = ground.getCentre(Math.floor(random.next() * ground.width * ground.height));

    if (!anchors.isCanonical(...point)) {
      continue;
    }
    const group = toGroup(point, drawGroupSize(random));
    const nearest = nearestStart(point);

    const isNearStart = nearest < WOOD_REACH + group.radius;

    if ((isNearStart && (tries < 3000 || starts.some((start) => countWood(start) >= startWood * MAX_WOOD_SHARE))) || !isGroupRoom(group)) {
      continue;
    }
    plantGroup(group);
  }

  if (starts.length >= 2 && options.isEqualised !== false) {
    evenWood(trees, objects, treeIndex, starts, { countWood, reaches, fairness: options.walkTo ? WALK_WOOD_FAIRNESS : WOOD_FAIRNESS }, plantWithImages, random);
  }

  plantUndergrowth(ground, anchors, options, trees, objects, random, setOf);
  return { objects, wood: starts.map(countWood) };
};

const evenWood = (
  trees: Tree[],
  objects: WorldObject[],
  treeIndex: ReturnType<typeof createPointIndex>,
  starts: readonly WorldPoint[],
  { countWood, reaches, fairness }: { countWood: (start: WorldPoint) => number; reaches: (point: WorldPoint, start: WorldPoint) => boolean; fairness: number },
  plantWithImages: (point: WorldPoint, gap: number, leader: ResolvedName | undefined, random: Random) => number,
  random: Random,
): void => {
  const removeTree = (tree: Tree) => {
    trees.splice(trees.indexOf(tree), 1);
    treeIndex.remove(tree.point);
    objects.splice(objects.indexOf(tree.object), 1);
  };

  for (let step = 0; step < MAX_EVENING; step++) {
    const counts = starts.map(countWood);
    const fewest = Math.min(...counts);
    const most = Math.max(...counts);

    if (most <= fewest * fairness && fewest > 0) {
      return;
    }
    const poor = starts[counts.indexOf(fewest)];
    const rich = starts[counts.indexOf(most)];
    let isDone = false;

    for (const isStrict of [true, false]) {
      const isFeeding = (point: WorldPoint) => starts.some((start, at) => (isStrict ? counts[at] > fewest : counts[at] >= most) && reaches(point, start));
      const isStarving = (point: WorldPoint) => starts.some((start, at) => (isStrict ? counts[at] < most : counts[at] <= fewest) && reaches(point, start));
      const own = trees.filter((tree) => tree.isHarvestable && reaches(tree.point, poor) && !isFeeding(tree.point));

      for (let tries = 0; tries < 30 && own.length && !isDone; tries++) {
        const beside = own[Math.floor(random.next() * own.length)];
        const angle = random.next() * Math.PI * 2;
        const point: WorldPoint = [beside.point[0] + Math.cos(angle) * (TREE_GAP + 12), beside.point[1] + Math.sin(angle) * (TREE_GAP + 12)];

        if (!reaches(point, poor) || isFeeding(point)) {
          continue;
        }
        const before = trees.length;

        if (plantWithImages(point, TREE_GAP, undefined, random)) {
          const added = trees.slice(before);

          if (added.some((tree) => isFeeding(tree.point))) {
            added.forEach(removeTree);
            continue;
          }
          isDone = true;
        }
      }
      if (isDone) {
        break;
      }
      const taken = trees.find((tree) => tree.isHarvestable && reaches(tree.point, rich) && !isStarving(tree.point));

      if (taken) {
        removeTree(taken);
        isDone = true;
        break;
      }
    }
    if (!isDone) {
      return;
    }
  }
};

const plantUndergrowth = (
  ground: PlacementGround,
  anchors: LayoutAnchors,
  options: ForestOptions,
  trees: readonly Tree[],
  objects: WorldObject[],
  random: Random,
  setOf: (point: WorldPoint) => ResolvedObjectSet,
): void => {
  const isSymmetric = anchors.imageKind !== 'none';
  const shrubIndex = createPointIndex(40);
  const trunkIndex = createPointIndex(40);
  const wanted = Math.min(options.maxShrubs, Math.round(trees.length * SHRUBS_PER_TREE));
  let planted = 0;

  for (const tree of trees) {
    trunkIndex.add(tree.point);
  }
  const isShrubGround = (point: WorldPoint) => {
    const cell = ground.getCell(point);

    return (
      cell >= 0 &&
      !(ground.kept[cell] & (KEPT_PAD | KEPT_FARM | KEPT_SITE | KEPT_RAMP | KEPT_ROUTE | KEPT_EDGE | KEPT_BRIDGE)) &&
      ground.slopes[cell] <= TREE_SLOPE &&
      ground.toWater[cell] >= 1 &&
      ground.parts[cell] !== PARTS.path &&
      ground.parts[cell] !== PARTS.cliff &&
      ground.toWalkable[cell] <= FOOT_REACH
    );
  };
  const sources = isSymmetric ? trees.filter((tree) => anchors.isCanonical(...tree.point)) : trees;
  const perTree = wanted / Math.max(1, trees.length);

  for (let pass = 0; pass < 3 && planted < wanted; pass++) {
    for (const tree of sources) {
      if (planted >= wanted) {
        break;
      }
      const set = setOf(tree.point);
      let count = Math.floor(perTree) + (random.next() < perTree % 1 ? 1 : 0);

      for (let tries = 0; tries < count * 6 && count > 0; tries++) {
        const angle = random.next() * Math.PI * 2;
        const distance = within(SHRUB_REACH, random.next());
        const point: WorldPoint = [tree.point[0] + Math.cos(angle) * distance, tree.point[1] + Math.sin(angle) * distance];
        const images = isSymmetric ? listDistinctImages(anchors, point[0], point[1]) : [point];

        if (!images.every((image) => isShrubGround(image) && shrubIndex.isClear(image, SHRUB_GAP) && trunkIndex.isClear(image, TRUNK_GAP))) {
          continue;
        }
        const pick = pickWeighted(set.undergrowth, random.next());

        if (!pick) {
          break;
        }
        const turn = random.next() * Math.PI * 2;
        const scale = Math.round(within(SHRUB_SCALE, random.next()) * 100) / 100;

        for (const [x, y] of images) {
          objects.push({ template: pick.template, role: 'undergrowth', x: Math.round(x), y: Math.round(y), angle: turn, scale, owner: CIVILIAN_OWNER });
          shrubIndex.add([x, y]);
        }
        planted += images.length;
        count--;
      }
    }
  }
};
