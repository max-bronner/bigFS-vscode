import type { TemplateFactsRow, TerrainFactsRow } from './shippedFacts';
import type { TemplateUsageRow, TextureUsageRow } from './surveyCatalogueUsage';
import { l10n } from '../../../core/l10n';

export interface RetailUsageTable {
  maps: readonly number[];
  textureRows: Readonly<Record<string, TextureUsageRow>>;
  templateRows: Readonly<Record<string, TemplateUsageRow>>;
  terrainFacts: Readonly<Record<string, TerrainFactsRow>>;
  templateFacts: Readonly<Record<string, TemplateFactsRow>>;
}

let load: (() => RetailUsageTable) | undefined;
let table: RetailUsageTable | undefined;

export const provideRetailUsageTable = (read: () => RetailUsageTable): void => {
  load = read;
  table = undefined;
};

export const getRetailUsageTable = (): RetailUsageTable => {
  if (!load) {
    throw new Error(l10n.t('The shipped maps\' usage table has no source'));
  }
  return (table ??= load());
};
