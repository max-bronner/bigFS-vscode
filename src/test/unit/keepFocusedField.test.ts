import * as assert from 'assert';
import { keepFocusedField } from '../../webview/shared/keepFocusedField';

class FakeElement {
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];

  focus() {
    fakeDocument.activeElement = this;
  }

  contains(other: unknown): boolean {
    return other === this || this.children.some((child) => child.contains(other));
  }

  querySelector(selector: string): FakeElement | null {
    const key = /^\[data-focus="(.*)"\]$/.exec(selector)?.[1];

    return this.children.find((child) => child.dataset.focus === key) ?? null;
  }
}

class FakeInput extends FakeElement {
  type = 'text';
  value = '';
  selectionStart: number | null = null;
  selectionEnd: number | null = null;

  setSelectionRange(start: number, end: number) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

const fakeDocument: { activeElement: FakeElement | null } = { activeElement: null };

const createField = (key: string, value: string) => {
  const input = new FakeInput();

  input.dataset.focus = key;
  input.value = value;
  return input;
};

suite('keepFocusedField', () => {
  const globals = globalThis as Record<string, unknown>;
  const saved = ['document', 'HTMLElement', 'HTMLInputElement', 'CSS'].map((name) => [name, globals[name]] as const);

  setup(() => {
    Object.assign(globals, {
      document: fakeDocument,
      HTMLElement: FakeElement,
      HTMLInputElement: FakeInput,
      CSS: { escape: (text: string) => text },
    });
  });
  teardown(() => {
    for (const [name, value] of saved) {
      globals[name] = value;
    }
  });

  test('gives the typed text, the caret and the focus back to the field of the same key once redrawn', () => {
    const container = new FakeElement();
    const typing = createField('unit:maxhealth:0', '25');

    container.children = [createField('unit:armor:0', 'TestArmor'), typing];
    typing.focus();
    typing.setSelectionRange(1, 2);

    const restore = keepFocusedField(container as unknown as HTMLElement);
    const redrawn = createField('unit:maxhealth:0', '100');

    container.children = [createField('unit:armor:0', 'TestArmor'), redrawn];

    assert.strictEqual(restore(), redrawn as unknown as HTMLElement);
    assert.deepStrictEqual(
      [fakeDocument.activeElement === redrawn, redrawn.value, redrawn.selectionStart, redrawn.selectionEnd],
      [true, '25', 1, 2],
    );
  });

  test('gives nothing back when the focus was outside the container or its field is gone', () => {
    const container = new FakeElement();
    const typing = createField('unit:maxhealth:0', '25');

    container.children = [typing];
    new FakeElement().focus();

    const outside = keepFocusedField(container as unknown as HTMLElement);

    typing.focus();

    const gone = keepFocusedField(container as unknown as HTMLElement);

    container.children = [];
    assert.deepStrictEqual([outside(), gone()], [undefined, undefined]);
  });
});
