import * as assert from 'assert';
import { createFxDraft } from '../../services/fx/fxDraft';

const URI = 'file:///mod/data/ini/fxparticlesystem.ini';
const FLAME = ['FXParticleSystem TestFlame', '  System', '    Lifetime = 10 10', '  End', 'End'];
const SMOKE = ['FXParticleSystem TestSmoke', '  System', '    Lifetime = 30 30', '  End', 'End'];
const FILE = [...FLAME, '', ...SMOKE];

const setLifetime = (line: number, value: string) => ({ line, remove: 1, insert: [`    Lifetime = ${value}`] });

suite('FX editor draft', () => {
  const edited = () => {
    const draft = createFxDraft();

    draft.stage(URI, { startLine: 6, lines: SMOKE }, setLifetime(8, '40 40'));
    return draft;
  };

  test('shows the change without touching the lines of the file', () => {
    const lines = [...FILE];
    const shown = edited().apply(URI, lines);

    assert.strictEqual(shown[8], '    Lifetime = 40 40');
    assert.deepStrictEqual(lines, FILE);
  });

  test('finds its block after another part of the file changed', () => {
    const moved = ['; a comment', ...FILE];
    const draft = edited();

    assert.strictEqual(draft.apply(URI, moved)[9], '    Lifetime = 40 40');
    assert.ok(Array.isArray(draft.place(URI, moved)));
  });

  test('refuses to write over a block that changed in the file', () => {
    const changed = FILE.map((line) => line.replace('30 30', '35 35'));

    assert.strictEqual(edited().place(URI, changed), 'TestSmoke');
  });

  test('keeps the history past a save, and starts over when the file changes elsewhere', () => {
    const draft = edited();
    const saved = draft.apply(URI, FILE);

    draft.sync(URI, FILE);
    draft.commit([{ from: URI, to: URI, lines: saved }]);
    draft.sync(URI, saved);
    assert.strictEqual(draft.count, 0);
    assert.ok(draft.undo());
    assert.deepStrictEqual(draft.apply(URI, saved), FILE);
    assert.ok(draft.redo());
    draft.sync(URI, ['; changed elsewhere', ...saved]);
    assert.strictEqual(draft.undo(), false);
  });

  test('resets to the file as one step that can be undone', () => {
    const draft = edited();

    draft.reset();
    assert.strictEqual(draft.count, 0);
    assert.ok(draft.undo());
    assert.strictEqual(draft.count, 1);
  });

  test('undoes, redoes and forgets a change set back', () => {
    const draft = edited();

    assert.ok(draft.undo());
    assert.strictEqual(draft.count, 0);
    assert.ok(draft.redo());
    assert.strictEqual(draft.count, 1);
    draft.stage(URI, { startLine: 6, lines: draft.apply(URI, FILE).slice(6) }, setLifetime(8, '30 30'));
    assert.strictEqual(draft.count, 0);
  });

  test('takes the file anew once nothing is unsaved over one that changed meanwhile', () => {
    const changed = FILE.map((line) => line.replace('30 30', '35 35'));

    for (const step of ['discard', 'undo'] as const) {
      const draft = edited();

      draft.sync(URI, FILE);
      draft.sync(URI, changed);
      if (step === 'discard') {
        draft.reset();
      } else {
        draft.undo();
      }
      draft.sync(URI, changed);
      draft.stage(URI, { startLine: 6, lines: changed.slice(6) }, setLifetime(8, '40 40'));
      assert.ok(Array.isArray(draft.place(URI, changed)), step);
    }
  });
});
