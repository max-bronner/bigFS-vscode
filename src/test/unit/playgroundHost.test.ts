import * as assert from 'assert';
import type { MapToPage } from '../../webview/map/protocol';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const FILES: Record<string, string[]> = {
  '/ini/knight.ini': [
    'Object TestKnight',
    '  Draw = W3DScriptedModelDraw ModuleTag_Draw',
    '    DefaultModelConditionState',
    '      Model = TK_SKN',
    '    End',
    '    IdleAnimationState',
    '      Animation = Idle',
    '        AnimationName = TK_SKL.TK_IDLE',
    '      End',
    '    End',
    '    AnimationState = MOVING',
    '      Animation = Run',
    '        AnimationName = TK_SKL.TK_RUN',
    '        Distance = 30',
    '      End',
    '    End',
    '  End',
    '  LocomotorSet',
    '    Locomotor = TestLegs',
    '    Condition = SET_NORMAL',
    '    Speed = 60',
    '  End',
    '  WeaponSet',
    '    Conditions = None',
    '    Weapon = PRIMARY TestSword',
    '  End',
    'End',
    'Object TestTree',
    '  Draw = W3DTreeDraw ModuleTag_Tree',
    '    ModelName = TT_TREE',
    '  End',
    'End',
  ],
  '/ini/weapon.ini': ['Weapon TestSword', '  AttackRange = 10', '  PreAttackDelay = 400', '  FiringDuration = 600', 'End'],
  '/ini/locomotor.ini': ['Locomotor TestLegs', '  TurnTime = 500', 'End'],
};

const DEFINITIONS: Record<string, { file: string; line: number; endLine: number }> = {
  'object/testknight': { file: '/ini/knight.ini', line: 0, endLine: 26 },
  'object/testtree': { file: '/ini/knight.ini', line: 27, endLine: 31 },
  'weapon/testsword': { file: '/ini/weapon.ini', line: 0, endLine: 4 },
  'locomotor/testlegs': { file: '/ini/locomotor.ini', line: 0, endLine: 2 },
};

const toUri = (path: string) => ({ scheme: 'file', path, fsPath: path, toString: () => `file://${path}` });

const loadHost = () =>
  requireWithVscode(
    {
      Uri: { file: toUri },
      workspace: {
        textDocuments: [],
        fs: { readFile: async (uri: { path: string }) => Buffer.from((FILES[uri.path] ?? []).join('\n')) },
      },
    },
    () => ({
      /* eslint-disable @typescript-eslint/no-require-imports */
      ...(require('../../features/map/playground') as typeof import('../../features/map/playground')),
      ...(require('../../services/ini/objectSceneReader') as typeof import('../../services/ini/objectSceneReader')),
      /* eslint-enable @typescript-eslint/no-require-imports */
    }),
  );

const INDEX = {
  whenReady: async () => undefined,
  findDefinitions: (keyword: string, name: string) => {
    const place = DEFINITIONS[`${keyword}/${name}`.toLowerCase()];

    return place ? [{ uri: toUri(place.file), line: place.line, endLine: place.endLine }] : [];
  },
  getNames: () => [],
  findMacro: () => undefined,
  findReferences: () => [],
  findString: () => undefined,
};

suite('Map playground host over the object reader', () => {
  const { createPlaygroundHost, createReaderSources, createObjectSceneReader } = loadHost();
  const schema = loadSageIniSchema();

  const createHost = (posted: MapToPage[]) =>
    createPlaygroundHost(
      createReaderSources(
        createObjectSceneReader({
          documents: { getSchema: async () => schema } as never,
          index: INDEX as never,
          locator: undefined,
          uri: toUri('/maps/test/test.map') as never,
        }),
        { collect: async () => ({ systems: {}, fxLists: {}, textures: {} }) } as never,
        async () => undefined,
      ),
      (message) => posted.push(message),
    );

  test('a template comes with what it moves and fights with, and its weapon plays one shot', async () => {
    const posted: MapToPage[] = [];

    await createHost(posted).receive({ kind: 'loadPlaygroundObject', template: 'TestKnight' });

    const object = posted.find((message) => message.kind === 'playgroundObject');
    const abilities = posted.find((message) => message.kind === 'playgroundAbilities');

    assert.ok(object?.kind === 'playgroundObject' && abilities?.kind === 'playgroundAbilities');
    assert.strictEqual(object.unit?.locomotion?.speed, 60);
    assert.ok(Math.abs((object.unit?.locomotion?.turnRate ?? 0) - (2 * Math.PI) / 0.6) < 1e-9);
    assert.deepStrictEqual(
      [object.unit?.weapon?.name, object.unit?.weapon?.preAttackDelay, object.unit?.weapon?.firingDuration],
      ['TestSword', 0.4, 0.6],
    );

    const sword = abilities.groups.flatMap((group) => group.abilities).find((ability) => ability.name === 'TestSword');

    assert.deepStrictEqual(
      sword?.phases.map(({ conditions, start, length }) => [conditions.includes('PREATTACK_A'), conditions.includes('FIRING_A'), start, length]),
      [
        [true, false, 0, 0.4],
        [false, true, 0.4, 0.6],
      ],
    );
  });

  test('a composition carries its clip and its timing, and a tree comes with its body', async () => {
    const posted: MapToPage[] = [];
    const host = createHost(posted);

    await host.receive({ kind: 'composePlayground', template: 'TestKnight', conditions: ['MOVING'], shared: ['MOVING'] });
    await host.receive({ kind: 'composePlayground', template: 'TestTree', conditions: [], shared: [] });

    const [knight, tree] = posted.flatMap((message) => (message.kind === 'playgroundComposition' ? [message.composition] : []));

    assert.deepStrictEqual(
      knight.parts.map((part) => [part.model, part.animation, part.timing]),
      [['TK_SKN', 'TK_SKL.TK_RUN', { distance: 30 }]],
    );
    assert.deepStrictEqual(
      tree.parts.map((part) => part.model),
      ['TT_TREE'],
    );
  });
});
