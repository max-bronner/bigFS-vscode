import * as assert from 'assert';
import { createObjectGraphLayoutStore } from '../../features/objectGraph/objectGraphLayoutStore';

const createMemento = () => {
  const values = new Map<string, unknown>();

  return {
    keys: () => [...values.keys()],
    get: <T>(key: string, fallback?: T) => (values.has(key) ? values.get(key) : fallback) as T,
    update: (key: string, value: unknown) => {
      values.set(key, JSON.parse(JSON.stringify(value)));
      return Promise.resolve();
    },
  };
};

suite('Object graph layout store', () => {
  test('a layout is kept per object, with only the well-formed parts of what a page sent', async () => {
    const store = createObjectGraphLayoutStore(createMemento());

    await store.keep('a.ini#hero', {
      positions: { object: { x: 10, y: 20 }, bad: { x: 'left', y: 0 } },
      collapsed: { 'def:weapon:sword': true, other: 'yes' },
      extended: { 'def:weapon:sword': true, bad: 'no' },
      sections: { 'module:draw/modelconditionstate#2': true, 'def:weapon:sword/damagenugget#0': false, bad: 1 },
      expanded: ['fxlist/fx_a', 7],
    });
    assert.deepStrictEqual(
      [store.get('a.ini#hero'), store.get('a.ini#other').positions],
      [
        {
          positions: { object: { x: 10, y: 20 } },
          collapsed: { 'def:weapon:sword': true },
          extended: { 'def:weapon:sword': true },
          sections: { 'module:draw/modelconditionstate#2': true, 'def:weapon:sword/damagenugget#0': false },
          expanded: ['fxlist/fx_a'],
        },
        {},
      ],
    );
  });

  test('keeps each pinned definition once, by its canonical namespace and name, and nothing else', async () => {
    const store = createObjectGraphLayoutStore(createMemento());

    await store.keep('a.ini#hero', { pinned: ['weapon:mod_sword', 'weapon:mod_sword', 'Weapon Sword', 7, 'fxlist:'] });
    await store.keep('a.ini#other', { pinned: [] });
    assert.deepStrictEqual([store.get('a.ini#hero').pinned, store.get('a.ini#other').pinned], [['weapon:mod_sword'], undefined]);
  });

  test('past the cap the object kept longest ago is forgotten first', async () => {
    const store = createObjectGraphLayoutStore(createMemento());
    const layout = { positions: { object: { x: 1, y: 1 } }, collapsed: {}, extended: {}, sections: {}, expanded: [] };

    for (let at = 0; at <= 100; at++) {
      await store.keep(`object${at}`, layout);
    }
    await store.keep('object1', layout);
    await store.keep('object101', layout);
    assert.deepStrictEqual(
      ['object0', 'object1', 'object2', 'object101'].map((key) => Object.keys(store.get(key).positions).length),
      [0, 1, 0, 1],
    );
  });
});
