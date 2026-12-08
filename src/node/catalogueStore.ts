import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Catalogue } from '../game/mapgen/catalogue/buildCatalogue';

export interface CatalogueStore {
  read(key: string): Promise<Catalogue | undefined>;
  write(key: string, catalogue: Catalogue): Promise<void>;
}

const MAX_KEPT = 4;

const MAX_FILE_BYTES = 64 * 1024 * 1024;

const isCatalogue = (value: unknown): value is Catalogue =>
  !!value && typeof value === 'object' && Array.isArray((value as Catalogue).textures) && Array.isArray((value as Catalogue).objects);

export const createCatalogueStore = (folder: string): CatalogueStore => {
  const pathOf = (key: string) => join(folder, `${createHash('sha1').update(key).digest('hex')}.json`);

  return {
    async read(key) {
      try {
        const path = pathOf(key);

        if ((await stat(path)).size > MAX_FILE_BYTES) {
          return undefined;
        }
        const parsed = JSON.parse(await readFile(path, 'utf8')) as { key?: unknown; catalogue?: unknown };

        return parsed.key === key && isCatalogue(parsed.catalogue) ? parsed.catalogue : undefined;
      } catch {
        return undefined;
      }
    },
    async write(key, catalogue) {
      try {
        await mkdir(folder, { recursive: true });
        await writeFile(pathOf(key), JSON.stringify({ key, catalogue }));

        const kept = await Promise.all(
          (await readdir(folder))
            .filter((name) => name.endsWith('.json'))
            .map(async (name) => ({ path: join(folder, name), time: (await stat(join(folder, name))).mtimeMs })),
        );

        for (const old of kept.sort((a, b) => b.time - a.time).slice(MAX_KEPT)) {
          await unlink(old.path).catch(() => undefined);
        }
      } catch {
      }
    },
  };
};
