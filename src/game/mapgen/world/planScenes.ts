import { CELL_SIZE } from '../../../formats/map/mapGround';
import { pickWeighted } from '../../../core/pickWeighted';
import type { LayoutAnchors, WorldPoint } from '../layoutAnchors';
import { createRandom, type Random } from '../noise';
import { measureChamfer } from '../plan/planGrid';
import { forEachInDisc } from '../plan/planTerraces';
import type { DetailLevel } from '../terrain/terrainPlanSettings';
import type { ObjectLayer } from './createObjectLayer';
import type { RoomSearch } from './createRoomSearch';
import type { ObjectRole, ResolvedObjectSet, ResolvedObjectSets, WorldObject } from './objectSets';
import { KEPT_ALL, KEPT_ROUTE, KEPT_SITE, type PlacementGround } from './placementGround';
import { RUIN_LOOKS, layRuinLook, listRuinLooks, type RuinLook } from './ruinLooks';
import { drawOne, pickOne, within, type SceneFrame } from './sceneFrame';
import { layField, type PlannedField } from './layField';
import { BATTLE_REMAINS, BONES, CAMP_KITS, FARM_KITS, RUIN_KITS, WANDER_POINT, getBiomeScenes, type CampKit, type FarmKit, type FieldKit, type HerdKit, type RuinKit } from './sceneKits';

export interface SceneInput {
  ground: PlacementGround;
  rooms: RoomSearch;
  objects: ResolvedObjectSets;
  layer: ObjectLayer;
  anchors: LayoutAnchors;
  level: DetailLevel;
  seed: number;
  hasPeople: boolean;
  isDrawnForest?: (point: WorldPoint) => boolean;
  chosenBiomes: readonly string[];
}

const CHOSEN_PEOPLES: readonly string[] = ['shire'];

const VILLAGE_HOUSES = 4;
const MOST_FIELDS = 7;
const FIELD_CHANCES = [0.85, 0.45] as const;
const FIELD_SLOPE = 0.16;
const FIELD_START_GAP = 620;

const SCENES: Record<DetailLevel, number> = { low: 3, medium: 7, high: 11 };
const HERDS: Record<DetailLevel, number> = { low: 2, medium: 3, high: 5 };
const MEASURED_CELLS = 340 * 340;

const START_GAP = 800;
const PLACED_GAP = 380;
const SCENE_GAP = 550;
const HERD_GAP = 220;

const TRIES = 400;

const SCENE_WEIGHTS = { farms: 3, camps: 2, remains: 2 } as const;

const SCENE_CHANCES: Readonly<Record<keyof typeof SCENE_WEIGHTS | 'ruins', number>> = { ruins: 0.45, farms: 0.7, camps: 0.65, remains: 0.7 };

const GRAND_CHANCE = 0.14;
const REMNANT_CHANCE = 0.35;

const RUIN_SPOTS = 14;

const RUIN_CLEARING = 27;

const SUNK_SHARE = 0.65;
const PIECE_SINK: readonly [number, number] = [-8, -1];

const OVERGROWN_SHARE = 0.75;
const MOST_GROWTH = 3;
const GROWTH_REACH: readonly [number, number] = [9, 27];
const RUBBLE_STONE_CHANCE = 0.16;
const MOST_TOWER_RUBBLE = 3;

const RUIN_TREES: readonly [number, number] = [1, 4];
const RUIN_TREE_REACH: readonly [number, number] = [28, 125];

const RUIN_TRIES = 24;

const WATERSIDE_CHANCE = 0.5;
const WATERSIDE: readonly [number, number] = [10, 28];

const SUNKEN_CHANCE = 0.2;
const MAX_SUNKEN = 1;

const SUNKEN_REACH = 4;
const SUNKEN_SPREAD = 65;
const SUNKEN_SINK: readonly [number, number] = [-12, -3];

type SceneKind = keyof typeof SCENE_CHANCES;

const PIECE_CLEARING = 45;

