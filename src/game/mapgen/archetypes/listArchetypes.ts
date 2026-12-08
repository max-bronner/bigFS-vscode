import type { Archetype, ArchetypeId } from './archetypeTypes';
import { HIGHLAND_PLATEAUS } from './highlandPlateaus';
import { LAKE_BASIN } from './lakeBasin';
import { OPEN_STEPPE } from './openSteppe';
import { RIVER_VALLEY } from './riverValley';
import { MOUNTAIN_PASS } from './mountainPass';
import { COAST_AND_ISLES } from './coastAndIsles';
import { FOREST_REALM } from './forestRealm';

export const ARCHETYPES: readonly Archetype[] = [RIVER_VALLEY, HIGHLAND_PLATEAUS, LAKE_BASIN, OPEN_STEPPE, MOUNTAIN_PASS, COAST_AND_ISLES, FOREST_REALM];

export const ARCHETYPE_IDS: readonly ArchetypeId[] = ARCHETYPES.map((archetype) => archetype.id);

export const getArchetype = (id: string): Archetype => ARCHETYPES.find((archetype) => archetype.id === id) ?? ARCHETYPES[0];
