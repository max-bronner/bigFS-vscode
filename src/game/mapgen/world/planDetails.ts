import { listDistinctImages } from '../farmZones';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import { createRandom, hashPoint, type Random } from '../noise';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { CAPTURE_OWNER, CIVILIAN_OWNER, CREEP_OWNER, type ResolvedName, type ResolvedObjectSet, type ResolvedObjectSets, type WorldObject } from './objectSets';
import { KEPT_BRIDGE, KEPT_EDGE, KEPT_FARM, KEPT_FORD, KEPT_PAD, KEPT_RAMP, KEPT_ROUTE, KEPT_SITE, PARTS, createPointIndex, type PlacementGround } from './placementGround';
import { measureChamfer } from '../plan/planGrid';
import type { DetailLevel } from '../terrain/terrainPlanSettings';

export interface DetailOptions {
  objects: ResolvedObjectSets;
  level: DetailLevel;
  hasSites: boolean;
  maxShrubs: number;
}

const FLAG_OFFSET = 110;

const MAX_FLAGS = 15;
const MAX_LAIRS = 12;

const ROCKS_PER_1000: Record<DetailLevel, number> = { low: 0.4, medium: 0.6, high: 0.9 };
const CLUSTER_SIZE: [number, number] = [5, 10];
const CLUSTER_RADIUS: [number, number] = [18, 45];

const STONE_SCALE: [number, number] = [0.5, 0.95];
const PEBBLE_SCALE: [number, number] = [0.4, 0.6];

const REED_CLUMPS: Record<DetailLevel, number> = { low: 0.015, medium: 0.03, high: 0.05 };
const CLUMP_SIZE: [number, number] = [2, 5];

const TUFT_CHANCE = 0.15;
const TUFT_REACH: [number, number] = [8, 22];

const RUBBLE: [number, number] = [1, 3];
const RUBBLE_REACH: [number, number] = [14, 34];

const RUIN_SPOTS: Record<DetailLevel, number> = { low: 1, medium: 3, high: 5 };

const SOUNDS: Record<DetailLevel, number> = { low: 6, medium: 12, high: 20 };
const CRITTERS: Record<DetailLevel, number> = { low: 2, medium: 4, high: 7 };
const SOUND_GAP = 350;
const CRITTER_GAP = 150;

const FISH: Record<DetailLevel, number> = { low: 2, medium: 4, high: 7 };
const DUCKS: Record<DetailLevel, number> = { low: 1, medium: 2, high: 3 };
const RIPPLES: Record<DetailLevel, number> = { low: 6, medium: 14, high: 24 };

const FOOTPRINT_STEP = 32;
const FOOTPRINT_BANK = 90;

const FORD_BOULDERS: [number, number] = [3, 5];
const FORD_PEBBLES: Record<DetailLevel, number> = { low: 2, medium: 4, high: 6 };

export const FISH_HEIGHT = 9;

const SHALLOW_REACH = 1.6;
const DEEP_REACH = 4;

const pickWeighted = (list: readonly ResolvedName[], random: Random): ResolvedName | undefined => {
  const total = list.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = random.next() * total;

  for (const entry of list) {
    roll -= entry.weight;
    if (roll < 0) {
      return entry;
    }
  }
  return list[list.length - 1];
};

const within = ([low, high]: [number, number], share: number) => low + (high - low) * share;