const SCENE_ROOMS: Readonly<Record<keyof typeof SCENE_WEIGHTS, number>> = { farms: 120, camps: 110, remains: 60 };

const STAKE_SINK: readonly [number, number] = [-6, -3];

export const layScenes = (input: SceneInput, placed: WorldPoint[], towers: readonly WorldPoint[]): PlannedField[] => {
  const { ground, rooms, objects, layer, anchors, level } = input;
  const random = createRandom(input.seed, 0x5ce1);
  const { width, height, starts } = ground;
  const has = (template: string) => template.toLowerCase() in objects.scenery;
  const wanted = (rates: Record<DetailLevel, number>) => Math.max(1, Math.round((rates[level] * width * height) / MEASURED_CELLS));
  const setAt = (point: WorldPoint) => objects.sets[Math.min(objects.sets.length - 1, ground.biomes[Math.max(0, ground.getCell(point))])];
  const scenes: WorldPoint[] = [];
  const fields: PlannedField[] = [];
  const { isShallow, shallows } = readShallows(ground);
  const copies = layer.imagesOf([1, 1]).length;
  const tilling: { point: WorldPoint; kit: FieldKit; houses: number }[] = [];

  const createFrame = (point: WorldPoint, role: ObjectRole, base = random.next() * Math.PI * 2, mayDrown = false): SceneFrame => {
    const toWorld = (x: number, y: number): WorldPoint => [point[0] + Math.cos(base) * x - Math.sin(base) * y, point[1] + Math.sin(base) * x + Math.cos(base) * y];
    const isDrowned = (at: WorldPoint) => mayDrown && layer.imagesOf(at).every(isShallow);
    const isDry = (at: WorldPoint) => layer.imagesOf(at).every((image) => rooms.getRoom(image) >= CELL_SIZE * 1.5 && !(ground.kept[Math.max(0, ground.getCell(image))] & (KEPT_ALL & ~KEPT_SITE)));

    return {
      random,
      base,
      isFree(x, y) {
        const at = toWorld(x, y);

        return isDrowned(at) || isDry(at);
      },
      lay(template, x, y, angle, extra) {
        const at = toWorld(x, y);
        const drowned = isDrowned(at);

        if (!template || !(drowned || isDry(at))) {
          return false;
        }
        const sunk = role === 'ruin' && extra?.z === undefined && random.next() < SUNK_SHARE ? { ...extra, z: Math.round(within(PIECE_SINK, random.next())) } : extra;

        layer.lay(template, role, at, base + angle, drowned ? { z: Math.round(within(SUNKEN_SINK, random.next())) } : sunk);
        return true;
      },
    };
  };
  const findSpot = (room: number, gap: number, accept: (point: WorldPoint, cell: number) => boolean = () => true): WorldPoint | undefined => {
    for (let tries = 0; tries < TRIES; tries++) {
      const cell = Math.floor(random.next() * width * height);
      const point = ground.getCentre(cell);

      if (!anchors.isCanonical(...point) || rooms.getRoom(point) < room || input.isDrawnForest?.(point) || !accept(point, cell)) {
        continue;
      }
      const images = layer.imagesOf(point);
      const isFree = ([x, y]: WorldPoint, at: number) =>
        !(ground.kept[Math.max(0, ground.getCell([x, y]))] & KEPT_ALL) &&
        rooms.getRoom([x, y]) >= room &&
        starts.every(([sx, sy]) => Math.hypot(sx - x, sy - y) >= START_GAP) &&
        placed.every(([px, py]) => Math.hypot(px - x, py - y) >= Math.min(gap, PLACED_GAP)) &&
        scenes.every(([px, py]) => Math.hypot(px - x, py - y) >= gap) &&
        images.every(([ox, oy], other) => other === at || Math.hypot(ox - x, oy - y) >= gap);

      if (images.every(isFree)) {
        return point;
      }
    }
    return undefined;
  };
  const claim = (point: WorldPoint, pieces: readonly WorldObject[]) => {
    scenes.push(...layer.imagesOf(point));
    for (const { x, y, role } of pieces) {
      forEachInDisc(ground.grid, [x, y], role === 'ruin' ? RUIN_CLEARING : PIECE_CLEARING, (at) => (ground.kept[at] |= KEPT_SITE));
    }
  };
  const listRuinKits = (set: ResolvedObjectSet | undefined): RuinKit[] => {
    const kits = getBiomeScenes(set?.id ?? '')
      .ruins.map((name): RuinKit => {
        const kit: RuinKit = RUIN_KITS[name];

        return { walls: kit.walls.filter(({ template }) => has(template)), columns: kit.columns.filter(has), blocks: kit.blocks.filter(has), rubble: kit.rubble.filter(has), buildings: kit.buildings.filter(has), statues: kit.statues.filter(has) };
      })
      .filter((kit) => kit.walls.length + kit.blocks.length > 1);

    return kits.length || !set?.ruin.length ? kits : [{ walls: [], columns: [], blocks: set.ruin.map(({ template }) => template), rubble: set.rock.map(({ template }) => template), buildings: [], statues: [] }];
  };
  const cutField = (field: FieldKit): FieldKit => ({
    fence: field.fence,
    stacks: field.stacks.filter(has),
    crops: field.crops.map((crop) => ({ ...crop, plants: crop.plants.filter(has) })).filter((crop, at) => crop.plants.length || !field.crops[at].plants.length),
  });
  const layFields = () => {
    const isOpen = (at: WorldPoint) => {
      const cell = ground.getCell(at);

      return cell >= 0 && !ground.wet[cell] && ground.walkable[cell] === 1 && ground.slopes[cell] <= FIELD_SLOPE && !(ground.kept[cell] & KEPT_ALL) && !input.isDrawnForest?.(at) && starts.every(([x, y]) => Math.hypot(x - at[0], y - at[1]) >= FIELD_START_GAP);
    };

    if (tilling.reduce((sum, { houses }) => sum + houses, 0) < VILLAGE_HOUSES) {
      return;
    }
    for (const { point: farm, kit } of [...tilling].sort((a, b) => b.houses - a.houses)) {
      for (const chance of FIELD_CHANCES) {
        const before = layer.objects.length;
        const field = fields.length < MOST_FIELDS && random.next() < chance ? layField({ random, farm, kit, isOpen, createFrame: (centre) => createFrame(centre, 'field', 0) }) : undefined;

        if (!field) {
          break;
        }
        fields.push(field);
        claim(field.centre, layer.objects.slice(before));
        forEachInDisc(ground.grid, field.centre, Math.hypot(...field.half), (at) => (ground.kept[at] |= KEPT_SITE));
      }
    }
  };
  const listFarmKits = (set: ResolvedObjectSet | undefined): FarmKit[] =>
    (set && CHOSEN_PEOPLES.includes(set.id) && !input.chosenBiomes.includes(set.id) ? [] : getBiomeScenes(set?.id ?? '').farms)
      .map((name): FarmKit => {
        const kit: FarmKit = FARM_KITS[name];

        return { houses: kit.houses.filter(has), goods: kit.goods.filter(has), animals: kit.animals.filter(has), field: kit.field && has(kit.field.fence) ? cutField(kit.field) : undefined };
      })
      .filter((kit) => kit.houses.length);
  const listCampKits = (set: ResolvedObjectSet | undefined): CampKit[] =>
    getBiomeScenes(set?.id ?? '')
      .camps.map((name): CampKit => {
        const kit: CampKit = CAMP_KITS[name];

        return { tents: kit.tents.filter(has), stakes: kit.stakes.filter(has), fires: kit.fires.filter(has), goods: kit.goods.filter(has) };
      })
      .filter((kit) => kit.tents.length);
  const layRuinsAt = (look: RuinLook, point: WorldPoint): boolean => {
    const kit = pickOne(listRuinKits(setAt(point)).filter((each) => listRuinLooks(each, has).includes(look)), random);

    return kit ? layRuinLook(look, createFrame(point, 'ruin', undefined, true), kit, rooms.getRoom(point), has) : false;
  };
  const measureSite = (point: WorldPoint): number => {
    const cell = Math.max(0, ground.getCell(point));
    const [toWater, toCliff, toRoute] = [ground.toWater[cell], ground.toCliff[cell], ground.toRoute[cell]];
    const [middleX, middleY] = [anchors.size[0] / 2, anchors.size[1] / 2];

    return (
      Math.min(1.2, Math.max(0, ground.relief[cell] / 9)) +
      (toWater >= 9 && toWater <= 30 ? 0.8 : 0) +
      (toCliff >= 6 && toCliff <= 22 ? 0.8 : 0) +
      (toRoute >= 10 && toRoute <= 32 ? 0.5 : 0) +
      0.7 * Math.min(1, Math.hypot(point[0] - middleX, point[1] - middleY) / Math.min(middleX, middleY)) +
      random.next() * 0.9
    );
  };
  const overgrow = (point: WorldPoint, pieces: readonly WorldObject[], trees: number) => {
    const set = setAt(point);
    const isOpen = (at: WorldPoint) => layer.imagesOf(at).every((image) => rooms.getRoom(image) >= CELL_SIZE && !ground.wet[Math.max(0, ground.getCell(image))]);
    const grow = (from: readonly { template: string; weight: number }[], role: ObjectRole, [x, y]: WorldPoint, reach: readonly [number, number], scales: readonly [number, number], extra: { isHarvestable?: boolean } = {}) => {
      const angle = random.next() * Math.PI * 2;
      const away = within(reach, random.next());
      const at: WorldPoint = [x + Math.cos(angle) * away, y + Math.sin(angle) * away];
      const grown = pickWeighted(from, random.next());

      if (grown && isOpen(at)) {
        layer.lay(grown.template, role, at, random.next() * Math.PI * 2, { scale: Math.round(within(scales, random.next()) * 100) / 100, ...extra });
      }
    };

    if (!set) {
      return;
    }
    for (const { x, y } of pieces.filter((piece) => piece.role === 'ruin' && anchors.isCanonical(piece.x, piece.y))) {
      if (random.next() < OVERGROWN_SHARE) {
        for (let each = 1 + Math.floor(random.next() * MOST_GROWTH); each > 0; each--) {
          grow(set.undergrowth, 'undergrowth', [x, y], GROWTH_REACH, [0.75, 1.2]);
        }
      }
      if (random.next() < RUBBLE_STONE_CHANCE) {
        grow(set.rock, 'rock', [x, y], GROWTH_REACH, [0.3, 0.6]);
      }
    }
    for (let each = trees; each > 0; each--) {
      const tree = pickWeighted([...set.tree, ...set.deadTree], random.next());

      if (tree) {
        grow([tree], 'tree', point, RUIN_TREE_REACH, [0.85, 1.15], { isHarvestable: tree.isHarvestable });
      }
    }
  };
  const findRuinSpot = (look: RuinLook): WorldPoint | undefined => {
    const { room, reach } = RUIN_LOOKS[look];
    const isOffWay = (cell: number) => ground.toRoute[cell] > (look === 'town' ? 6 : Math.min(room, reach) / CELL_SIZE);
    const byWater = look === 'town' && random.next() < WATERSIDE_CHANCE ? findSpot(room, SCENE_GAP, (_, cell) => isOffWay(cell) && ground.toWater[cell] >= WATERSIDE[0] && ground.toWater[cell] <= WATERSIDE[1]) : undefined;

    if (byWater) {
      return byWater;
    }
    const spots = Array.from({ length: RUIN_SPOTS }, () => findSpot(room, SCENE_GAP, (_, cell) => isOffWay(cell))).filter((point) => point !== undefined);

    return spots.map((point) => ({ point, worth: measureSite(point) })).sort((a, b) => b.worth - a.worth)[0]?.point;
  };
  const layScene = (kind: keyof typeof SCENE_WEIGHTS, point: WorldPoint): boolean => {
    const set = setAt(point);

    switch (kind) {
      case 'farms': {
        const kit = pickOne(listFarmKits(set), random);

        const frame = createFrame(point, 'house');
        const before = layer.objects.length;

        if (!kit || !layFarm(frame, kit)) {
          return false;
        }
        layAnimals(createFrame(point, 'critter', frame.base), kit.animals, [2, 3], 85, has(WANDER_POINT));
        if (kit.field && copies === 1) {
          tilling.push({ point, kit: kit.field, houses: layer.objects.slice(before).filter(({ role }) => role === 'house').length });
        }
        return true;
      }
      case 'camps': {
        const kit = pickOne(listCampKits(set), random);

        return kit ? layCamp(createFrame(point, 'camp'), kit) : false;
      }
      default:
        return layRemains(createFrame(point, 'camp'), has);
    }
  };

  const towerStones = new Set<string>();

  for (const tower of towers.filter((point) => anchors.isCanonical(...point))) {
    const kit = pickOne(listRuinKits(setAt(tower)), random);
    const stones = kit ? [...kit.columns, ...kit.blocks] : [];
    const frame = createFrame(tower, 'ruin');
    const before = layer.objects.length;
    const from = random.next() * Math.PI * 2;

    for (let each = 0, count = Math.floor(random.next() * (MOST_TOWER_RUBBLE + 1)); each < count; each++) {
      const angle = from + (random.next() - 0.5) * 1.8;
      const reach = 38 + random.next() * 30;
      const unused = stones.filter((stone) => !towerStones.has(stone));
      const stone = pickOne(unused.length ? unused : stones, random);

      if (stone && frame.lay(stone, Math.cos(angle) * reach, Math.sin(angle) * reach, random.next() * Math.PI * 2)) {
        towerStones.add(stone);
      }
    }
    overgrow(tower, layer.objects.slice(before), 0);
  }

  const count = wanted(SCENES);
  const lacking = (['farms', 'camps'] as const).filter((kind) => !input.hasPeople || !objects.sets.some((set) => (kind === 'farms' ? listFarmKits(set) : listCampKits(set)).length));
  const unlucky = (Object.keys(SCENE_CHANCES) as SceneKind[]).filter((kind) => random.next() >= SCENE_CHANCES[kind]);
  const failed = new Set<SceneKind>([...lacking, ...unlucky]);
  const held = new Set<SceneKind>();

  if (!failed.has('ruins')) {
    const known = new Set(objects.sets.flatMap((set) => listRuinKits(set).flatMap((kit) => listRuinLooks(kit, has))));
    const settle = (look: RuinLook) => {
      for (let tries = 0; tries < RUIN_TRIES; tries++) {
        const point = findRuinSpot(look);
        const before = layer.objects.length;

        if (!point) {
          break;
        }
        if (layRuinsAt(look, point)) {
          const pieces = layer.objects.slice(before);

          overgrow(point, pieces, Math.round(within(RUIN_TREES, random.next())));
          claim(point, pieces);
          held.add('ruins');
          break;
        }
        layer.objects.splice(before);
      }
    };

    pickRuinLooks(known, random).forEach(settle);
    if (!held.has('ruins') && known.has('strewn')) {
      settle('strewn');
    }
    failed.add('ruins');
  }
  for (let laid = 0, tries = 0; laid < count && tries < count * 4; tries++) {
    const kinds = (['farms', 'camps', 'remains'] as const).filter((each) => !failed.has(each));
    const kind = kinds.find((each) => each !== 'remains' && !held.has(each) && tries < count * 2) ?? pickKind(kinds, random);

    if (!kind) {
      break;
    }
    const point = findSpot(SCENE_ROOMS[kind], SCENE_GAP, (_, cell) => (kind === 'remains' ? ground.toRoute[cell] < 16 : ground.toRoute[cell] > SCENE_ROOMS[kind] / CELL_SIZE));

    const before = layer.objects.length;

    if (!point) {
      failed.add(kind);
    } else if (layScene(kind, point)) {
      claim(point, layer.objects.slice(before));
      held.add(kind);
      laid += copies;
    }
  }

  layFields();

  if (random.next() < SUNKEN_CHANCE) {
    laySunkenRuins(input, shallows, isShallow, random, (point) => pickOne(listRuinKits(setAt(point)), random), (point) => scenes.push(point));
  }

  for (let laid = 0, tries = 0; laid < wanted(HERDS) && tries < wanted(HERDS) * 3; tries++) {
    const point = findSpot(40, HERD_GAP);

    if (!point) {
      break;
    }
    const set = setAt(point);
    const known = getBiomeScenes(set?.id ?? '')
      .herds.map((kit): HerdKit => ({ ...kit, templates: kit.templates.filter(has) }))
      .filter((kit) => kit.templates.length);
    const herds = known.length ? known : [{ templates: (set?.critter ?? []).map(({ template }) => template), size: [2, 4] as const }];
    const herd = pickOne(herds, random);

    if (herd?.templates.length) {
      const nearShore = /egret/i.test(herd.templates[0]) ? findSpot(20, HERD_GAP, (_, cell) => ground.toWater[cell] < 8) : point;
      const spot = nearShore ?? point;

      layAnimals(createFrame(spot, 'critter'), herd.templates, herd.size, 0, has(WANDER_POINT));
      layer.imagesOf(spot).forEach((image) => scenes.push(image));
      laid += copies;
    }
  }
  placed.push(...scenes);
  return fields;
};

