import * as assert from 'assert';
import { createRevealSession } from '../../features/scripts/revealSession';
import type { ScriptsMessage } from '../../webview/scripts/protocol';

const scriptsAt = (reveal: number[]): ScriptsMessage => ({ kind: 'scripts', name: 'a.map', scripts: [], problems: [], reveal });

suite('Script viewer reveal session', () => {
  test('the page gets the scripts once it is ready, and again each time it loads after being hidden', () => {
    const posted: number[][] = [];
    const session = createRevealSession((message) => posted.push(message.reveal!));

    session.show(scriptsAt([0, 1]));
    assert.deepStrictEqual(posted, []);
    session.ready();
    assert.deepStrictEqual(posted, [[0, 1]]);

    session.hide();
    session.ready();
    assert.deepStrictEqual(posted, [[0, 1], [0, 1]]);
  });

  test('a reveal asked for while the panel is hidden is shown when its page loads again', () => {
    const posted: number[][] = [];
    const session = createRevealSession((message) => posted.push(message.reveal!));

    session.show(scriptsAt([0]));
    session.ready();
    session.hide();
    session.show(scriptsAt([1, 2]));
    assert.deepStrictEqual(posted, [[0]]);
    session.ready();
    assert.deepStrictEqual(posted, [[0], [1, 2]]);
    session.show(scriptsAt([3]));
    assert.deepStrictEqual(posted, [[0], [1, 2], [3]]);
  });
});
