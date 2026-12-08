import * as assert from 'assert';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createCatalogueStore } from '../../node/catalogueStore';

suite('Generation catalogue store', () => {
  let folder = '';

  setup(() => {
    folder = mkdtempSync(join(tmpdir(), 'bigfs-catalogues-'));
  });

  teardown(() => rmSync(folder, { recursive: true, force: true }));

  test('a catalogue is read back under the key of the files it was read from, and under no other (key test)', async () => {
    const store = createCatalogueStore(join(folder, 'catalogues'));
    const catalogue = { textures: [{ name: 'GrassTest' }], objects: [] } as never;

    assert.strictEqual(await store.read('a'), undefined);
    await store.write('a', catalogue);
    assert.deepStrictEqual(await store.read('a'), catalogue);
    assert.strictEqual(await store.read('b'), undefined, 'a catalogue of other files was read back');
  });

  test('a damaged file reads as none, and only the newest four are kept', async () => {
    const store = createCatalogueStore(folder);

    for (const key of ['1', '2', '3', '4', '5']) {
      await store.write(key, { textures: [], objects: [] });
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.strictEqual(readdirSync(folder).length, 4);
    assert.strictEqual(await store.read('1'), undefined);

    for (const name of readdirSync(folder)) {
      writeFileSync(join(folder, name), '{ not json');
    }
    assert.strictEqual(await store.read('5'), undefined);
  });
});