export const planDetails = (terrain: ShapedTerrain, ground: PlacementGround, options: DetailOptions): WorldObject[] => {
  const { settings, graph, terraces } = terrain;
  const siteAnchors = graph.anchors;
  const anchors = terrain.hasNaturalDetails ? toPlainAnchors(siteAnchors) : siteAnchors;
  const { level } = options;
  const random = createRandom(settings.seed, 0xde7a);
  const isSymmetric = anchors.imageKind !== 'none';
  const objects: WorldObject[] = [];
  const taken = createPointIndex(50);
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
  const toCentre = (point: WorldPoint) => Math.atan2(siteAnchors.imageCentre[1] - point[1], siteAnchors.imageCentre[0] - point[0]);
  const cellAt = (point: WorldPoint) => ground.getCell(point);
  const isOpen = (point: WorldPoint, kept: number, slope = 0.45) => {
    const cell = cellAt(point);

    return cell >= 0 && ground.walkable[cell] === 1 && !ground.wet[cell] && !(ground.kept[cell] & kept) && ground.slopes[cell] <= slope;
  };

  if (options.hasSites && settings.players >= 2) {
    let flags = 0;
    let lairs = 0;

    const canonicalOf = (point: WorldPoint) => siteAnchors.getImages(...point).find((image) => siteAnchors.isCanonical(...image)) ?? point;
    const keyOf = (point: WorldPoint) => canonicalOf(point).map((value) => Math.round(value / 10)).join(',');
    const sites = graph.places.filter((place) => (place.kind === 'creep' || place.kind === 'expansion' || place.kind === 'centre') && isOpen(place.point, 0, 0.3));
    const hasCaptureSite = sites.some((place) => place.kind !== 'creep');
    const creepKeys = [...new Set(sites.filter((place) => place.kind === 'creep').map((place) => keyOf(place.point)))].sort();

    for (const place of sites) {
      const isCreep = place.kind === 'creep' && (hasCaptureSite || creepKeys.indexOf(keyOf(place.point)) % 2 === 1);

      if ((isCreep && lairs >= MAX_LAIRS) || (!isCreep && flags >= MAX_FLAGS)) {
        continue;
      }
      const canonical = canonicalOf(place.point);
      const pickRandom = createRandom(hashPoint(Math.round(canonical[0] / 10), Math.round(canonical[1] / 10), settings.seed), 0x5173);
      const set = setOf(place.point);
      const pick = set && pickWeighted(isCreep ? set.creep : set.capture, pickRandom);

      if (!pick || (!isCreep && !shared.flag)) {
        continue;
      }
      const facing = toCentre(place.point);
      const flag = [0, 1, -1, 2, -2, 4]
        .map((turn): WorldPoint => [place.point[0] + Math.cos(facing + (turn * Math.PI) / 4) * FLAG_OFFSET, place.point[1] + Math.sin(facing + (turn * Math.PI) / 4) * FLAG_OFFSET])
        .find((point) => isOpen(point, KEPT_PAD | KEPT_FARM | KEPT_RAMP, 0.4));

      if (!isCreep && !flag) {
        continue;
      }
      lay(pick.template, isCreep ? 'creep' : 'capture', [place.point], () => facing, undefined, isCreep ? CREEP_OWNER : CAPTURE_OWNER);
      if (isCreep) {
        lairs++;
      } else {
        lay(shared.flag!.template, 'flag', [flag!], () => facing, undefined, CAPTURE_OWNER);
        flags++;
      }
    }
  }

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
  const reedClumps = Math.round(shallows.length * REED_CLUMPS[level]);
  let reeds = 0;

  for (let tries = 0; tries < reedClumps * 4 && reedClumps && reeds < options.maxShrubs; tries++) {
    const centre = ground.getCentre(shallows[Math.floor(random.next() * shallows.length)]);

    if (!anchors.isCanonical(...centre) || !taken.isClear(centre, 40)) {
      continue;
    }
    const set = setOf(centre);
    const size = Math.round(within(CLUMP_SIZE, random.next()));

    for (let reed = 0; reed < size; reed++) {
      const angle = random.next() * Math.PI * 2;
      const point: WorldPoint = [centre[0] + Math.cos(angle) * random.next() * 18, centre[1] + Math.sin(angle) * random.next() * 18];
      const images = imagesOf(point);
      const pick = set && pickWeighted(set.reed, random);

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
        const pick = set && pickWeighted(set.waterStone, random);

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
      const pick = set && pickWeighted(set.waterStone, random);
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
  const stonesWanted = (ROCKS_PER_1000[level] * playable) / 1000 - laidStones;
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
    const isCliffFoot = ground.toCliff[cell] >= 1 && ground.toCliff[cell] <= 3 && ground.toWalkable[cell] <= 2;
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
      const pick = set && pickWeighted(set.rock, random);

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
        const tuftPick = pickWeighted(tufts, random);

        if (tuftPick && imagesOf(tuft).every(isRockGround)) {
          lay(tuftPick.template, 'undergrowth', imagesOf(tuft), randomAngle(random), Math.round(within([0.8, 1.2], random.next()) * 100) / 100);
        }
      }
    }
    laidClusters += laid ? 1 : 0;
  }

  const topLayer = terraces.layerHeights.length - 1;
  let spots = 0;

  for (let tries = 0; tries < 2000 && spots < RUIN_SPOTS[level]; tries++) {
    const cell = Math.floor(random.next() * ground.width * ground.height);
    const point = ground.getCentre(cell);

    if (!anchors.isCanonical(...point) || !isOpen(point, KEPT_PAD | KEPT_FARM | KEPT_SITE | KEPT_RAMP | KEPT_ROUTE | KEPT_FORD | KEPT_EDGE, 0.2)) {
      continue;
    }
    const isViewpoint = ground.toCliff[cell] >= 2 && ground.toCliff[cell] <= 6 && terraces.layers[cell] >= Math.max(1, topLayer);
    const isBySite = ground.toRoute[cell] > 8 && graph.places.some((place) => place.kind !== 'start' && place.kind !== 'farm' && Math.hypot(place.point[0] - point[0], place.point[1] - point[1]) < place.radius + 250);

    const isQuiet = ground.toRoute[cell] > 12;

    if (!(isViewpoint || (isBySite && tries > 400) || (isQuiet && tries > 1200)) || !taken.isClear(point, 400)) {
      continue;
    }
    const set = setOf(point);
    const pieces = 2 + Math.floor(random.next() * 3);

    for (let piece = 0; piece < pieces; piece++) {
      const angle = random.next() * Math.PI * 2;
      const offset: WorldPoint = [point[0] + Math.cos(angle) * piece * 22, point[1] + Math.sin(angle) * piece * 22];
      const pick = set && pickWeighted(set.ruin, random);

      if (pick && imagesOf(offset).every((image) => isOpen(image, KEPT_PAD | KEPT_FARM | KEPT_SITE | KEPT_RAMP, 0.3))) {
        lay(pick.template, 'ruin', imagesOf(offset), randomAngle(random));
        const pieces = Math.round(within(RUBBLE, random.next()));

        for (let each = 0; each < pieces && set?.rock.length; each++) {
          const turn = random.next() * Math.PI * 2;
          const reach = within(RUBBLE_REACH, random.next());
          const rubble: WorldPoint = [offset[0] + Math.cos(turn) * reach, offset[1] + Math.sin(turn) * reach];
          const rubblePick = pickWeighted(set.rock, random);

          if (rubblePick && imagesOf(rubble).every((image) => isOpen(image, KEPT_PAD | KEPT_FARM | KEPT_SITE | KEPT_RAMP, 0.4))) {
            lay(rubblePick.template, 'rock', imagesOf(rubble), randomAngle(random), Math.round(within(PEBBLE_SCALE, random.next()) * 100) / 100);
          }
        }
      }
    }
    spots++;
  }

  const lifeSpots = (count: number, role: 'sound' | 'critter', gap: number) => {
    let laid = 0;

    for (let tries = 0; tries < count * 60 && laid < count; tries++) {
      const point = ground.getCentre(Math.floor(random.next() * ground.width * ground.height));
      const nearest = Math.min(Infinity, ...ground.starts.map(([sx, sy]) => Math.hypot(point[0] - sx, point[1] - sy)));

      if (!anchors.isCanonical(...point) || !isOpen(point, KEPT_PAD | KEPT_FARM | KEPT_SITE | KEPT_RAMP | KEPT_EDGE, 0.4) || nearest < 500 || !taken.isClear(point, gap)) {
        continue;
      }
      const set = setOf(point);
      const pick = set && pickWeighted(set[role], random);

      if (pick) {
        lay(pick.template, role, imagesOf(point), randomAngle(random));
        laid++;
      }
    }
  };

  lifeSpots(CRITTERS[level], 'critter', CRITTER_GAP);
  lifeSpots(SOUNDS[level], 'sound', SOUND_GAP);
  return objects;
};
