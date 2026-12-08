import * as assert from 'assert';
import type { AssetCatalogue } from '../../formats/asset/assetCatalogue';
import { readSyncBase } from '../../features/assetCatalogue/readSyncBase';

const catalogueOf = (...names: string[]): AssetCatalogue => ({
  version: 0x102,
  records: names.map((name) => ({ name, timestamp: { low: 0, high: 0 }, entries: [] })),
  dependencies: [],
});

suite('The catalogue a sync applies to', () => {
  const compared = catalogueOf('a');
  const onDisk = catalogueOf('a', 'written since');
  const read = async () => onDisk;

  test('is read again when the sync writes the catalogue it compared, and is the compared one elsewhere', async () => {
    assert.strictEqual(
      await readSyncBase('C:\\Mod\\asset.dat', 'c:\\mod\\Asset.dat', compared, read),
      onDisk,
    );
    assert.strictEqual(
      await readSyncBase('C:\\Game\\asset.dat', 'C:\\Mod\\asset.dat', compared, read),
      compared,
    );
  });
});
