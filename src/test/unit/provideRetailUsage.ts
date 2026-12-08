import { provideRetailUsageTable } from '../../game/mapgen/catalogue/retailUsageTable';
import { readRetailUsageFile } from '../../node/readRetailUsageFile';

provideRetailUsageTable(() => readRetailUsageFile(process.cwd()));
