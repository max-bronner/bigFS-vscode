import type { WorldPoint } from '../layoutAnchors';
import { createRandom } from '../noise';
import { getStoneRadius } from '../settleStone';
import { FOOT_SETBACK, type ShapedTier } from '../terrain/dressFalls';
import type { ShapedTerrain } from '../terrain/shapedTerrain';
import { CIVILIAN_OWNER, type ResolvedObjectSets, type WorldObject } from './objectSets';
import { FALL_CLOUD as CLOUD, LONG_GUSH, SPRAY_PROXIES, type GushSlot, type GushStyle } from './sprayIni';

const POINT_WIDTH = 62;

const GUSH_SHARE = 0.46;

const MOST_KINDS = 3;
const LENGTH_STEP = 14;

const STYLE_WEIGHTS: Readonly<Record<'low' | 'tall', readonly GushStyle[]>> = { low: ['mist', 'splash', 'splash'], tall: ['mist', 'mist', 'haze', 'splash'] };
const TALL_DROP = 75;

const STONE_REACH = 26;
const MOST_STONES = 2;

const GUSH_ABOVE = 1;

export interface PlannedGushes {
  objects: WorldObject[];
  slots: GushSlot[];
}

const measureSpan = ({ sheets }: ShapedTier): { half: number; middle: number } => {
  const from = Math.min(...sheets.map(({ offset, model, scale }) => offset - (model.span * scale) / 2));
  const to = Math.max(...sheets.map(({ offset, model, scale }) => offset + (model.span * scale) / 2));

  return { half: (to - from) / 2, middle: (from + to) / 2 };
};

export const layGushes = (terrain: ShapedTerrain, objects: ResolvedObjectSets): PlannedGushes => {
  const random = createRandom(terrain.settings.seed, 0x6a5);
  const has = (template: string) => template.toLowerCase() in objects.scenery;
  const proxies = [LONG_GUSH, ...[...SPRAY_PROXIES].reverse().map((proxy) => ({ proxy, module: 'ModuleTag_01' }))].filter(({ proxy }) => has(proxy)).slice(0, MOST_KINDS);
  const slots: GushSlot[] = [];
  const laid: WorldObject[] = [];
  const place = (template: string, [x, y]: WorldPoint, angle: number, z?: number) =>
    laid.push({ template, role: 'spray', x: Math.round(x), y: Math.round(y), angle, owner: CIVILIAN_OWNER, ...(z ? { z: Math.round(z) } : {}) });
  const findSlot = (half: number, styles: readonly GushStyle[]): GushSlot | undefined => {
    const own = slots.filter((slot) => Math.abs(slot.half - half) <= LENGTH_STEP / 2);

    if (own.length && random.next() < 0.6) {
      return own[Math.floor(random.next() * own.length)];
    }
    if (slots.length < proxies.length) {
      slots.push({ ...proxies[slots.length], style: styles[Math.floor(random.next() * styles.length)], half: Math.round(half) });
      return slots.at(-1);
    }
    return slots.length ? slots.reduce((best, slot) => (Math.abs(slot.half - half) < Math.abs(best.half - half) ? slot : best)) : undefined;
  };

  for (const { flow, tiers } of terrain.falls ?? []) {
    const across: WorldPoint = [-flow[1], flow[0]];
    const facing = Math.atan2(flow[1], flow[0]) + Math.PI / 2;

    for (const tier of tiers) {
      const { half, middle } = measureSpan(tier);
      const at = (along: number, sideways: number): WorldPoint => [tier.lip[0] + flow[0] * along + across[0] * sideways, tier.lip[1] + flow[1] * along + across[1] * sideways];
      const foot = at(FOOT_SETBACK, middle);
      const slot = half * 2 > POINT_WIDTH ? findSlot(half * 2 * GUSH_SHARE, STYLE_WEIGHTS[tier.drop >= TALL_DROP ? 'tall' : 'low']) : undefined;

      if (slot) {
        place(slot.proxy, foot, facing, tier.lower + GUSH_ABOVE - terrain.ground.getHeight(...foot));
      } else if (has(CLOUD)) {
        place(CLOUD, foot, facing);
      }
      if (!has(CLOUD)) {
        continue;
      }
      const stones = terrain.water.objects
        .filter(({ template }) => /rock/i.test(template))
        .map((stone) => {
          const [dx, dy] = [stone.x - tier.lip[0], stone.y - tier.lip[1]];

          return { along: dx * flow[0] + dy * flow[1], sideways: dx * across[0] + dy * across[1], radius: getStoneRadius(stone.template) * (stone.scale ?? 1) };
        })
        .filter(({ along, sideways }) => Math.abs(along - FOOT_SETBACK) <= STONE_REACH && Math.abs(sideways - middle) < half - 6)
        .slice(0, slot ? MOST_STONES : 0);

      stones.forEach(({ along, sideways, radius }) => place(CLOUD, at(Math.max(FOOT_SETBACK - 4, along - radius * 0.6), sideways), facing));
    }
  }
  return { objects: laid, slots };
};