const readShallows = ({ width, height, wet, kept, getCell }: PlacementGround) => {
  const toDry = measureChamfer(wet, width, height, 0);

  return {
    shallows: [...wet.keys()].filter((cell) => wet[cell] && toDry[cell] >= 2 && toDry[cell] <= SUNKEN_REACH),
    isShallow: (point: WorldPoint): boolean => {
      const cell = getCell(point);

      return cell >= 0 && wet[cell] === 1 && toDry[cell] <= SUNKEN_REACH && !(kept[cell] & (KEPT_ALL & ~(KEPT_ROUTE | KEPT_SITE)));
    },
  };
};

const pickRuinLooks = (known: ReadonlySet<RuinLook>, random: Random): RuinLook[] => {
  const pick = (from: readonly RuinLook[]) => {
    let left = random.next() * from.reduce((sum, look) => sum + RUIN_LOOKS[look].weight, 0);

    return from.find((look) => (left -= RUIN_LOOKS[look].weight) < 0) ?? from.at(-1);
  };
  const isGrand = random.next() < GRAND_CHANCE;
  const main = (isGrand ? pick([...known].filter((look) => RUIN_LOOKS[look].isGrand)) : undefined) ?? pick([...known].filter((look) => !RUIN_LOOKS[look].isGrand));
  const picked = main ? [main] : [];

  return main && !RUIN_LOOKS[main].isRemnant && known.has('remnant') && random.next() < REMNANT_CHANCE ? [...picked, 'remnant'] : picked;
};

