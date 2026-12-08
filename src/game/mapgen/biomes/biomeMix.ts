import { createRandom } from '../noise';
import { BIOME_PROFILES, findBiomeProfile, type BiomeProfile, type ClimatePlace } from './biomeProfiles';

export const POOR_PAIR_DISTANCE = 0.6;

export const MAX_MIXED = 4;

const MIN_SPREAD = 0.12;

const SPREAD_SHARE = 0.7;
const SPREAD_MARGIN = 0.06;

const LAPSE = 0.75;

export const MIN_ALTITUDE_RANGE = 160;

const WET_GAIN = 0.25;

export const getClimateDistance = (a: ClimatePlace, b: ClimatePlace): number => Math.hypot(a.temperature - b.temperature, a.moisture - b.moisture);

export const isPoorPair = (a: string, b: string): boolean => {
  const [first, second] = [findBiomeProfile(a), findBiomeProfile(b)];

  return !!first && !!second && getClimateDistance(first.climate, second.climate) > POOR_PAIR_DISTANCE;
};

export const findBridgeBiome = (a: string, b: string): string | undefined => {
  const [first, second] = [findBiomeProfile(a), findBiomeProfile(b)];

  if (!first || !second) {
    return undefined;
  }
  const middle: ClimatePlace = { temperature: (first.climate.temperature + second.climate.temperature) / 2, moisture: (first.climate.moisture + second.climate.moisture) / 2 };
  const fitting = BIOME_PROFILES.filter(
    (profile) =>
      profile.id !== a &&
      profile.id !== b &&
      getClimateDistance(profile.climate, first.climate) <= POOR_PAIR_DISTANCE &&
      getClimateDistance(profile.climate, second.climate) <= POOR_PAIR_DISTANCE,
  );

  return fitting.sort((x, y) => getClimateDistance(x.climate, middle) - getClimateDistance(y.climate, middle))[0]?.id;
};

const isSnowyBiome = (profile: BiomeProfile): boolean => profile.weather === 1;

export const resolveBiomeMix = (chosen: readonly string[], suggested: readonly string[], seed: number): string[] => {
  const known = [...new Set(chosen)].filter((id) => findBiomeProfile(id));
  const picked = known.length ? known : pickSuggested(suggested.filter((id) => findBiomeProfile(id)), seed);
  const home = picked.find((id) => !isSnowyBiome(findBiomeProfile(id)!)) ?? picked[0];
  const mix = home ? [home, ...picked.filter((id) => id !== home)] : [...picked];

  for (let a = 0; a < mix.length && mix.length < MAX_MIXED; a++) {
    for (let b = a + 1; b < mix.length && mix.length < MAX_MIXED; b++) {
      const [pa, pb] = [findBiomeProfile(mix[a])!, findBiomeProfile(mix[b])!];
      const apart = getClimateDistance(pa.climate, pb.climate);
      const isBridged = mix.some((id) => {
        const place = findBiomeProfile(id)!.climate;

        return id !== mix[a] && id !== mix[b] && getClimateDistance(place, pa.climate) < apart && getClimateDistance(place, pb.climate) < apart && getClimateDistance(place, pa.climate) <= POOR_PAIR_DISTANCE && getClimateDistance(place, pb.climate) <= POOR_PAIR_DISTANCE;
      });

      if (apart > POOR_PAIR_DISTANCE && !isBridged) {
        const bridge = findBridgeBiome(mix[a], mix[b]);

        if (bridge && !mix.includes(bridge)) {
          mix.push(bridge);
        }
      }
    }
  }
  return mix;
};

const pickSuggested = (suggested: readonly string[], seed: number): string[] => {
  if (!suggested.length) {
    return ['temperate'];
  }
  const random = createRandom(seed >>> 0, 0xb10e);
  const home = random.next() < 0.5 || suggested.length === 1 ? suggested[0] : suggested[1 + Math.floor(random.next() * (suggested.length - 1))];
  const partners = suggested.filter((id) => id !== home && !isPoorPair(home, id));

  return random.next() < 0.5 && partners.length ? [home, partners[Math.floor(random.next() * partners.length)]] : [home];
};

export interface MixClimate {
  middle: ClimatePlace;
  spread: ClimatePlace;
}

export const getMixClimate = (places: readonly ClimatePlace[], isSnowy: readonly boolean[] = []): MixClimate => {
  const lowland = places.filter((_, at) => !isSnowy[at]);
  const middleOf = lowland.length ? lowland : places;
  const span = (pick: (place: ClimatePlace) => number) => {
    const values = places.map(pick);
    const middles = middleOf.map(pick);
    const [low, high] = [Math.min(...values), Math.max(...values)];

    return { middle: (Math.min(...middles) + Math.max(...middles)) / 2, spread: Math.max(MIN_SPREAD, ((high - low) / 2) * SPREAD_SHARE + SPREAD_MARGIN) };
  };
  const temperature = span((place) => place.temperature);
  const moisture = span((place) => place.moisture);

  return { middle: { temperature: temperature.middle, moisture: moisture.middle }, spread: { temperature: temperature.spread, moisture: moisture.spread } };
};

export const readClimate = (mix: MixClimate, noise: readonly [number, number], altitude: number, wetness: number): ClimatePlace => ({
  temperature: mix.middle.temperature + (noise[0] - 0.5) * 2 * mix.spread.temperature - LAPSE * Math.min(1, Math.max(0, altitude)),
  moisture: mix.middle.moisture + (noise[1] - 0.5) * 2 * mix.spread.moisture + WET_GAIN * Math.min(1, Math.max(0, wetness)),
});

export const rankBiomes = (climate: ClimatePlace, places: readonly ClimatePlace[]): { best: number; second: number; margin: number } => {
  let best = 0;
  let second = -1;
  const distances = places.map((place) => getClimateDistance(climate, place));

  for (let at = 1; at < places.length; at++) {
    if (distances[at] < distances[best]) {
      second = best;
      best = at;
    } else if (second < 0 || distances[at] < distances[second]) {
      second = at;
    }
  }
  return { best, second, margin: second < 0 ? Infinity : distances[second] - distances[best] };
};
