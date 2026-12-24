import type { ObjectRole, ResolvedObjectSets } from './objectSets';

export const PREVIEW_ROLES: readonly ObjectRole[] = [
  'tree',
  'deadTree',
  'undergrowth',
  'reed',
  'rock',
  'waterStone',
  'ruin',
  'critter',
  'sound',
  'creep',
  'capture',
  'flag',
  'waterLife',
  'footprint',
  'farmMarker',
  'house',
  'camp',
  'tower',
  'spray',
  'flock',
  'fishing',
  'lumber',
  'bones',
];

export const selectObjectSets = (objects: ResolvedObjectSets, biomes: readonly string[]): ResolvedObjectSets => ({
  sets: biomes.flatMap((id) => objects.sets.filter((set) => set.id === id)),
  shared: objects.shared,
  scenery: objects.scenery,
});
