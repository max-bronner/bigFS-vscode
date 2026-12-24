import { CELL_SIZE } from '../../../formats/map/mapGround';
import { pickWeighted } from '../../../core/pickWeighted';
import { isDressedStretch } from '../dressedStretches';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom, type Random } from '../noise';
import { getStageSeed } from '../plan/stageSeeds';
import { getStoneRadius, settleStone } from '../settleStone';
import type { CliffShore } from '../terrain/listCliffShores';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { CIVILIAN_OWNER, type ResolvedObjectSets, type WorldObject } from './objectSets';
import { KEPT_ALL, type PlacementGround } from './placementGround';
import { LEANING_TREE, STANDING_ROCKS } from './sceneKits';

const BOULDER_CHANCE = 0.7;
const PILLAR_CHANCE = 0.1;

const BARE_DRESSING = 0.12;

const DEBRIS: readonly [number, number] = [1, 4];
const DEBRIS_SCALES: readonly [number, number] = [0.25, 0.45];
const DEBRIS_REACH = 90;

const BOULDERS: readonly [number, number] = [2, 5];
const BOULDER_ALONG = 38;
const BOULDER_OUT: readonly [number, number] = [-4, 26];
const BOULDER_SCALES: readonly [number, number] = [0.6, 1.6];

const BOULDER_DEPTH = 9;

const PILLAR_SCALES: readonly [number, number] = [0.8, 1.4];

const INLAND_REACH = 130;
const INLAND_STEP = 5;

const LEDGE_SHARES: readonly [number, number] = [0.18, 0.86];

const PLANT_SLOPE = 0.55;

const LEDGE_CHANCE = 0.8;
const TUFT_CHANCE = 0.6;
const SHRUB_CHANCE = 0.36;
const STONE_CHANCE = 0.22;
const TREE_CHANCE = 0.34;

const FACE_CHANCE = 0.55;
const MOST_FACE = 3;
const FACE_SHARES: readonly [number, number] = [0.2, 0.92];

const LEDGE_STONE_CHANCE = 0.4;
const LEDGE_STONES: readonly [number, number] = [1, 3];
const LEDGE_SCALES: readonly [number, number] = [0.28, 0.5];

const LEANING_BIOMES: ReadonlySet<string> = new Set(['temperate', 'woodland', 'ithilien', 'lorien', 'fangorn', 'mirkwood', 'shire', 'belfalas', 'dale', 'rhun', 'dunland', 'rohan']);
const LEAN_SWAY = 0.3;

const SCREE_CHANCE = 0.75;
const SCREE_STONES: readonly [number, number] = [2, 4];
const SCREE_SCALES: readonly [number, number] = [0.45, 0.95];
const SCREE_LEAD_SCALES: readonly [number, number] = [1.1, 1.5];
const FOOT_SHRUB_CHANCE = 0.6;

const LEAST_CLIFF = 28;
const CLIFF_GAP = 58;
const SEA_GAP = 150;

const CELLS_EACH = 850;

const FACE_SLOPE = 0.95;
const FOOT_SLOPE = 0.5;
const FOOT_SEARCH = 130;

const BUSHES = /shrub|bush|fern/i;

const TREE_GAP = 140;
const TREE_BACK = 6;

const listInlandCliffs = ({ ground, settings, cliffShores = [] }: ShapedTerrain, random: Random): Omit<CliffShore, 'turn'>[] => {
  const heightAt = (point: WorldPoint) => ground.getHeight(...point);
  const found: Omit<CliffShore, 'turn'>[] = [];
  const buckets = new Map<string, WorldPoint[]>();
  const keyOf = ([x, y]: WorldPoint, dx = 0, dy = 0) => `${Math.floor(x / CLIFF_GAP) + dx},${Math.floor(y / CLIFF_GAP) + dy}`;
  const isApart = (point: WorldPoint) => [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => (buckets.get(keyOf(point, dx, dy)) ?? []).every(([x, y]) => Math.hypot(x - point[0], y - point[1]) >= CLIFF_GAP)));
  const [columns, rows] = [settings.width - 2 * settings.border, settings.height - 2 * settings.border];
  const most = Math.round((columns * rows) / CELLS_EACH);

  for (let tries = 0; tries < columns * rows * 0.25 && found.length < most; tries++) {
    const on: WorldPoint = [random.next() * columns * CELL_SIZE, random.next() * rows * CELL_SIZE];
    const dx = heightAt([on[0] + CELL_SIZE, on[1]]) - heightAt([on[0] - CELL_SIZE, on[1]]);
    const dy = heightAt([on[0], on[1] + CELL_SIZE]) - heightAt([on[0], on[1] - CELL_SIZE]);
    const slope = Math.hypot(dx, dy) / (2 * CELL_SIZE);

    if (slope < FACE_SLOPE || ground.getEdgeDistance(...on) < 0) {
      continue;
    }
    const length = Math.hypot(dx, dy);
    const normal: WorldPoint = [-dx / length, -dy / length];
    const at = (out: number): WorldPoint => [on[0] + normal[0] * out, on[1] + normal[1] * out];
    let foot = 0;

    while (foot < FOOT_SEARCH && getSlope(heightAt, at(foot)) >= FOOT_SLOPE) {
      foot += INLAND_STEP;
    }
    let top = heightAt(on);

    for (let inland = INLAND_STEP; inland <= INLAND_REACH; inland += INLAND_STEP) {
      top = Math.max(top, heightAt(at(-inland)));
    }
    const point = at(foot);
    const height = top - heightAt(point);

    if (foot < FOOT_SEARCH && height >= LEAST_CLIFF && isApart(point) && cliffShores.every((shore) => Math.hypot(shore.point[0] - point[0], shore.point[1] - point[1]) > SEA_GAP)) {
      buckets.set(keyOf(point), [...(buckets.get(keyOf(point)) ?? []), point]);
      found.push({ point, normal, height });
    }
  }
  return found;
};

