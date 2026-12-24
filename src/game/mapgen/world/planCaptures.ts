import { CELL_SIZE } from '../../../formats/map/mapGround';
import { l10n } from '../../../core/l10n';
import { pickWeighted } from '../../../core/pickWeighted';
import { findBiomeProfile } from '../biomes/biomeProfiles';
import { toPlainAnchors, type WorldPoint } from '../layoutAnchors';
import { createRandom, hashPoint } from '../noise';
import type { Place } from '../plan/planLayoutGraph';
import { forEachInDisc } from '../plan/planTerraces';
import { hasSketchSites } from '../sketch/sketchPlan';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { createObjectLayer, type ObjectLayer } from './createObjectLayer';
import type { RoomSearch } from './createRoomSearch';
import { CAPTURE_OWNER, CREEP_OWNER, type CaptureBuilding, type ResolvedObjectSet, type ResolvedObjectSets } from './objectSets';
import { KEPT_ALL, KEPT_BRIDGE, KEPT_FARM, KEPT_FORD, KEPT_PAD, KEPT_RAMP, KEPT_SITE, type PlacementGround } from './placementGround';
import { GARRISON_TOWER, SNOWY_GARRISON_TOWER } from './sceneKits';

export interface CaptureInput {
  terrain: ShapedTerrain;
  ground: PlacementGround;
  rooms: RoomSearch;
  objects: ResolvedObjectSets;
  layer: ObjectLayer;
}

const FLAG_OFFSETS: Readonly<Record<Exclude<CaptureBuilding, 'harbour'>, number>> = { outpost: 95, signalFire: 75, inn: 110 };

const FLAG_OFFSET = 110;

const MAX_FLAGS = 15;
const MAX_LAIRS = 12;

const LAIR_ROOM = 130;
const CAPTURE_ROOM = 80;

const FLAG_ROOM = 25;

const SITE_REACH = 300;
const LAIR_REACH = 900;

const MOVED_GAP = 500;
const SITE_GAP = 150;

const LAIR_GAP = 380;

const CONTESTED_GAP = 900;
const CONTESTED_REACH = 1800;

const CLEARINGS = { capture: 130, creep: 170, tower: 90 } as const;

const FLAG_TURNS = [0, 1, -1, 2, -2, 3, -3, 4];

