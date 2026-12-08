import { buildCatalogue, type Catalogue } from './buildCatalogue';
import { readRetailUsage } from './readRetailUsage';
import { getRetailUsageTable } from './retailUsageTable';
import { fromTemplateFactsRow, fromTerrainFactsRow } from './shippedFacts';

let shipped: Catalogue | undefined;
let shippedFrom: unknown;

export const getShippedCatalogue = (): Catalogue => {
  const table = getRetailUsageTable();

  if (!shipped || shippedFrom !== table) {
    shipped = buildCatalogue({
      textures: Object.entries(table.terrainFacts).map(([name, row]) => fromTerrainFactsRow(name, row)),
      templates: Object.entries(table.templateFacts).map(([name, row]) => fromTemplateFactsRow(name, row)),
      usage: readRetailUsage(),
    });
    shippedFrom = table;
  }
  return shipped;
};