export const dressCliffs = (terrain: ShapedTerrain, ground: PlacementGround, objects: ResolvedObjectSets, placed: readonly WorldObject[]): WorldObject[] => {
  const random = createRandom(terrain.settings.seed, 0xc11d);
  const sea = terrain.water.standing.find(({ kind }) => kind === 'sea');
  const dressed: WorldObject[] = [];
  const trees: WorldPoint[] = [];
  const within = ([least, most]: readonly [number, number]) => least + (most - least) * random.next();
  const heightAt = (point: WorldPoint) => terrain.ground.getHeight(...point);
  const buildings = placed.filter(({ role }) => role === 'capture' || role === 'flag' || role === 'creep' || role === 'tower');
  const isClear = (point: WorldPoint) => {
    const cell = ground.getCell(point);

    return cell >= 0 && !(ground.kept[cell] & KEPT_ALL) && buildings.every(({ x, y }) => Math.hypot(x - point[0], y - point[1]) > 180);
  };
  const isDry = (point: WorldPoint) => {
    const cell = ground.getCell(point);

    return cell >= 0 && !ground.wet[cell];
  };
  const setAt = (point: WorldPoint) => objects.sets[Math.min(objects.sets.length - 1, ground.biomes[Math.max(0, ground.getCell(point))])];
  const lay = (template: string, role: WorldObject['role'], [x, y]: WorldPoint, extra: Partial<WorldObject> = {}) =>
    dressed.push({ template, role, x: Math.round(x), y: Math.round(y), angle: random.next() * Math.PI * 2, owner: CIVILIAN_OWNER, ...extra });
  const layStone = (template: string, point: WorldPoint, scale: number) => {
    const rounded = Math.round(scale * 100) / 100;
    const sink = settleStone(heightAt, point, getStoneRadius(template) * rounded);

    if (sink !== undefined) {
      lay(template, 'rock', point, { scale: rounded, ...(sink && { z: sink }) });
    }
    return sink !== undefined;
  };
  const layPlants = (kind: RegExp, point: WorldPoint, spread: number, count: number, steepest = PLANT_SLOPE) => {
    const all = setAt(point)?.undergrowth ?? [];
    const own = all.filter(({ template }) => kind.test(template));
    const [plants, least] = own.length ? [own, 0.75] : [all, 0.5];

    for (let each = 0; each < count && plants.length; each++) {
      const at: WorldPoint = [point[0] + (random.next() - 0.5) * spread, point[1] + (random.next() - 0.5) * spread];

      if (getSlope(heightAt, at) <= steepest && heightAt(at) > (sea?.height ?? -Infinity) + 3 && isDry(at)) {
        lay(pickWeighted(plants, random.next())!.template, 'undergrowth', at, { scale: Math.round(within([least, least + 0.4]) * 100) / 100 });
      }
    }
  };

  const shores = sea ? (terrain.cliffShores ?? []).map((shore) => ({ ...shore, base: sea.height, isSea: true })) : [];

  for (const { point, normal, height, base, isSea } of [...shores, ...listInlandCliffs(terrain, random).map((cliff) => ({ ...cliff, base: heightAt(cliff.point), isSea: false }))]) {
    const at = (inland: number, along = 0): WorldPoint => [point[0] - normal[0] * inland - normal[1] * along, point[1] - normal[1] * inland + normal[0] * along];
    const set = setAt(at(60));

    if (!set || !isClear(point)) {
      continue;
    }
    const isDressed = isDressedStretch(point, getStageSeed(terrain.settings.seed, 'water'));
    const occurs = (chance: number) => random.next() < (isDressed ? chance : chance * BARE_DRESSING);
    const strew = (inland: number) => {
      for (let each = isDressed && set.rock.length ? Math.round(within(DEBRIS)) : 0; each > 0; each--) {
        const spot = at(inland - within([0, 20]), (random.next() - 0.5) * 2 * DEBRIS_REACH);

        if (isClear(spot) && (isSea ? heightAt(spot) > base - BOULDER_DEPTH : isDry(spot))) {
          layStone(pickWeighted(set.rock, random.next())!.template, spot, within(DEBRIS_SCALES));
        }
      }
    };
    if (!isSea && isDry(at(-8))) {
      if (set.rock.length && occurs(SCREE_CHANCE)) {
        const count = Math.round(within(SCREE_STONES));

        for (let each = 0; each < count; each++) {
          layStone(pickWeighted(set.rock, random.next())!.template, at(-within([0, 24]), (random.next() - 0.5) * 60), within(isDressed && !each ? SCREE_LEAD_SCALES : SCREE_SCALES));
        }
        strew(-8);
      }
      if (occurs(FOOT_SHRUB_CHANCE)) {
        layPlants(BUSHES, at(-within([4, 16])), 30, 1 + Math.floor(random.next() * 2));
      }
    }
    if (isSea && set.rock.length && occurs(BOULDER_CHANCE)) {
      const count = Math.round(within(BOULDERS));

      for (let each = 0; each < count; each++) {
        const spot = at(-within(BOULDER_OUT), (random.next() - 0.5) * 2 * BOULDER_ALONG);

        if (heightAt(spot) > base - BOULDER_DEPTH) {
          layStone(pickWeighted(set.rock, random.next())!.template, spot, within(each ? [BOULDER_SCALES[0], 0.9] : [1.1, BOULDER_SCALES[1]]));
        }
      }
      strew(-10);
    }
    const pillars = STANDING_ROCKS.filter((name) => name.toLowerCase() in objects.scenery);

    if (isSea && pillars.length && occurs(PILLAR_CHANCE)) {
      layStone(pillars[Math.floor(random.next() * pillars.length)], at(-within([6, 22]), (random.next() - 0.5) * 30), within(PILLAR_SCALES));
    }
    let brow: number | undefined;
    const ledges: number[] = [];
    const faces: number[] = [];

    for (let inland = 0; inland <= INLAND_REACH && brow === undefined; inland += INLAND_STEP) {
      const share = (heightAt(at(inland)) - base) / height;

      if (share > LEDGE_SHARES[1]) {
        brow = inland;
      } else if (share > LEDGE_SHARES[0] && getSlope(heightAt, at(inland)) < PLANT_SLOPE) {
        ledges.push(inland);
      } else if (share > FACE_SHARES[0] && share < FACE_SHARES[1]) {
        faces.push(inland);
      }
    }
    if (faces.length && occurs(FACE_CHANCE)) {
      for (let each = 1 + Math.floor(random.next() * MOST_FACE); each > 0; each--) {
        layPlants(BUSHES, at(faces[Math.floor(random.next() * faces.length)], (random.next() - 0.5) * 44), 0, 1, Infinity);
      }
    }
    if (ledges.length && occurs(LEDGE_CHANCE)) {
      const ledge = at(ledges[Math.floor(ledges.length / 2)]);

      layPlants(/grass/i, ledge, 26, 1 + Math.floor(random.next() * 3));
      if (random.next() < SHRUB_CHANCE * 2) {
        layPlants(BUSHES, ledge, 14, 1);
      }
      if (set.rock.length && random.next() < LEDGE_STONE_CHANCE) {
        for (let each = Math.round(within(LEDGE_STONES)); each > 0; each--) {
          layStone(pickWeighted(set.rock, random.next())!.template, [ledge[0] + (random.next() - 0.5) * 24, ledge[1] + (random.next() - 0.5) * 24], within(LEDGE_SCALES));
        }
      }
    }
    if (brow === undefined || !isClear(at(brow + CELL_SIZE))) {
      continue;
    }
    if (occurs(TUFT_CHANCE)) {
      layPlants(/grass/i, at(brow + 6), 34, 2 + Math.floor(random.next() * 3));
    }
    if (occurs(SHRUB_CHANCE)) {
      layPlants(BUSHES, at(brow + 12), 24, 1 + Math.floor(random.next() * 2));
    }
    if (set.rock.length && occurs(STONE_CHANCE)) {
      layStone(pickWeighted(set.rock, random.next())!.template, at(brow + 14), within([0.5, 0.95]));
    }
    const tree = LEANING_BIOMES.has(set.id) ? objects.scenery[LEANING_TREE.template.toLowerCase()] : undefined;
    const spot = at(brow + TREE_BACK);

    if (tree && random.next() < TREE_CHANCE && trees.every(([x, y]) => Math.hypot(x - spot[0], y - spot[1]) >= TREE_GAP) && getSlope(heightAt, spot) < 0.9) {
      const angle = Math.atan2(normal[1], normal[0]) - LEANING_TREE.lean + (random.next() - 0.5) * 2 * LEAN_SWAY;

      lay(tree.template, 'tree', spot, { angle, scale: Math.round(within([0.75, 1.05]) * 100) / 100, isHarvestable: tree.isHarvestable });
      trees.push(spot);
    }
  }
  return dressed;
};

const getSlope = (heightAt: (point: WorldPoint) => number, [x, y]: WorldPoint): number => {
  const half = CELL_SIZE / 2;

  return Math.hypot(heightAt([x + half, y]) - heightAt([x - half, y]), heightAt([x, y + half]) - heightAt([x, y - half])) / CELL_SIZE;
};
