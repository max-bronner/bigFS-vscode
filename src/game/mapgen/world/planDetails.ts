import { pickWeighted } from '../../../core/pickWeighted';
import { isDressedStretch } from '../dressedStretches';
import { listDistinctImages } from '../farmZones';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import { createRandom, type Random } from '../noise';
import { getStageSeed } from '../plan/stageSeeds';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { CAPTURE_OWNER, CIVILIAN_OWNER, type ResolvedObjectSet, type ResolvedObjectSets, type WorldObject } from './objectSets';
import { KEPT_BRIDGE, KEPT_EDGE, KEPT_FARM, KEPT_FORD, KEPT_PAD, KEPT_RAMP, KEPT_ROUTE, KEPT_SITE, PARTS, createPointIndex, type PlacementGround } from './placementGround';
import { measureChamfer } from '../plan/planGrid';
import type { DetailLevel } from '../terrain/terrainPlanSettings';

export interface DetailOptions {
  objects: ResolvedObjectSets;
  level: DetailLevel;
  placed: readonly WorldObject[];
  maxShrubs: number;
}

const ROCKS_PER_1000: Record<DetailLevel, number> = { low: 0.4, medium: 0.6, high: 0.9 };
const CLUSTER_SIZE: [number, number] = [5, 10];

const WATER_STONE_SHARE = 0.5;

const CLUSTER_RADIUS: [number, number] = [18, 45];

const STONE_SCALE: [number, number] = [0.5, 0.95];
const PEBBLE_SCALE: [number, number] = [0.4, 0.6];

const REED_CLUMPS: Record<DetailLevel, number> = { low: 0.007, medium: 0.012, high: 0.022 };
const CLUMP_SIZE: [number, number] = [2, 5];

const TUFT_CHANCE = 0.15;
const TUFT_REACH: [number, number] = [8, 22];

const SOUNDS: Record<DetailLevel, number> = { low: 6, medium: 12, high: 20 };
const SOUND_GAP = 350;

const FISH: Record<DetailLevel, number> = { low: 1, medium: 2, high: 4 };
const DUCKS: Record<DetailLevel, number> = { low: 1, medium: 1, high: 2 };
const RIPPLES: Record<DetailLevel, number> = { low: 6, medium: 14, high: 24 };

const FOOTPRINT_STEP = 32;
const FOOTPRINT_BANK = 90;

const FORD_BOULDERS: [number, number] = [3, 5];
const FORD_PEBBLES: Record<DetailLevel, number> = { low: 2, medium: 4, high: 6 };

export const FISH_HEIGHT = 9;

const SHALLOW_REACH = 1.6;
const DEEP_REACH = 4;

const within = ([low, high]: [number, number], share: number) => low + (high - low) * share;

