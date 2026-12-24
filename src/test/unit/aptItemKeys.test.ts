/// <reference lib="dom" />
import * as assert from 'assert';
import { attachItemKeys } from '../../webview/apt/itemKeys';

const element = (...matching: string[]) =>
  ({
    matches: (selector: string) => matching.some((each) => selector.includes(each)),
    closest: (selector: string) => (matching.some((each) => selector.includes(each)) ? {} : null),
  }) as unknown as Element;

const start = (options: { selected?: string; focused?: Element } = {}) => {
  const listeners = new Map<string, (event: unknown) => void>();
  const calls: string[] = [];
  const run = (name: string) => () => (calls.push(name), true);

  attachItemKeys(
    {
      addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener),
      activeElement: options.focused ?? element(),
      body: element(),
    } as unknown as Document,
    {
      isWorking: () => true,
      selectedText: () => options.selected ?? '',
      copy: run('copy'),
      cut: run('cut'),
      paste: run('paste'),
      delete: run('delete'),
      duplicate: run('duplicate'),
      openMenu: run('menu'),
    },
  );

  const fire = (type: string, init: object = {}) => {
    let isPrevented = false;

    listeners.get(type)?.({ target: element(), preventDefault: () => (isPrevented = true), defaultPrevented: false, ...init });
    return isPrevented;
  };

  return { calls, fire };
};

suite('APT item keys', () => {
  test('copy, cut and paste run off the clipboard events VS Code sends, once', () => {
    const { calls, fire } = start();

    for (const key of ['c', 'x', 'v']) {
      fire('keydown', { key, ctrlKey: true });
    }
    assert.deepStrictEqual(calls, []);
    for (const type of ['copy', 'cut', 'paste']) {
      fire(type);
    }
    assert.deepStrictEqual(calls, ['copy', 'cut', 'paste']);
  });

  test('selected text is copied as text, while delete and paste still act on the items', () => {
    const { calls, fire } = start({ selected: 'frame 0' });

    fire('copy');
    fire('cut');
    fire('paste');
    fire('keydown', { key: 'Delete' });
    assert.deepStrictEqual(calls, ['paste', 'delete']);
  });

  test('a text field keeps its own clipboard, a slider does not', () => {
    const typing = start({ focused: element('textarea') });

    typing.fire('paste');
    assert.deepStrictEqual(typing.calls, []);

    const sliding = start();

    sliding.fire('keydown', { key: 'd', ctrlKey: true, target: element('type=slider') });
    assert.deepStrictEqual(sliding.calls, ['duplicate']);
  });

  test('VS Code\'s own right click menu, which would act on nothing, is kept to text fields', () => {
    const { calls, fire } = start();

    assert.strictEqual(fire('contextmenu', { target: element('#side-panel') }), true);
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(fire('contextmenu', { target: element('main') }), true);
    assert.deepStrictEqual(calls, ['menu']);
    assert.strictEqual(fire('contextmenu', { target: element('textarea') }), false);
  });
});
