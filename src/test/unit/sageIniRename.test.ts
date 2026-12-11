import * as assert from 'assert';
import type { Uri } from 'vscode';
import { requireWithVscode } from './requireWithVscode';

/* eslint-disable @typescript-eslint/no-require-imports */
const { planSageIniRename } = requireWithVscode(
  {},
  () => require('../../features/iniLanguage/providers/sageIniRenameProvider') as typeof import('../../features/iniLanguage/providers/sageIniRenameProvider'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const uriOf = (path: string) => ({ path, toString: () => `bigfs:${path}` }) as unknown as Uri;

const MOD_FX = uriOf('/mod/data/ini/fx.ini');
const MOD_OBJECT = uriOf('/mod/data/ini/object.ini');
const GAME_OBJECT = uriOf('/game/INI.big/data/ini/object.ini');
const OTHER_MOD = uriOf('/othermod/data/ini/object.ini');

type Place = { uri: Uri; line: number; start: number; end: number };

const at = (uri: Uri, line: number): Place => ({ uri, line, start: 4, end: 12 });

const createIndex = (places: {
  definitions?: Record<string, Place[]>;
  references?: Record<string, Place[]>;
  macro?: Place;
  macroUses?: Place[];
}) => {
  const inStack = (from: Uri | undefined) => (place: Place) => !from || place.uri !== OTHER_MOD;

  return {
    findMacro: () => places.macro as never,
    findMacroUses: (_name: string, from?: Uri) => (places.macroUses ?? []).filter(inStack(from)) as never,
    findDefinitions: (namespace: string, _name: string, from?: Uri) =>
      (places.definitions?.[namespace] ?? []).filter(inStack(from)) as never,
    findReferences: (namespace: string, _name: string, from?: Uri) =>
      (places.references?.[namespace] ?? []).filter(inStack(from)) as never,
    describeOrigin: (uri: Uri) => uri.path,
  };
};

const isReadOnly = (uri: Uri) => uri === GAME_OBJECT;

suite('INI rename', () => {
  test('a reference that names several namespaces is written once', () => {
    const reference = at(MOD_OBJECT, 3);
    const plan = planSageIniRename(
      createIndex({
        definitions: { FXList: [at(MOD_FX, 1)] },
        references: { FXList: [reference], ParticleSystem: [{ ...reference }] },
      }),
      { name: 'MySmoke', namespaces: ['FXList', 'ParticleSystem'] },
      MOD_OBJECT,
      isReadOnly,
    );

    assert.ok('places' in plan);
    assert.deepStrictEqual(plan.places.map(({ uri, line }) => `${uri.path}:${line}`), ['/mod/data/ini/fx.ini:1', '/mod/data/ini/object.ini:3']);
  });

  test("uses in read-only game files are left and listed, and another mod folder's are not touched", () => {
    const plan = planSageIniRename(
      createIndex({
        definitions: { Weapon: [at(MOD_FX, 1)] },
        references: { Weapon: [at(MOD_OBJECT, 3), at(GAME_OBJECT, 7), at(GAME_OBJECT, 9), at(OTHER_MOD, 2)] },
      }),
      { name: 'MyBow', namespaces: ['Weapon'] },
      MOD_OBJECT,
      isReadOnly,
    );

    assert.ok('places' in plan);
    assert.deepStrictEqual(plan.places.map(({ uri }) => uri.path), ['/mod/data/ini/fx.ini', '/mod/data/ini/object.ini']);
    assert.deepStrictEqual(plan.skipped, [GAME_OBJECT]);
  });

  test('a definition in a read-only game file refuses the whole rename', () => {
    const plan = planSageIniRename(
      createIndex({
        definitions: { Object: [at(GAME_OBJECT, 1)] },
        references: { Object: [at(MOD_OBJECT, 3)] },
      }),
      { name: 'GondorFighter', namespaces: ['Object'] },
      MOD_OBJECT,
      isReadOnly,
    );

    assert.ok('refusal' in plan);
    assert.match(plan.refusal, /GondorFighter is defined in \/game\/INI\.big\/data\/ini\/object\.ini, which bigFS keeps read-only/);
  });

  test("a mod's own definition winning over the game's is renamed, the game's left", () => {
    const plan = planSageIniRename(
      createIndex({ definitions: { Object: [at(MOD_OBJECT, 1), at(GAME_OBJECT, 1)] } }),
      { name: 'GondorFighter', namespaces: ['Object'] },
      MOD_OBJECT,
      isReadOnly,
    );

    assert.ok('places' in plan);
    assert.deepStrictEqual(plan.places.map(({ uri }) => uri), [MOD_OBJECT]);
    assert.deepStrictEqual(plan.skipped, [GAME_OBJECT]);
  });

  test("a macro the game defines is refused; a mod's is renamed in its stack", () => {
    const refused = planSageIniRename(createIndex({ macro: at(GAME_OBJECT, 1) }), { name: 'SPEED', namespaces: [] }, MOD_OBJECT, isReadOnly);

    assert.ok('refusal' in refused);

    const plan = planSageIniRename(
      createIndex({ macro: at(MOD_FX, 1), macroUses: [at(MOD_OBJECT, 3), at(OTHER_MOD, 4)] }),
      { name: 'SPEED', namespaces: [] },
      MOD_OBJECT,
      isReadOnly,
    );

    assert.ok('places' in plan);
    assert.deepStrictEqual(plan.places.map(({ uri }) => uri), [MOD_FX, MOD_OBJECT]);
  });
});
