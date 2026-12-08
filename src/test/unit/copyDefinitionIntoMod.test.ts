import * as assert from 'assert';
import type { BuiltObjectGraph } from '../../game/objects/objectGraph';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const schema = loadSageIniSchema();

const vscodeStub = {
  Uri: { parse: (value: string) => ({ toString: () => value }) },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { copyDefinitionIntoMod } = requireWithVscode(
  vscodeStub,
  () => require('../../features/objectGraph/copyDefinitionIntoMod') as typeof import('../../features/objectGraph/copyDefinitionIntoMod'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const DRAWN = ['Weapon TestSword', '  PrimaryDamage = 10', 'End'];

const built = {
  graph: {
    name: 'TestUnit',
    nodes: [
      {
        id: 'def:weapon:testsword',
        kind: 'definition',
        namespace: 'Weapon',
        title: 'TestSword',
        place: { uri: 'file:///library.ini', line: 0, kind: 'archive', path: 'library.ini', isReadOnly: true },
      },
    ],
    wires: [],
  },
  snapshots: { 'def:weapon:testsword': { startLine: 0, lines: DRAWN } },
} as unknown as BuiltObjectGraph;

const createServices = (lines: string[]) =>
  ({
    archives: { loadOrder: { findSource: () => undefined }, getSources: () => [] },
    gameView: {},
    index: {},
    parses: { getFile: async () => ({ lines, parsed: parseSageIni(lines, schema) }) },
  }) as unknown as Parameters<typeof copyDefinitionIntoMod>[0];

const copy = (lines: string[]) =>
  copyDefinitionIntoMod(createServices(lines), built, vscodeStub.Uri.parse('file:///unit.ini') as never, {
    node: 'def:weapon:testsword',

    name: 'TestSword',
  });

suite('copyDefinitionIntoMod', () => {
  test('a definition whose file changed since the graph was drawn is not copied from the drawn lines', async () => {
    const changed = await copy(['Weapon TestSword', '  PrimaryDamage = 25', 'End']);
    const unchanged = await copy(DRAWN);

    assert.deepStrictEqual([changed.kind, unchanged.kind], ['stale', 'refused']);
  });
});
