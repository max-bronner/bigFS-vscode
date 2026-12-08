import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RetailUsageTable } from '../game/mapgen/catalogue/retailUsageTable';

export const readRetailUsageFile = (extensionFolder: string): RetailUsageTable =>
  JSON.parse(readFileSync(join(extensionFolder, 'assets', 'retailUsage.json'), 'utf8')) as RetailUsageTable;
