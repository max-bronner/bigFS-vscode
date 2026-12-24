import { getGerstnerWaves, getPcaGate, listPcaWaveSegments } from '../../terrain/pcaWater';
import type { WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { CIVILIAN_OWNER, type ResolvedObjectSets, type WorldObject } from './objectSets';
import { SPRAY_PERIOD, SPRAY_PROXIES, type SprayKind, type SpraySlot } from './sprayIni';

const SPRAY_GAP = 240;
const HARBOUR_GAP = 170;

const MAX_SPRAYS = 18;

const HEADLAND_TURN = 0.45;
const SHARP_TURN = 1;

const FACE_SHARE = 0.35;

const FRONT_LEAD = 1.4;

const MOST_OFF = 0.35;

const SPRAY_OFF = 6;
const SPRAY_ABOVE = 1;

const SHIPPED_SWELLS: [number, number, number, number][] = [
  [50, 0.033, 0.45, 1],
  [40, 0.031, 0.5, 1],
  [30, 0.029, 0.54, 1],
];

export const getCrestTime = ([x, y]: WorldPoint, seaward: WorldPoint): number => {
  const [{ frequency, rate }] = getGerstnerWaves({ gerstner: SHIPPED_SWELLS } as Parameters<typeof getGerstnerWaves>[0]);
  const phase = Math.PI / 2 - frequency * (x * seaward[0] + y * seaward[1]);
  const time = phase / rate;

  return ((time % SPRAY_PERIOD) + SPRAY_PERIOD) % SPRAY_PERIOD;
};

export const listSprayProxies = (objects: Pick<ResolvedObjectSets, 'scenery'>): string[] =>
  SPRAY_PROXIES.flatMap((name) => objects.scenery[name.toLowerCase()]?.template ?? []);

export interface PlannedSpray {
  objects: WorldObject[];
  slots: SpraySlot[];
}

const getTimeBetween = (a: number, b: number): number => {
  const off = Math.abs(a - b) % SPRAY_PERIOD;

  return Math.min(off, SPRAY_PERIOD - off);
};

export const laySpray = (terrain: ShapedTerrain, objects: ResolvedObjectSets, laid: readonly WorldObject[], taken: ReadonlySet<string> = new Set()): PlannedSpray => {
  const proxies = listSprayProxies(objects).filter((proxy) => !taken.has(proxy));
  const sea = terrain.water.standing.find(({ kind }) => kind === 'sea');
  const cliffs = terrain.cliffShores ?? [];

  if (!sea || !proxies.length || !cliffs.length) {
    return { objects: [], slots: [] };
  }
  const random = createRandom(terrain.settings.seed, 0x59a1);
  const harbour = objects.shared.harbour?.template;
  const harbours = laid.filter(({ template }) => template === harbour);
  const segments = listPcaWaveSegments(terrain.water.shores.map((points) => ({ pcaWave: 1, points }) as unknown as Parameters<typeof listPcaWaveSegments>[0][number]));
  const chosen: { at: WorldPoint; normal: WorldPoint; delay: number; kind: SprayKind }[] = [];
  const spots = cliffs
    .map((cliff) => ({ ...cliff, luck: random.next() }))
    .filter(({ turn, luck }) => turn >= HEADLAND_TURN || luck < FACE_SHARE)
    .sort((a, b) => Number(b.turn >= HEADLAND_TURN) - Number(a.turn >= HEADLAND_TURN) || a.luck - b.luck);

  for (const { point, normal, turn } of spots) {
    const at: WorldPoint = [point[0] + normal[0] * SPRAY_OFF, point[1] + normal[1] * SPRAY_OFF];
    const gate = getPcaGate(segments, at[0], at[1], 0);

    if (
      chosen.length < MAX_SPRAYS &&
      gate.radius > 0 &&
      chosen.every((other) => Math.hypot(other.at[0] - at[0], other.at[1] - at[1]) >= SPRAY_GAP) &&
      harbours.every(({ x, y }) => Math.hypot(x - at[0], y - at[1]) >= HARBOUR_GAP) &&
      terrain.ground.getEdgeDistance(...at) >= 0
    ) {
      chosen.push({ at, normal, delay: (getCrestTime(at, gate.direction) - FRONT_LEAD + SPRAY_PERIOD) % SPRAY_PERIOD, kind: turn >= SHARP_TURN ? 'jet' : 'cloud' });
    }
  }
  const slots: SpraySlot[] = [];
  const sprays: WorldObject[] = [];
  let left = chosen;

  while (left.length && slots.length < proxies.length) {
    const groups = left.map(({ delay, kind }) => ({ delay, kind, members: left.filter((each) => each.kind === kind && getTimeBetween(each.delay, delay) <= MOST_OFF) }));
    const best = groups.reduce((most, group) => (group.members.length > most.members.length ? group : most));
    const proxy = proxies[slots.length];

    slots.push({ proxy, delay: best.delay, kind: best.kind });
    for (const { at, normal } of best.members) {
      sprays.push({
        template: proxy,
        role: 'spray',
        x: Math.round(at[0]),
        y: Math.round(at[1]),
        z: Math.round(sea.height + SPRAY_ABOVE - terrain.ground.getHeight(...at)),
        angle: Math.atan2(normal[1], normal[0]) + Math.PI / 2,
        owner: CIVILIAN_OWNER,
      });
    }
    left = left.filter((each) => !best.members.includes(each));
  }
  return { objects: sprays, slots };
};