const laySunkenRuins = ({ ground, layer, anchors }: SceneInput, shallows: readonly number[], isShallow: (point: WorldPoint) => boolean, random: Random, pickKit: (point: WorldPoint) => RuinKit | undefined, claim: (point: WorldPoint) => void) => {
  const { starts } = ground;
  const places = 1 + Math.floor(random.next() * MAX_SUNKEN);
  const laid: WorldPoint[] = [];

  for (let tries = 0; tries < TRIES && laid.length < places && shallows.length; tries++) {
    const point = ground.getCentre(shallows[Math.floor(random.next() * shallows.length)]);
    const [x, y] = point;
    const isClear = isShallow(point) && anchors.isCanonical(x, y) && starts.every(([sx, sy]) => Math.hypot(sx - x, sy - y) >= START_GAP) && laid.every(([lx, ly]) => Math.hypot(lx - x, ly - y) >= SCENE_GAP);
    const kit = isClear ? pickKit(point) : undefined;

    if (!kit) {
      continue;
    }
    const pieces = [...kit.walls.map(({ template }) => template), ...kit.columns, ...kit.blocks];
    const base = random.next() * Math.PI * 2;
    const count = 3 + Math.floor(random.next() * 4);
    let stood = 0;

    for (let piece = 0; piece < count * 4 && stood < count; piece++) {
      const angle = random.next() * Math.PI * 2;
      const reach = Math.sqrt(random.next()) * SUNKEN_SPREAD;
      const at: WorldPoint = [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
      const next = Math.floor(random.next() * pieces.length);
      const template = pieces[next];

      if (template && layer.imagesOf(at).every(isShallow)) {
        pieces.splice(next, 1);
        layer.lay(template, 'ruin', at, base + (Math.floor(random.next() * 4) * Math.PI) / 2 + (random.next() - 0.5) * 0.4, { z: Math.round(within(SUNKEN_SINK, random.next())) });
        stood++;
      }
    }
    if (stood) {
      laid.push(point);
      layer.imagesOf(point).forEach(claim);
    }
  }
};

const pickKind = (kinds: readonly (keyof typeof SCENE_WEIGHTS)[], random: Random): keyof typeof SCENE_WEIGHTS | undefined => {
  const total = kinds.reduce((sum, kind) => sum + SCENE_WEIGHTS[kind], 0);
  let left = random.next() * total;

  return kinds.find((kind) => (left -= SCENE_WEIGHTS[kind]) < 0) ?? kinds.at(-1);
};

const layFarm = (frame: SceneFrame, kit: FarmKit): boolean => {
  const { random } = frame;
  const houses = 1 + Math.floor(random.next() * 2.6);
  let laid = 0;

  for (let each = 0; each < houses; each++) {
    const angle = (each * Math.PI) / 2;
    const reach = 80 + random.next() * 18;

    laid += frame.lay(pickOne(kit.houses, random), Math.cos(angle) * reach, Math.sin(angle) * reach, angle + Math.PI + (random.next() - 0.5) * 0.25) ? 1 : 0;
  }
  if (!laid) {
    return false;
  }
  const goods = 5 + Math.floor(random.next() * 4);

  for (let each = 0; each < goods; ) {
    const angle = random.next() * Math.PI * 2;
    const reach = 28 + random.next() * 45;
    const heap = 1 + Math.floor(random.next() * 3);
    const isInHouse = Array.from({ length: houses }, (_, house) => (house * Math.PI) / 2).some((front) => reach > 35 && Math.abs(Math.atan2(Math.sin(angle - front), Math.cos(angle - front))) < 0.8);

    for (let piece = 0; piece < heap; piece++) {
      if (!isInHouse) {
        frame.lay(pickOne(kit.goods, random), Math.cos(angle) * reach + (random.next() - 0.5) * 28, Math.sin(angle) * reach + (random.next() - 0.5) * 28, random.next() * Math.PI * 2);
      }
    }
    each += heap;
  }
  return true;
};

const layCamp = (frame: SceneFrame, kit: CampKit): boolean => {
  const { random } = frame;
  const tents = 3 + Math.floor(random.next() * 3);
  let laid = 0;

  frame.lay(pickOne(kit.fires, random), 0, 0, 0);
  for (let each = 0; each < tents; each++) {
    const angle = ((each + (random.next() - 0.5) * 0.35) / (tents + 1)) * Math.PI * 2;
    const reach = 68 + random.next() * 18;

    laid += frame.lay(pickOne(kit.tents, random), Math.cos(angle) * reach, Math.sin(angle) * reach, angle + Math.PI + (random.next() - 0.5) * 0.4) ? 1 : 0;
  }
  if (!laid) {
    return false;
  }
  for (let each = 0; each < 5; each++) {
    const angle = random.next() * Math.PI * 2;
    const reach = 24 + random.next() * 20;

    frame.lay(pickOne(kit.goods, random), Math.cos(angle) * reach, Math.sin(angle) * reach, random.next() * Math.PI * 2);
  }
  if (kit.stakes.length) {
    const from = random.next() * Math.PI * 2;
    const stakes = 5 + Math.floor(random.next() * 4);

    for (let each = 0; each < stakes; each++) {
      const angle = from + each * 0.24;

      frame.lay(pickOne(kit.stakes, random), Math.cos(angle) * 118, Math.sin(angle) * 118, angle + (random.next() - 0.5) * 0.2, { z: Math.round(within(STAKE_SINK, random.next())) });
    }
  }
  return true;
};

const BATTLE_CHANCE = 0.45;

const layBattle = (frame: SceneFrame, has: (template: string) => boolean): boolean => {
  const { random } = frame;
  const dead = BATTLE_REMAINS.dead.filter(has);
  const barricades = BATTLE_REMAINS.barricades.filter(has);
  const arms = BATTLE_REMAINS.arms.filter(has);

  if (!dead.length || !barricades.length) {
    return false;
  }
  for (let each = -1; each <= 1; each++) {
    frame.lay(pickOne(barricades, random), (random.next() - 0.5) * 16, each * 48 + (random.next() - 0.5) * 12, Math.PI / 2 + (random.next() - 0.5) * 0.5, { z: Math.round(within(STAKE_SINK, random.next())) });
  }
  let laid = 0;

  for (let each = 3 + Math.floor(random.next() * 3); each > 0; each--) {
    laid += frame.lay(drawOne(dead, frame), 18 + random.next() * 55, (random.next() - 0.5) * 120, random.next() * Math.PI * 2) ? 1 : 0;
  }
  for (let each = 1 + Math.floor(random.next() * 2); each > 0; each--) {
    frame.lay(pickOne(arms, random), -20 - random.next() * 25, (random.next() - 0.5) * 100, random.next() * Math.PI * 2);
  }
  return laid > 0;
};

const layRemains = (frame: SceneFrame, has: (template: string) => boolean): boolean => {
  const { random } = frame;

  if (random.next() < BATTLE_CHANCE && layBattle(frame, has)) {
    return true;
  }
  const wreck = pickOne(['CartWreck', 'CartWreck', 'CatapultWreck01'].filter(has), random);
  const bones = [...BONES, 'Skeleton', 'Skeleton', 'CartPiece', 'BrokenFurniture'].filter(has);

  if (!wreck && !bones.length) {
    return false;
  }
  const pieces = 4 + Math.floor(random.next() * 4);

  frame.lay(wreck, 0, 0, 0);
  for (let each = 0; each < pieces; each++) {
    const angle = random.next() * Math.PI * 2;
    const reach = 22 + random.next() * 45;

    frame.lay(pickOne(bones, random), Math.cos(angle) * reach, Math.sin(angle) * reach, random.next() * Math.PI * 2);
  }
  return true;
};

const layAnimals = (frame: SceneFrame, animals: readonly string[], size: readonly [number, number], offset: number, hasWanderPoint: boolean): void => {
  const { random } = frame;
  const count = Math.round(within(size, random.next()));
  const away = offset ? -Math.PI / 2 + (random.next() - 0.5) * 0.8 : 0;
  const [x, y] = [Math.cos(away) * offset, Math.sin(away) * offset];

  if (!animals.length) {
    return;
  }
  const species = offset ? [pickOne(animals, random)!] : animals;
  let laid = 0;

  for (let each = 0; each < count; each++) {
    const angle = random.next() * Math.PI * 2;
    const reach = 12 + random.next() * (offset ? 22 : 45);

    laid += frame.lay(species[each % species.length], x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, random.next() * Math.PI * 2) ? 1 : 0;
  }
  if (laid && hasWanderPoint) {
    frame.lay(WANDER_POINT, x, y, 0);
  }
};
