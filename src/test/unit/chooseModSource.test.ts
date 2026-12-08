import * as assert from 'assert';
import { chooseModSource } from '../../game/install/chooseModSource';
import type { ModCandidate } from '../../game/install/chooseModSource';

const rotwk: ModCandidate = { id: 'rotwk', kind: 'rotwk', isReadOnly: true };
const bfme2: ModCandidate = { id: 'bfme2', kind: 'bfme2', isReadOnly: false };
const mine: ModCandidate = { id: 'mine', kind: 'mod', isReadOnly: false };
const other: ModCandidate = { id: 'other', kind: 'mod', isReadOnly: false };
const shipped: ModCandidate = { id: 'shipped', kind: 'mod', isReadOnly: true };

suite('chooseModSource', () => {
  test('takes the writable mod the edited file lives in', () => {
    assert.deepStrictEqual(chooseModSource([rotwk, mine, other], other), { kind: 'chosen', source: other });
  });

  test('never chooses a game install or a read-only folder, even the one the file lives in', () => {
    assert.deepStrictEqual(
      [chooseModSource([rotwk, bfme2, shipped, mine], bfme2), chooseModSource([rotwk, bfme2, shipped], rotwk)],
      [
        { kind: 'chosen', source: mine },
        { kind: 'none', reason: 'No mod folder to write into: open or add a folder that is not a game install' },
      ],
    );
  });

  test('asks between several writable mods', () => {
    assert.deepStrictEqual(chooseModSource([rotwk, mine, other], undefined), { kind: 'ask', sources: [mine, other] });
  });
});
