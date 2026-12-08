import * as assert from 'assert';
import type * as vscode from 'vscode';
import { findGraphUsers } from '../../services/ini/graphUsers';
import type { GraphPlace } from '../../game/objects/objectGraph';
import type { SageIniIndex } from '../../services/ini/sageIniIndex';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { loadSageIniSchema } from './loadSageIniSchema';

const schema = loadSageIniSchema();

const BUTTONS = [
  'CommandButton Command_TestA',
  '  SpecialPower = SpecialAbilityTest',
  'End',
  '',
  'CommandButton Command_TestB',
  '  Options = NONE',
  'End',
  '',
  'CommandButton Command_TestC',
  '  SpecialPower = SpecialAbilityTest',
  'End',
  '',
];

suite('Graph users', () => {
  test('finds the top-level block each reference sits in, and none for a reference between blocks', async () => {
    const uri = { toString: () => 'file:///buttons.ini' } as unknown as vscode.Uri;
    const parsed = parseSageIni(BUTTONS, schema);
    const index = {
      findReferences: () => [1, 3, 9].map((line) => ({ uri, line })),
      findDefinitions: (_keyword: string, name: string) => {
        const block = parsed.blocks.find((each) => each.name === name);

        return block ? [{ uri, line: block.startLine }] : [];
      },
    } as unknown as SageIniIndex;
    const { users, more } = await findGraphUsers(
      index,
      { keyword: 'SpecialPower', name: 'SpecialAbilityTest' },
      uri,
      async () => ({ parsed, lines: BUTTONS }),
      (_at, line) => ({ line }) as GraphPlace,
    );

    assert.deepStrictEqual(
      [users.map((user) => [user.name, user.place.line]), more],
      [
        [
          ['Command_TestA', 0],
          ['Command_TestC', 8],
        ],
        0,
      ],
    );
  });
});
