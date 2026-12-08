import * as assert from 'assert';
import { createPlaygroundHost, createPlaygroundRequests } from '../../features/map/playground';
import type { PlaygroundSources } from '../../features/map/playground';
import { toConditionsKey } from '../../game/objects/conditionsKey';
import { requireWithVscode } from './requireWithVscode';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import type { ObjectScene } from '../../game/objects/objectScene';
import { filterChoices } from '../../webview/shared/createSearchPicker';
import type { MapToPage } from '../../webview/map/protocol';

const createSources = (asked: { conditions: string[][]; effects: string[][]; models: string[] }): PlaygroundSources => ({
  readObject: async (name) =>
    name.toLowerCase() === 'testknight'
      ? {
          scene: { name: 'TestKnight', states: [], fx: [] } as unknown as ObjectScene,
          compose: async (conditions) => {
            asked.conditions.push([...conditions]);
            return {
              parts: [
                {
                  id: 'body',
                  source: { module: 'Draw', field: 'Draw', owner: 'TestKnight' },
                  model: 'TK_SKN',
                  placement: { kind: 'origin' },
                  subObjectRules: [],
                  effects: [{ kind: 'system', name: 'TestGlow', detail: '' }],
                  isShown: true,
                },
              ],
              notes: [],
            } as never;
          },
          listAbilities: async () => [],
          readUnit: async () => ({ radius: 5 }),
        }
      : undefined,
  collectEffects: async (effects) => {
    asked.effects.push(effects.map(({ name }) => name));
    return { systems: {}, fxLists: {}, textures: {} };
  },
  readModel: async (name) => {
    asked.models.push(name);
    return { textures: [{ width: 1, height: 1, pixels: new Uint8Array(4) }] } as unknown as ModelScene;
  },
  readAnimation: async (name) => ({ name }),
  readFile: async () => undefined,
  getDigest: () => 'same',
});

suite('Map playground host', () => {
  test('answers a composition under its conditions as one key', async () => {
    const asked = { conditions: [] as string[][], effects: [] as string[][], models: [] as string[] };
    const posted: MapToPage[] = [];
    const host = createPlaygroundHost(createSources(asked), (message) => posted.push(message));

    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions: ['moving', 'ATTACKING', 'MOVING'] });

    const reply = posted.find((message) => message.kind === 'playgroundComposition');

    assert.strictEqual(reply?.kind === 'playgroundComposition' && reply.conditions, 'ATTACKING MOVING');
    assert.deepStrictEqual(asked.conditions, [['moving', 'ATTACKING', 'MOVING']]);
  });

  test('reads at most 64 effects a request names and 512 a composition reaches', async () => {
    const asked = { conditions: [] as string[][], effects: [] as string[][], models: [] as string[] };
    const sources = createSources(asked);
    const host = createPlaygroundHost(
      {
        ...sources,
        readObject: async (name) => {
          const object = await sources.readObject(name);

          return (
            object && {
              ...object,
              compose: async (conditions) => {
                const composition = await object.compose(conditions);
                const effects = Array.from({ length: 600 }, (_, at) => ({ kind: 'system' as const, name: `TestGlow${at}`, detail: '' }));

                return { ...composition, parts: composition.parts.map((part) => ({ ...part, effects })) };
              },
            }
          );
        },
      },
      () => undefined,
    );
    const effects = Array.from({ length: 100 }, (_, at) => ({ name: `FX_Test${at}`, list: true }));

    await host.receive({ kind: 'loadPlaygroundEffects', effects });
    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions: [] });

    assert.deepStrictEqual(
      asked.effects.map((names) => names.length),
      [64, 512],
    );
  });

  test('keys a composition past the most conditions as the page keys its ask', async () => {
    const asked = { conditions: [] as string[][], effects: [] as string[][], models: [] as string[] };
    const posted: MapToPage[] = [];
    const host = createPlaygroundHost(createSources(asked), (message) => posted.push(message));
    const conditions = Array.from({ length: 40 }, (_, at) => `TEST_${String(at).padStart(2, '0')}`);

    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions });

    const reply = posted.find((message) => message.kind === 'playgroundComposition');

    assert.strictEqual(reply?.kind === 'playgroundComposition' && reply.conditions, toConditionsKey(conditions));
    assert.strictEqual(asked.conditions[0].length, 32);
  });

  test('forgets what it read once the files may have changed, and drops a reply read before', async () => {
    const asked = { conditions: [] as string[][], effects: [] as string[][], models: [] as string[] };
    const sources = createSources(asked);
    let revision = 1;
    let objectReads = 0;
    let finishModel = () => {};
    const posted: MapToPage[] = [];
    const host = createPlaygroundHost(
      {
        ...sources,
        getRevision: () => revision,
        readObject: (name) => {
          objectReads++;
          return sources.readObject(name);
        },
        readModel: (name) => new Promise((resolve) => (finishModel = () => resolve(sources.readModel(name))))
      },
      (message) => posted.push(message),
    );

    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions: [] });
    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions: ['MOVING'] });
    assert.strictEqual(objectReads, 1);

    const slow = host.receive({ kind: 'loadPlaygroundModel', name: 'TK_SKN' });

    revision = 2;
    posted.length = 0;
    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions: [] });
    finishModel();
    await slow;

    assert.strictEqual(objectReads, 2);
    assert.strictEqual(posted[0].kind, 'forgetPlayground');
    assert.ok(!posted.some((message) => message.kind === 'playgroundModel'));
    assert.deepStrictEqual(asked.effects, [['TestGlow'], ['TestGlow']]);
  });

  test("sends a part's effects once however often it is composed", async () => {
    const asked = { conditions: [] as string[][], effects: [] as string[][], models: [] as string[] };
    const host = createPlaygroundHost(createSources(asked), () => undefined);

    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions: [] });
    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions: ['MOVING'] });

    assert.deepStrictEqual(asked.effects, [['TestGlow']]);
  });

  test('says why a name that is no object cannot be placed', async () => {
    const posted: MapToPage[] = [];
    const host = createPlaygroundHost(createSources({ conditions: [], effects: [], models: [] }), (message) => posted.push(message));

    await host.receive({ kind: 'loadPlaygroundObject', template: 'TestNothing' });

    assert.deepStrictEqual(posted, [
      { kind: 'playgroundObject', template: 'TestNothing', reason: 'not declared as an object in any INI file read' },
    ]);
  });

  test('replies go where the caller collects them', async () => {
    const posted: MapToPage[] = [];
    const collected: MapToPage[] = [];
    const host = createPlaygroundHost(createSources({ conditions: [], effects: [], models: [] }), (message) => posted.push(message));

    await host.receive({ kind: 'loadPlaygroundClip', name: 'TK.Idle' }, (message) => collected.push(message));

    assert.deepStrictEqual(posted, []);
    assert.deepStrictEqual(collected, [{ kind: 'playgroundClip', name: 'TK.Idle', animation: undefined, skeleton: undefined }]);
  });
});

