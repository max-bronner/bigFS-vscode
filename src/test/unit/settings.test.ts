import * as assert from 'assert';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createSettings } from '../../platform/createSettings';

interface Contributed {
  default: unknown;
}

interface Section {
  title: string;
  order?: number;
  properties: Record<string, Contributed>;
}

const readSections = (): Section[] => {
  const nls = JSON.parse(readFileSync(join(__dirname, '../../../package.nls.json'), 'utf8')) as Record<string, string>;
  const manifest = JSON.parse(
    readFileSync(join(__dirname, '../../../package.json'), 'utf8').replace(/"%([^"%]+)%"/g, (match, key: string) =>
      key in nls ? JSON.stringify(nls[key]) : match,
    ),
  );

  return [manifest.contributes.configuration].flat();
};

const contributed = (): Record<string, Contributed> =>
  Object.assign({}, ...readSections().map(({ properties }) => properties));

const fakeConfiguration = (values: Record<string, unknown> = {}) => {
  const written: [string, unknown, unknown][] = [];

  return {
    written,
    source: () => ({
      get: <T>(key: string, fallback?: T) =>
        (key in values ? values[key] : fallback) as T,
      update: async (key: string, value: unknown, target?: unknown) => {
        written.push([key, value, target]);
      },
    }),
  };
};

suite('Settings', () => {
  test('has an accessor for every contributed key, with the contributed default', () => {
    const settings = createSettings(fakeConfiguration().source as never);
    const accessors = Object.values(settings).filter(({ key }) => key.startsWith('bigfs.'));
    const properties = contributed();

    assert.deepStrictEqual(
      accessors.map(({ key }) => key).sort(),
      Object.keys(properties).sort(),
    );
    for (const { key, get } of accessors) {
      assert.deepStrictEqual(get(), properties[key].default, key);
    }
  });

  test('reads a value the user set and falls back to the default otherwise', () => {
    const { source } = fakeConfiguration({ 'bigfs.ini.game': 'bfme2' });
    const settings = createSettings(source as never);

    assert.strictEqual(settings.iniGame.get(), 'bfme2');
    assert.strictEqual(settings.iniCheckAssets.get(), 'auto');
  });

  test("reads VS Code's explorer.autoReveal, on unless the user turned it off", () => {
    const off = createSettings(fakeConfiguration({ 'explorer.autoReveal': false }).source as never);

    assert.strictEqual(off.explorerAutoReveal.get(), false);
    assert.strictEqual(createSettings(fakeConfiguration().source as never).explorerAutoReveal.get(), true);
  });

  test('writes under the contributed key and the given target', async () => {
    const { source, written } = fakeConfiguration();
    const settings = createSettings(source as never);

    await settings.baseGameFolder.update('C:\\Games\\ROTWK', 1);

    assert.deepStrictEqual(written, [
      ['bigfs.baseGameFolder', 'C:\\Games\\ROTWK', 1],
    ]);
  });

  test('groups the settings under five titled sections in a set order', () => {
    const sections = readSections();

    assert.deepStrictEqual(
      sections.map(({ title, order }) => [title, order]),
      [
        ['Game and installs', 1],
        ['Archives', 2],
        ['INI', 3],
        ['Media tools', 4],
        ['Agents', 5],
      ],
    );
    assert.ok(
      Object.keys(sections[2].properties).every((key) => key.startsWith('bigfs.ini.')),
    );
  });
});