export const planDetails = (terrain: ShapedTerrain, ground: PlacementGround, options: DetailOptions): WorldObject[] => {
  const { settings, graph, terraces } = terrain;
  const siteAnchors = graph.anchors;
  const anchors = terrain.hasNaturalDetails ? toPlainAnchors(siteAnchors) : siteAnchors;
  const { level } = options;
  const random = createRandom(settings.seed, 0xde7a);
  const stretchSeed = getStageSeed(settings.seed, 'water');
  const isSymmetric = anchors.imageKind !== 'none';
  const objects: WorldObject[] = [];
  const taken = createPointIndex(50);

  options.placed.forEach(({ x, y }) => taken.add([x, y]));
  const sets = options.objects.sets;
  const shared = options.objects.shared;
  const playable = (settings.width - 2 * settings.border) * (settings.height - 2 * settings.border);
  const setOf = (point: WorldPoint): ResolvedObjectSet | undefined => {
    const cell = ground.getCell(point);

    return sets[Math.min(sets.length - 1, cell < 0 ? 0 : ground.biomes[cell])];
  };
  const imagesOf = (point: WorldPoint) => (isSymmetric ? listDistinctImages(anchors, point[0], point[1]) : [point]);
  const lay = (template: string, role: WorldObject['role'], images: readonly WorldPoint[], angle: (image: WorldPoint) => number, scale?: number, owner = CIVILIAN_OWNER, z?: number) => {
    for (const image of images) {
      objects.push({ template, role, x: Math.round(image[0]), y: Math.round(image[1]), angle: angle(image), scale, owner, ...(z === undefined ? {} : { z }) });
      taken.add(image);
    }
  };
  const layFacing = (template: string, role: WorldObject['role'], point: WorldPoint, angle: number) => {
    const ahead = anchors.getImages(point[0] + Math.cos(angle) * 10, point[1] + Math.sin(angle) * 10);

    anchors.getImages(...point).forEach((image, at, images) => {
      if (images.findIndex(([x, y]) => Math.hypot(x - image[0], y - image[1]) < 1) === at) {
        lay(template, role, [image], () => Math.atan2(ahead[at][1] - image[1], ahead[at][0] - image[0]));
      }
    });
  };
  const randomAngle = (r: Random) => {
    const angle = r.next() * Math.PI * 2;

    return () => angle;
  };
  const cellAt = (point: WorldPoint) => ground.getCell(point);
  const isOpen = (point: WorldPoint, kept: number, slope = 0.45) => {
    const cell = cellAt(point);

    return cell >= 0 && ground.walkable[cell] === 1 && !ground.wet[cell] && !(ground.kept[cell] & kept) && ground.slopes[cell] <= slope;
  };

  if (settings.players >= 2 && shared.farm) {
    for (const farm of graph.farms) {
      const start = anchors.starts[farm.start];

      if (start && isOpen(farm.centre, 0, 0.4)) {
        lay(shared.farm.template, 'farmMarker', [farm.centre], () => Math.atan2(start[1] - farm.centre[1], start[0] - farm.centre[0]), undefined, CAPTURE_OWNER);
      }
    }
  }

  const dry = Uint8Array.from(ground.wet, (value) => (value ? 0 : 1));
  const toDry = measureChamfer(dry, ground.width, ground.height, 1);
  const shallows: number[] = [];
  const deeps: number[] = [];

  for (let cell = 0; cell < ground.wet.length; cell++) {
    if (!ground.wet[cell] || ground.kept[cell] & (KEPT_FORD | KEPT_PAD | KEPT_BRIDGE)) {
      continue;
    }
    if (toDry[cell] <= SHALLOW_REACH) {
      shallows.push(cell);
    } else if (toDry[cell] >= DEEP_REACH) {
      deeps.push(cell);
    }
  }
  const reedy = shallows.filter((cell) => isDressedStretch(ground.getCentre(cell), stretchSeed));
  const reedClumps = Math.round(reedy.length * REED_CLUMPS[level]);
  let reeds = 0;

  for (let tries = 0; tries < reedClumps * 4 && reedClumps && reeds < options.maxShrubs; tries++) {
    const centre = ground.getCentre(reedy[Math.floor(random.next() * reedy.length)]);

    if (!anchors.isCanonical(...centre) || !taken.isClear(centre, 40)) {
      continue;
    }
    const set = setOf(centre);
    const size = Math.round(within(CLUMP_SIZE, random.next()));

    for (let reed = 0; reed < size; reed++) {
      const angle = random.next() * Math.PI * 2;
      const point: WorldPoint = [centre[0] + Math.cos(angle) * random.next() * 18, centre[1] + Math.sin(angle) * random.next() * 18];
      const images = imagesOf(point);
      const pick = set && pickWeighted(set.reed, random.next());

      if (pick && images.every((image) => cellAt(image) >= 0 && (ground.wet[cellAt(image)] || ground.parts[cellAt(image)] === PARTS.shore))) {
        lay(pick.template, 'reed', images, randomAngle(random), Math.round(within([0.8, 1.2], random.next()) * 100) / 100);
        reeds += images.length;
      }
    }
  }
  const bodies = Math.max(1, terrain.water.standing.filter((body) => body.kind === 'lake' || body.kind === 'river').length);
  const scatter = (cells: readonly number[], template: string | undefined, role: WorldObject['role'], wanted: number, gap: number, z?: number) => {
    let laid = 0;

    for (let tries = 0; tries < wanted * 20 && template && cells.length && laid < wanted; tries++) {
      const point = ground.getCentre(cells[Math.floor(random.next() * cells.length)]);

      if (!anchors.isCanonical(...point) || !taken.isClear(point, gap)) {
        continue;
      }
      const images = imagesOf(point);

      lay(template, role, images, randomAngle(random), undefined, CIVILIAN_OWNER, z);
      laid += images.length;
    }
  };

  if (terrain.water.standing.length) {
    scatter(deeps, shared.fish?.template, 'waterLife', FISH[level] * bodies, 60, FISH_HEIGHT);
    scatter(shallows, shared.duck?.template, 'waterLife', DUCKS[level] * bodies, 120);
    if (!terrain.water.hasWaterGroups) {
      scatter(shallows, shared.ripples?.template, 'waterLife', RIPPLES[level] * bodies, 70);
    }
  }
  for (const ford of terrain.water.hasWaterGroups ? [] : terraces.water.fords) {
    const course = terraces.water.courses[ford.course];
    const station = course?.stations[ford.station];

    if (!station || !anchors.isCanonical(...ford.point)) {
      continue;
    }
    const along: [number, number] = [-station.normal[1], station.normal[0]];
    const across = station.normal;
    const set = setOf(ford.point);
    const reach = station.halfWidth;

    for (const side of [-1, 1]) {
      const count = Math.round(within(FORD_BOULDERS, random.next()));

      for (let at = 0; at < count; at++) {
        const offset = -reach + ((at + 0.5) / count) * 2 * reach + (random.next() - 0.5) * 20;
        const point: WorldPoint = [
          ford.point[0] + along[0] * side * (ford.halfLength + 10) + across[0] * offset,
          ford.point[1] + along[1] * side * (ford.halfLength + 10) + across[1] * offset,
        ];
        const pick = set && pickWeighted(set.waterStone, random.next());

        if (pick) {
          lay(pick.template, 'waterStone', imagesOf(point), randomAngle(random), Math.round(within([0.7, 1.05], random.next()) * 100) / 100);
        }
      }
    }
    for (let at = 0; at < FORD_PEBBLES[level]; at++) {
      const point: WorldPoint = [
        ford.point[0] + along[0] * (random.next() * 2 - 1) * ford.halfLength * 0.8 + across[0] * (random.next() * 2 - 1) * reach,
        ford.point[1] + along[1] * (random.next() * 2 - 1) * ford.halfLength * 0.8 + across[1] * (random.next() * 2 - 1) * reach,
      ];
      const pick = set && pickWeighted(set.waterStone, random.next());
      const offLine = Math.abs((point[0] - ford.point[0]) * along[0] + (point[1] - ford.point[1]) * along[1]);

      if (pick && offLine > 40) {
        lay(pick.template, 'waterStone', imagesOf(point), randomAngle(random), Math.round(within(PEBBLE_SCALE, random.next()) * 100) / 100);
      }
    }
    if (shared.footprints) {
      const half = reach + FOOTPRINT_BANK;
      const facing = Math.atan2(across[1], across[0]);

      for (let offset = -half; offset <= half; offset += FOOTPRINT_STEP) {
        const point: WorldPoint = [ford.point[0] + across[0] * offset, ford.point[1] + across[1] * offset];

        layFacing(shared.footprints.template, 'footprint', point, facing);
      }
    }
  }

  const laidStones = objects.filter((object) => object.role === 'waterStone').length + terrain.water.objects.filter((object) => /rock/i.test(object.template)).length;
  const quota = (ROCKS_PER_1000[level] * playable) / 1000;
  const stonesWanted = quota - Math.min(laidStones, quota * WATER_STONE_SHARE);
  const clusters = Math.round(stonesWanted / ((CLUSTER_SIZE[0] + CLUSTER_SIZE[1]) / 2));
  const isRockGround = (point: WorldPoint) => {
    const cell = cellAt(point);

    return cell >= 0 && !ground.wet[cell] && !(ground.kept[cell] & (KEPT_PAD | KEPT_FARM | KEPT_SITE | KEPT_RAMP | KEPT_ROUTE | KEPT_EDGE | KEPT_BRIDGE)) && ground.slopes[cell] < 0.7;
  };
  let laidClusters = 0;

  for (let tries = 0; tries < 3000 && laidClusters * (isSymmetric ? anchors.getImages(0, 0).length : 1) < clusters; tries++) {
    const centre = ground.getCentre(Math.floor(random.next() * ground.width * ground.height));
    const cell = cellAt(centre);

    if (cell < 0 || !anchors.isCanonical(...centre) || !isRockGround(centre)) {
      continue;
    }
    const isCliffFoot = ground.toCliff[cell] >= 1 && ground.toCliff[cell] <= 3 && ground.toWalkable[cell] <= 2 && isDressedStretch(centre, stretchSeed);
    const isRocky = ground.parts[cell] === PARTS.rock;
    const isRampFoot = !isCliffFoot && !isRocky && ground.slopes[cell] < 0.2 && random.next() < 0.15;

    if (!(isCliffFoot || isRocky || isRampFoot) || !taken.isClear(centre, 220)) {
      continue;
    }
    const set = setOf(centre);
    const size = Math.round(within(CLUSTER_SIZE, random.next()));
    const radius = within(CLUSTER_RADIUS, random.next());
    let laid = 0;

    for (let stone = 0; stone < size * 3 && laid < size; stone++) {
      const angle = random.next() * Math.PI * 2;
      const distance = stone === 0 ? 0 : radius * Math.sqrt(random.next());
      const point: WorldPoint = [centre[0] + Math.cos(angle) * distance, centre[1] + Math.sin(angle) * distance];
      const images = imagesOf(point);
      const pick = set && pickWeighted(set.rock, random.next());

      if (!pick || !images.every(isRockGround)) {
        continue;
      }
      const scale = Math.round(within(STONE_SCALE, laid === 0 ? 0.8 + random.next() * 0.2 : random.next() * 0.7) * 100) / 100;

      lay(pick.template, 'rock', images, randomAngle(random), scale);
      laid++;
      const tufts = set ? set.undergrowth.filter((entry) => /grass/i.test(entry.template)) : [];

      if (tufts.length && random.next() < TUFT_CHANCE) {
        const turn = random.next() * Math.PI * 2;
        const reach = within(TUFT_REACH, random.next());
        const tuft: WorldPoint = [point[0] + Math.cos(turn) * reach, point[1] + Math.sin(turn) * reach];
        const tuftPick = pickWeighted(tufts, random.next());

        if (tuftPick && imagesOf(tuft).every(isRockGround)) {
          lay(tuftPick.template, 'undergrowth', imagesOf(tuft), randomAngle(random), Math.round(within([0.8, 1.2], random.next()) * 100) / 100);
        }
      }
    }
    laidClusters += laid ? 1 : 0;
  }

  for (let tries = 0, laid = 0; tries < SOUNDS[level] * 60 && laid < SOUNDS[level]; tries++) {
    const point = ground.getCentre(Math.floor(random.next() * ground.width * ground.height));
    const nearest = Math.min(Infinity, ...ground.starts.map(([sx, sy]) => Math.hypot(point[0] - sx, point[1] - sy)));

    if (!anchors.isCanonical(...point) || !isOpen(point, KEPT_PAD | KEPT_FARM | KEPT_SITE | KEPT_RAMP | KEPT_EDGE, 0.4) || nearest < 500 || !taken.isClear(point, SOUND_GAP)) {
      continue;
    }
    const set = setOf(point);
    const pick = set && pickWeighted(set.sound, random.next());

    if (pick) {
      lay(pick.template, 'sound', imagesOf(point), randomAngle(random));
      laid++;
    }
  }
  return objects;
};