suite('Open on Map finding its map', () => {
  const loadOpenOnMap = (files: string[]) =>
    requireWithVscode(
      {
        Uri: { file: (path: string) => ({ scheme: 'file', fsPath: path }) },
        workspace: {
          fs: {
            stat: async (uri: { fsPath: string }) => {
              if (!files.includes(uri.fsPath)) {
                throw new Error('not found');
              }
              return {};
            },
          },
        },
        commands: {},
        window: {},
      },
      /* eslint-disable @typescript-eslint/no-require-imports */
      () => require('../../features/map/openOnMap') as typeof import('../../features/map/openOnMap'),
      /* eslint-enable @typescript-eslint/no-require-imports */
    );

  test('tells a file on disk from a path in the game view', () => {
    const { isDiskPath } = loadOpenOnMap([]);

    assert.deepStrictEqual(
      ['C:\\Test\\test.map', 'd:/test.map', '\\\\server\\test.map', '/maps/test.map'].map(isDiskPath),
      [true, true, true, true],
    );
    assert.deepStrictEqual(['maps/test/test.map', 'data\\maps\\test.map', 'test.map'].map(isDiskPath), [false, false, false]);
  });

  test('finds a file on disk as written, and a game path through the locator near the file asked from', async () => {
    const { findPlaygroundMap } = loadOpenOnMap(['C:\\Test\\test.map']);
    const near = { scheme: 'file', fsPath: 'C:\\Mod\\data\\ini' };
    const locator = {
      findUri: async (path: string, from: unknown) => (from === near && path === 'maps/test/test.map' ? ('found' as never) : undefined),
    } as never;

    assert.deepStrictEqual(await findPlaygroundMap('C:\\Test\\test.map', near as never, locator), { scheme: 'file', fsPath: 'C:\\Test\\test.map' });
    assert.strictEqual(await findPlaygroundMap('C:\\Test\\missing.map', near as never, locator), undefined);
    assert.strictEqual(await findPlaygroundMap('maps/test/test.map', near as never, locator), 'found');
    assert.strictEqual(await findPlaygroundMap('maps/test/missing.map', near as never, locator), undefined);
  });
});

suite('Open on Map requests', () => {
  const MAP = 'bigfs:/maps/test/test.map';

  test('a request for a page not yet sent its map waits and goes with the map, both of two in order', () => {
    const requests = createPlaygroundRequests<{ name: string }>();
    const page = { name: 'loading' };

    assert.strictEqual(requests.route(MAP, { template: 'TestKnight' }, [page]), undefined);
    assert.strictEqual(requests.route(MAP, { effect: { name: 'FX_TestBurst', list: true } }, [page]), undefined);

    assert.deepStrictEqual(requests.take(MAP, page), [{ template: 'TestKnight' }, { effect: { name: 'FX_TestBurst', list: true } }]);
    assert.strictEqual(requests.take(MAP, page), undefined);
  });

  test('a page sent its map takes the next request at once', () => {
    const requests = createPlaygroundRequests<{ name: string }>();
    const loading = { name: 'loading' };
    const shown = { name: 'shown' };

    requests.take(MAP, shown);

    assert.strictEqual(requests.route(MAP, { template: 'TestKnight' }, [loading, shown]), shown);
    assert.strictEqual(requests.take(MAP, loading), undefined);
  });
});

suite('Search picker filter', () => {
  const NAMES = ['TestHordeArcher', 'TestArcher', 'TestArcherHorde', 'TestKnight'];

  test('keeps names holding every word typed, those starting with it first', () => {
    assert.deepStrictEqual(filterChoices(NAMES, 'archer horde'), ['TestHordeArcher', 'TestArcherHorde']);
    assert.deepStrictEqual(filterChoices(NAMES, 'testarcher'), ['TestArcher', 'TestArcherHorde']);
    assert.deepStrictEqual(filterChoices(['xTestArcher', ...NAMES], 'TESTARCHER'), ['TestArcher', 'TestArcherHorde', 'xTestArcher']);
  });

  test('shows at most the limit', () => {
    assert.strictEqual(filterChoices(NAMES, '', 2).length, 2);
    assert.strictEqual(filterChoices(NAMES, 'test', 3).length, 3);
  });
});
