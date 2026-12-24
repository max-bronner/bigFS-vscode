import * as assert from 'assert';
import { createColourSession } from '../../webview/shared/createColourSession';

const OPENING = { red: 1, green: 0.5, blue: 0, alpha: 1 };
const PICKED = { red: 0, green: 0, blue: 1, alpha: 1 };
const LATER = { red: 0, green: 1, blue: 0, alpha: 0.5 };

suite('Colour picker sessions', () => {
  test('each commit of a new colour sends it once', () => {
    const session = createColourSession(OPENING, false);

    assert.deepStrictEqual(session.commit(PICKED, false), PICKED);
    assert.strictEqual(session.commit(PICKED, false), undefined);
    assert.strictEqual(session.commit(PICKED, true), undefined);
    assert.deepStrictEqual(session.commit(LATER, true), LATER);
  });

  test('closing on the opening colour sends nothing', () => {
    assert.strictEqual(createColourSession(OPENING, false).commit({ ...OPENING }, true), undefined);
  });

  test('Escape before any commit restores the opening colour and sends nothing', () => {
    assert.deepStrictEqual(createColourSession(OPENING, false).cancel(), { restored: OPENING, change: undefined });
  });

  test('Escape after a release sent a colour writes the opening colour back', () => {
    const session = createColourSession(OPENING, false);

    session.commit(PICKED, false);
    assert.deepStrictEqual(session.cancel(), { restored: OPENING, change: OPENING });
  });

  test('a session that commits on close sends only the closing colour, and nothing on Escape', () => {
    const waiting = createColourSession(OPENING, true);

    assert.strictEqual(waiting.commit(PICKED, false), undefined);
    assert.deepStrictEqual(waiting.commit(LATER, true), LATER);

    const cancelled = createColourSession(OPENING, true);

    cancelled.commit(PICKED, false);
    assert.deepStrictEqual(cancelled.cancel(), { restored: OPENING, change: undefined });
  });
});