export const layCaptures = ({ terrain, ground, rooms, objects, layer: mirrored }: CaptureInput, placed: WorldPoint[]): void => {
  const { graph, settings } = terrain;
  const { anchors } = graph;
  const { shared } = objects;
  const deck = createCaptureDeck(settings.seed);
  const single = createObjectLayer(toPlainAnchors(anchors), mirrored.objects);
  const getLayer = (place: Place) => (place.marker ? single : mirrored);
  let flags = 0;
  let lairs = 0;
  const held = new Set<CaptureBuilding | undefined>();
  const isFree = (point: WorldPoint, kept: number) => {
    const cell = ground.getCell(point);

    return cell >= 0 && !(ground.kept[cell] & kept);
  };
  const isApart = (images: readonly WorldPoint[], gap: number) =>
    images.every(([x, y], at) => placed.every(([px, py]) => Math.hypot(px - x, py - y) >= gap) && images.every(([ox, oy], other) => other === at || Math.hypot(ox - x, oy - y) >= gap));
  const toCentre = ([x, y]: WorldPoint) => Math.atan2(anchors.imageCentre[1] - y, anchors.imageCentre[0] - x);
  const findFlag = (layer: ObjectLayer, point: WorldPoint, facing: number, offset: number): WorldPoint | undefined =>
    FLAG_TURNS.map((turn) => facing + (turn * Math.PI) / 4)
      .map((angle): WorldPoint => [point[0] + Math.cos(angle) * offset, point[1] + Math.sin(angle) * offset])
      .find((flag) => layer.imagesOf(flag).every((image) => isFree(image, KEPT_PAD | KEPT_FARM | KEPT_RAMP | KEPT_BRIDGE) && rooms.getRoom(image) >= FLAG_ROOM));
  const keep = (images: readonly WorldPoint[], reach: number) => {
    for (const image of images) {
      placed.push(image);
      forEachInDisc(ground.grid, image, reach, (at) => (ground.kept[at] |= KEPT_SITE));
    }
  };
  const canonicalOf = (point: WorldPoint) => anchors.getImages(...point).find((image) => anchors.isCanonical(...image)) ?? point;

  const layLair = (place: Place, point: WorldPoint) => {
    const layer = getLayer(place);
    const pick = pickWeighted(getSet(objects, ground, point)?.creep ?? [], getRoll(point, settings.seed));
    const accept = (gap: number, kept: number) => (spot: WorldPoint) => {
      const images = layer.imagesOf(spot);

      return images.every((image) => rooms.getRoom(image) >= LAIR_ROOM && isFree(image, kept)) && isApart(images, gap);
    };
    const kept = KEPT_PAD | KEPT_FARM | KEPT_RAMP | KEPT_BRIDGE | KEPT_FORD;
    const spot =
      pick &&
      (rooms.findSpot(point, SITE_REACH, LAIR_ROOM, accept(place.marker ? SITE_GAP : LAIR_GAP, kept)) ?? (place.marker ? undefined : rooms.findSpot(point, LAIR_REACH, LAIR_ROOM, accept(MOVED_GAP, KEPT_ALL))));

    if (!spot || lairs >= MAX_LAIRS) {
      return;
    }
    const images = layer.imagesOf(spot);

    layer.lay(pick.template, 'creep', spot, toCentre(spot), { owner: CREEP_OWNER });
    lairs += images.length;
    keep(images, CLEARINGS.creep);
  };
  const takesCapture = (layer: ObjectLayer, spot: WorldPoint, offset: number, kept: number, gap: number) => {
    const images = layer.imagesOf(spot);

    return images.every((image) => rooms.getRoom(image) >= CAPTURE_ROOM && isFree(image, kept)) && isApart(images, gap) && !!findFlag(layer, spot, toCentre(spot), offset);
  };
  const build = (layer: ObjectLayer, template: string, spot: WorldPoint, offset: number) => {
    const facing = toCentre(spot);
    const images = layer.imagesOf(spot);

    layer.lay(template, 'capture', spot, facing, { owner: CAPTURE_OWNER });
    layer.lay(shared.flag!.template, 'flag', findFlag(layer, spot, facing, offset)!, facing, { owner: CAPTURE_OWNER });
    flags += images.length;
    keep(images, CLEARINGS.capture);
  };
  const layCapture = (place: Place, point: WorldPoint, turn: number) => {
    const layer = getLayer(place);
    const drawn = place.marker === 'outpost' || place.marker === 'inn' || place.marker === 'signalFire' ? place.marker : undefined;
    const kinds = [...(drawn ? [drawn] : []), ...Array.from(deck, (_, at) => deck[(turn + at) % deck.length])];
    const kind = kinds.find((each) => shared[each]);
    const building = kind ? shared[kind] : pickWeighted(getSet(objects, ground, point)?.capture ?? [], getRoll(point, settings.seed));

    if (!building || !shared.flag || flags >= MAX_FLAGS) {
      return;
    }
    const offset = kind ? FLAG_OFFSETS[kind] : FLAG_OFFSET;
    const spot = rooms.findSpot(point, SITE_REACH, CAPTURE_ROOM, (each) => takesCapture(layer, each, offset, KEPT_PAD | KEPT_FARM | KEPT_RAMP | KEPT_BRIDGE, place.marker ? SITE_GAP : MOVED_GAP / 2));

    if (spot) {
      build(layer, building.template, spot, offset);
      held.add(kind);
    }
  };

  const groups: { place: Place; point: WorldPoint }[] = [];

  for (const place of graph.places) {
    const point = place.marker ? place.point : canonicalOf(place.point);
    const isSite = place.kind === 'creep' || place.kind === 'expansion' || place.kind === 'centre';

    if (isSite && !groups.some((group) => getLayer(group.place).imagesOf(group.point).some(([x, y]) => Math.hypot(place.point[0] - x, place.point[1] - y) < SITE_GAP / 2))) {
      groups.push({ place, point });
    }
  }
  const captures = groups.filter(({ place }) => place.kind !== 'creep');
  const creeps = groups.filter(({ place }) => place.kind === 'creep');
  const isLairSite = (at: number) => captures.length > 0 || creeps[at].place.marker === 'lair' || at % 2 === 1;
  const turns = new Map<number, number>();
  const nextTurn = (owner: number) => {
    const turn = turns.get(owner) ?? 0;

    turns.set(owner, turn + 1);
    return turn;
  };

  captures.filter(({ place }) => place.owner >= 0).forEach(({ place, point }) => layCapture(place, point, nextTurn(place.owner)));
  turns.set(-1, Math.max(0, ...turns.values()));
  captures.filter(({ place }) => place.owner < 0).forEach(({ place, point }) => layCapture(place, point, nextTurn(-1)));
  creeps.forEach(({ place, point }, at) => (isLairSite(at) ? layLair(place, point) : layCapture(place, point, nextTurn(-1))));

  if (!shared.flag || (terrain.sketch && hasSketchSites(terrain.sketch))) {
    return;
  }
  for (const kind of new Set(deck)) {
    const building = shared[kind];

    if (building && !held.has(kind) && flags + mirrored.imagesOf([1, 1]).length <= MAX_FLAGS) {
      const isContested = ([x, y]: WorldPoint) => anchors.starts.every(([sx, sy]) => Math.hypot(sx - x, sy - y) >= CONTESTED_GAP);
      const spot = rooms.findSpot(anchors.imageCentre, CONTESTED_REACH, CAPTURE_ROOM, (each) => isContested(each) && takesCapture(mirrored, each, FLAG_OFFSETS[kind], KEPT_ALL, MOVED_GAP));

      if (spot) {
        build(mirrored, building.template, spot, FLAG_OFFSETS[kind]);
      }
    }
  }
};

