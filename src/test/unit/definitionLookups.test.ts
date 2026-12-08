import * as assert from 'assert';
import { createDefinitionFinder } from '../../services/ini/definitionLookups';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import type { ParseCache } from '../../services/ini/workspaceText';
import { loadSageIniSchema } from './loadSageIniSchema';

suite('Definition lookups', () => {
  test('finds the block a definition starts on in its parsed file, for each of several lookups of one parse', async () => {
    const parsed = parseSageIni(['Weapon A', '  AttackRange = 10', 'End', '', 'Weapon B', '  AttackRange = 20', 'End'], loadSageIniSchema());
    const lines: Record<string, number> = { a: 0, b: 4 };
    const index = { findDefinitions: (_namespace: string, name: string) => [{ uri: 'file:///weapon.ini', line: lines[name.toLowerCase()] }] } as unknown as SageIniIndex;
    const parses = { get: async () => parsed } as unknown as ParseCache;
    const find = createDefinitionFinder(index, parses, undefined as never);

    assert.deepStrictEqual(
      [(await find('Weapon', 'B'))?.block.startLine, (await find('Weapon', 'A'))?.block.startLine],
      [4, 0],
    );
  });
});
