import * as assert from 'assert';
import { mock } from 'node:test';
import { commitWhenSettled, STEP_SETTLE_MS } from '../../webview/map/inspectorFields';

const createField = () => new EventTarget() as unknown as HTMLInputElement;

const fire = (field: HTMLInputElement, type: string, key?: string) => {
  const event = new Event(type);

  Object.defineProperty(event, 'key', { value: key });
  field.dispatchEvent(event);
};

suite('Map inspector fields', () => {
  setup(() => mock.timers.enable({ apis: ['setTimeout'] }));
  teardown(() => mock.timers.reset());

  test('a run of arrow steps is sent once it rests, and at once on blur', () => {
    const field = createField();
    let commits = 0;

    commitWhenSettled(field, () => commits++);
    for (let step = 0; step < 5; step++) {
      fire(field, 'keydown', 'ArrowUp');
      fire(field, 'change');
    }
    mock.timers.tick(STEP_SETTLE_MS - 1);
    assert.strictEqual(commits, 0);
    mock.timers.tick(1);
    assert.strictEqual(commits, 1);

    fire(field, 'keydown', 'ArrowDown');
    fire(field, 'change');
    fire(field, 'blur');
    assert.strictEqual(commits, 2);
    mock.timers.tick(STEP_SETTLE_MS + 100);
    assert.strictEqual(commits, 2);
  });

  test('a typed number is sent on its change at once, as before', () => {
    const field = createField();
    let commits = 0;

    commitWhenSettled(field, () => commits++);
    fire(field, 'keydown', '4');
    fire(field, 'keydown', 'Enter');
    fire(field, 'change');
    assert.strictEqual(commits, 1);
  });
});