const createCaptureDeck = (seed: number): Exclude<CaptureBuilding, 'harbour'>[] => {
  const random = createRandom(seed, 0x5173);
  const shuffled = (['outpost', 'signalFire', 'inn'] as const).map((kind) => ({ kind, roll: random.next() })).sort((a, b) => a.roll - b.roll).map(({ kind }) => kind);

  return [...shuffled, 'outpost', 'signalFire'];
};

const getSet = (objects: ResolvedObjectSets, ground: PlacementGround, point: WorldPoint): ResolvedObjectSet | undefined => {
  const cell = ground.getCell(point);

  return objects.sets[Math.min(objects.sets.length - 1, cell < 0 ? 0 : ground.biomes[cell])];
};

const getRoll = ([x, y]: WorldPoint, seed: number) => createRandom(hashPoint(Math.round(x / CELL_SIZE), Math.round(y / CELL_SIZE), seed), 0x5173).next();

const MAX_TOWERS = 6;

const TOWER_ROOM = 70;
const DRAWN_TOWER_ROOM = 45;
const DRAWN_TOWER_REACH = 250;

const TOWER_BAND: readonly [number, number] = [650, 1700];
const TOWER_GAP = 600;
const TOWER_SITE_GAP = 350;

const TOWER_ROADSIDE: readonly [number, number] = [6, 14];

const TOWER_TRIES = 1500;

const noteOnce = (terrain: ShapedTerrain, note: string) => {
  if (terrain.sketch && !terrain.sketch.notes.includes(note)) {
    terrain.sketch.notes.push(note);
  }
};

