import type { CatalogueBiome, ObjectSituation, ObjectType, TextureSituation, TextureType } from './catalogueModel';
import { l10n } from '../../../core/l10n';

export interface CatalogueOverride {
  kind: 'texture' | 'object';
  type?: TextureType | ObjectType;
  subtype?: string;
  biomes?: Partial<Record<CatalogueBiome, number>>;
  situations?: (TextureSituation | ObjectSituation)[];
  isUsable?: boolean;
  reason: string;
}

export const CATALOGUE_OVERRIDES: Readonly<Record<string, CatalogueOverride>> = {
  animalwanderpoint: {
    kind: 'object',
    type: 'critter',
    subtype: 'wanderPoint',
    biomes: { temperate: 1, woodland: 1, dry: 1, alpine: 1, snow: 1, wasteland: 1 },
    isUsable: true,
    reason: l10n.t('a SYSTEM marker the critters of a map wander between; it suits every biome, though the shipped maps place it mostly on green and dry ones'),
  },
  footprints: {
    kind: 'object',
    type: 'prop',
    subtype: 'decal',
    situations: ['ford', 'nearPath'],
    isUsable: true,
    reason: l10n.t('a SYSTEM decal the shipped maps lay across fords and along trails, not a marker'),
  },
  farmtemplate: {
    kind: 'object',
    type: 'marker',
    subtype: 'farm',
    situations: ['base'],
    isUsable: true,
    reason: l10n.t('the skirmish AI builds its farms at it; the generator places it in each player\'s farm ground'),
  },
};
