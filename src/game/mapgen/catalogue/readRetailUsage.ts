import { getRetailUsageTable } from './retailUsageTable';
import { fromTemplateRow, fromTextureRow, type RetailUsage, type TemplateUsage, type TextureUsage } from './surveyCatalogueUsage';

let decoded: RetailUsage | undefined;
let decodedFrom: unknown;

export const readRetailUsage = (): RetailUsage => {
  const { maps, textureRows, templateRows } = getRetailUsageTable();

  if (!decoded || decodedFrom !== textureRows) {
    const textures: Record<string, TextureUsage> = {};
    const templates: Record<string, TemplateUsage> = {};

    for (const [name, row] of Object.entries(textureRows)) {
      const usage = fromTextureRow(row);

      if (usage) {
        textures[name] = usage;
      }
    }
    for (const [name, row] of Object.entries(templateRows)) {
      const usage = fromTemplateRow(row);

      if (usage) {
        templates[name] = usage;
      }
    }
    decoded = { maps: [...maps], textures, templates };
    decodedFrom = textureRows;
  }
  return decoded;
};