export const layTowers = ({ terrain, ground, rooms, objects, layer }: CaptureInput, placed: WorldPoint[]): WorldPoint[] => {
  const { settings, graph } = terrain;
  const { anchors } = graph;
  const towers: WorldPoint[] = [];
  const drawn = (terrain.sketch?.markers ?? []).filter(({ marker }) => marker === 'tower').map(({ point }) => point);
  const random = createRandom(settings.seed, 0x70e2);
  const { scenery } = objects;

  if (!scenery[GARRISON_TOWER.toLowerCase()] && !scenery[SNOWY_GARRISON_TOWER.toLowerCase()]) {
    drawn.forEach((_, at) => noteOnce(terrain, l10n.t('tower {0} is left out: the load order has no {1}', at + 1, GARRISON_TOWER)));
    return towers;
  }
  const layOn = (target: ObjectLayer, point: WorldPoint) => {
    const biome = getSet(objects, ground, point)?.id ?? '';
    const isSnowy = (findBiomeProfile(biome)?.base ?? biome) === 'snow';
    const [first, second] = isSnowy ? [SNOWY_GARRISON_TOWER, GARRISON_TOWER] : [GARRISON_TOWER, SNOWY_GARRISON_TOWER];
    const { template } = scenery[first.toLowerCase()] ?? scenery[second.toLowerCase()];

    target.lay(template, 'tower', point, random.next() * Math.PI * 2);
    for (const image of target.imagesOf(point)) {
      towers.push(image);
      placed.push(image);
      forEachInDisc(ground.grid, image, CLEARINGS.tower, (at) => (ground.kept[at] |= KEPT_SITE));
    }
  };
  const isFree = (point: WorldPoint, kept: number) => !(ground.kept[Math.max(0, ground.getCell(point))] & kept);

  if (drawn.length) {
    drawn.forEach((point, at) => {
      const spot = rooms.findSpot(point, DRAWN_TOWER_REACH, DRAWN_TOWER_ROOM, (each) => isFree(each, KEPT_PAD | KEPT_FARM | KEPT_RAMP | KEPT_BRIDGE) && placed.every(([x, y]) => Math.hypot(x - each[0], y - each[1]) >= SITE_GAP));

      if (spot) {
        layOn(createObjectLayer(toPlainAnchors(anchors), layer.objects), spot);
      } else {
        noteOnce(terrain, l10n.t('tower {0} has no open ground near it', at + 1));
      }
    });
    return towers;
  }
  if (settings.players < 2) {
    return towers;
  }
  const isSymmetric = anchors.imageKind !== 'none';

  for (const start of isSymmetric ? anchors.starts.slice(0, 1) : anchors.starts) {
    for (let tries = 0; tries < TOWER_TRIES && towers.length < MAX_TOWERS; tries++) {
      const angle = random.next() * Math.PI * 2;
      const distance = TOWER_BAND[0] + random.next() * (TOWER_BAND[1] - TOWER_BAND[0]);
      const point: WorldPoint = [start[0] + Math.cos(angle) * distance, start[1] + Math.sin(angle) * distance];
      const images = layer.imagesOf(point);
      const isRoadside = (image: WorldPoint) => {
        const cell = ground.getCell(image);

        return (
          cell >= 0 &&
          ground.toRoute[cell] >= TOWER_ROADSIDE[0] &&
          ground.toRoute[cell] <= TOWER_ROADSIDE[1] &&
          !(ground.kept[cell] & KEPT_ALL) &&
          rooms.getRoom(image) >= TOWER_ROOM &&
          towers.every(([x, y]) => Math.hypot(x - image[0], y - image[1]) >= TOWER_GAP) &&
          placed.every(([x, y]) => Math.hypot(x - image[0], y - image[1]) >= TOWER_SITE_GAP)
        );
      };

      if (images.every(isRoadside) && images.every(([x, y], at) => images.every(([ox, oy], other) => at === other || Math.hypot(ox - x, oy - y) >= TOWER_GAP))) {
        layOn(layer, point);
        break;
      }
    }
  }
  return towers;
};
