import * as assert from 'assert';
import type { OverviewValue } from '../../game/objects/objectOverview';
import { createEditableValue, keepOpenValueEditor } from '../../webview/objectGraph/editableValue';

class FakeElement {
  children: FakeElement[] = [];
  parent: FakeElement | undefined;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  className = '';
  textContent = '';
  title = '';
  type = '';
  onclick: (() => void) | null = null;
  onchange: (() => void) | null = null;
  oninput: (() => void) | null = null;
  hidden = false;
  min = '';
  max = '';
  onkeydown: ((event: unknown) => void) | null = null;

  constructor(readonly tagName: string) {}

  classList = {
    add: (name: string) => {
      this.className = [...this.className.split(' ').filter(Boolean), name].join(' ');
    },
    contains: (name: string) => this.className.split(' ').includes(name),
  };

  get isConnected(): boolean {
    return this === fakeDocument.body || (this.parent?.isConnected ?? false);
  }

  append(...nodes: (FakeElement | string)[]) {
    for (const node of nodes) {
      if (typeof node !== 'string') {
        node.parent?.children.splice(node.parent.children.indexOf(node), 1);
        node.parent = this;
        this.children.push(node);
      }
    }
  }

  replaceChildren(...nodes: (FakeElement | string)[]) {
    this.children.forEach((child) => (child.parent = undefined));
    this.children = [];
    this.append(...nodes);
  }

  replaceWith(node: FakeElement) {
    const parent = this.parent!;

    node.parent?.children.splice(node.parent.children.indexOf(node), 1);
    parent.children[parent.children.indexOf(this)] = node;
    node.parent = parent;
    this.parent = undefined;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  listeners: Record<string, ((event: unknown) => void)[]> = {};

  addEventListener(type: string, listener: (event: unknown) => void) {
    (this.listeners[type] ??= []).push(listener);
  }

  dispatch(type: string, event: Record<string, unknown>) {
    this.listeners[type]?.forEach((listener) => listener({ stopPropagation: () => undefined, ...event }));
    this.parent?.dispatch(type, event);
  }

  focus() {
    fakeDocument.activeElement = this;
  }

  contains(other: unknown): boolean {
    return other === this || this.children.some((child) => child.contains(other));
  }

  closest(selector: string): FakeElement | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }

  querySelector(selector: string): FakeElement | null {
    for (const child of this.children) {
      const found = child.matches(selector) ? child : child.querySelector(selector);

      if (found) {
        return found;
      }
    }
    return null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.children.flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }

  dispatchEvent(event: { type: string }) {
    (event.type === 'input' ? this.oninput : this.onchange)?.();
    return true;
  }

  private matches(selector: string): boolean {
    const key = /^\[data-focus="(.*)"\]$/.exec(selector)?.[1];

    if (key !== undefined) {
      return this.dataset.focus === key;
    }
    return selector.startsWith('.')
      ? this.classList.contains(selector.slice(1))
      : selector.split(', ').some((part) => {
          const typed = /^(\w+)\[type="(\w+)"\]$/.exec(part);

          return typed ? this.tagName === typed[1] && this.type === typed[2] : part === this.tagName;
        });
  }
}

class FakeInput extends FakeElement {
  value = '';
  step = '';
  spellcheck = true;
  selectionStart: number | null = null;
  selectionEnd: number | null = null;

  setSelectionRange(start: number, end: number) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

class FakeSelect extends FakeElement {}

const fakeDocument = {
  activeElement: null as FakeElement | null,
  body: new FakeElement('body'),
  createElement: (tag: string) => (tag === 'input' ? new FakeInput(tag) : tag === 'select' ? new FakeSelect(tag) : new FakeElement(tag)),
};

const KEY = 'overview:object:3';

const createValue = (written: string): OverviewValue => ({
  node: 'object',
  line: 3,
  keyword: 'MaxHealth',
  value: written,
  shown: written,
  input: { kind: 'number', isInteger: false },
  origin: 'own',
  owner: 'TestUnit',
  isReadOnly: false,
  isTopField: false,
});

const graph = { nodes: [{ title: 'TestUnit', place: { isReadOnly: false } }], inputValues: {} } as never;

const draw = (container: FakeElement, written: string | undefined, writes: string[] = []) =>
  container.replaceChildren(
    ...(written === undefined
      ? []
      : [
          createEditableValue(createValue(written), { graph, focusKey: KEY }, { write: (_target, text) => writes.push(text), offerCopy: () => undefined }) as unknown as FakeElement,
        ]),
  );

const openAndType = async (container: FakeElement, text: string) => {
  container.querySelector(`[data-focus="${KEY}"]`)!.onclick!();
  await Promise.resolve();

  const field = fakeDocument.activeElement as FakeInput;

  field.value = text;
  field.setSelectionRange(1, 2);
  return field;
};

suite('keepOpenValueEditor', () => {
  const globals = globalThis as Record<string, unknown>;
  const saved = ['document', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'CSS'].map((name) => [name, globals[name]] as const);
  let container: FakeElement;

  setup(() => {
    Object.assign(globals, {
      document: fakeDocument,
      HTMLElement: FakeElement,
      HTMLInputElement: FakeInput,
      HTMLSelectElement: FakeSelect,
      CSS: { escape: (text: string) => text },
    });
    container = new FakeElement('div');
    fakeDocument.body.replaceChildren(container);
  });
  teardown(() => {
    for (const [name, value] of saved) {
      globals[name] = value;
    }
  });

  test('opens the editor again on the redrawn value, with what was typed, the caret and the focus', async () => {
    const writes: string[] = [];

    draw(container, '100', writes);

    const typing = await openAndType(container, '250');
    const reopen = keepOpenValueEditor(container as unknown as HTMLElement);

    draw(container, '120', writes);
    typing.onchange!();

    const isReopened = reopen();

    await Promise.resolve();

    const field = fakeDocument.activeElement as FakeInput;

    assert.deepStrictEqual(
      [isReopened, field.closest('.value-editor')?.dataset.editing, field.isConnected, field.value, field.selectionStart, field.selectionEnd, writes],
      [true, KEY, true, '250', 1, 2, []],
    );
  });

  test('a value that fails the check is not written and says why under the field; a right one is written', async () => {
    const writes: string[] = [];

    draw(container, '100', writes);

    const field = await openAndType(container, 'abc');

    field.onchange!();

    const reason = container.querySelector('.field-error')!;
    const shown = [writes.slice(), reason.textContent, reason.hidden];

    field.value = '250';
    field.onchange!();
    assert.deepStrictEqual([shown, writes], [[[], 'Write a number, as 12.5', false], ['250']]);
  });

  test('closes on Escape without writing what was typed, though the removed field commits', async () => {
    const writes: string[] = [];

    draw(container, '100', writes);

    const typing = await openAndType(container, '250');

    typing.dispatch('keydown', { key: 'Escape' });
    typing.onchange!();
    assert.deepStrictEqual([writes, container.querySelector(`[data-focus="${KEY}"]`)?.isConnected], [[], true]);
  });

  test('leaves closed an editor that wrote its value, and one whose value the drawing no longer holds', async () => {
    const writes: string[] = [];

    draw(container, '100', writes);
    (await openAndType(container, '250')).onchange!();

    const written = keepOpenValueEditor(container as unknown as HTMLElement);

    draw(container, '250');

    const isWrittenReopened = written();

    await openAndType(container, '300');

    const gone = keepOpenValueEditor(container as unknown as HTMLElement);

    draw(container, undefined);
    assert.deepStrictEqual([writes, isWrittenReopened, gone()], [['250'], false, false]);
  });
});
