import * as assert from 'assert';
import { closeOptionMenu, createOptionMenu, isInOpenOptionMenu, placeOptionPanel } from '../../webview/shared/createOptionMenu';
import type { OptionMenu } from '../../webview/shared/createOptionMenu';

type Listener = (event: FakeEvent) => void;

interface FakeEvent {
  type: string;
  target: FakeElement;
  key?: string;
  relatedTarget?: FakeElement | null;
  isStopped?: boolean;
  stopPropagation(): void;
  preventDefault(): void;
}

class FakeElement {
  tagName: string;
  parent: FakeElement | undefined;
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  classes = new Set<string>();
  listeners = new Map<string, Listener[]>();
  style: Record<string, string> = {};
  hidden = false;
  disabled = false;
  textContent = '';
  title = '';
  type = '';
  offsetWidth = 200;
  offsetHeight = 100;
  readonly classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    toggle: (name: string, isOn: boolean) => (isOn ? this.classes.add(name) : this.classes.delete(name)),
    contains: (name: string) => this.classes.has(name),
  };

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  set className(names: string) {
    this.classes = new Set(names.split(' ').filter(Boolean));
  }

  append(...nodes: FakeElement[]) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string) {
    return this.attributes.has(name);
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  toggleAttribute(name: string, isOn: boolean) {
    if (isOn) {
      this.attributes.set(name, '');
    } else {
      this.attributes.delete(name);
    }
  }

  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((each) => each !== listener));
  }

  contains(other: unknown): boolean {
    return other === this || this.children.some((child) => child.contains(other));
  }

  querySelector(): FakeElement | null {
    for (const child of this.children) {
      if (['INPUT', 'SELECT', 'BUTTON'].includes(child.tagName) && !child.disabled) {
        return child;
      }

      const below = child.querySelector();

      if (below) {
        return below;
      }
    }
    return null;
  }

  focus() {
    fakeDocument.activeElement = this;
  }

  getBoundingClientRect() {
    return { left: 100, top: 20, right: 160, bottom: 44 };
  }
}

const fakeDocument = {
  activeElement: null as FakeElement | null,
  body: new FakeElement('body'),
  listeners: new Map<string, Listener[]>(),
  createElement: (tag: string) => new FakeElement(tag),
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  },
  removeEventListener(type: string, listener: Listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((each) => each !== listener));
  },
};

const windowCapture = new Map<string, Listener[]>();

const dispatch = (target: FakeElement, type: string, fields: Partial<FakeEvent> = {}): FakeEvent => {
  const event: FakeEvent = {
    type,
    target,
    ...fields,
    stopPropagation() {
      event.isStopped = true;
    },
    preventDefault() {},
  };

  (windowCapture.get(type) ?? []).forEach((listener) => listener(event));
  (fakeDocument.listeners.get(type) ?? []).forEach((listener) => listener(event));
  for (let at: FakeElement | undefined = target; at && !event.isStopped; at = at.parent) {
    (at.listeners.get(type) ?? []).forEach((listener) => listener(event));
  }
  return event;
};

const createMenu = (label: string) => {
  const menu = createOptionMenu({ label, title: label });
  const checkbox = new FakeElement('input');

  menu.panel.append(checkbox as unknown as HTMLElement);
  fakeDocument.body.append(menu.element as unknown as FakeElement);
  return { menu, button: menu.button as unknown as FakeElement, checkbox };
};

const isOpen = (menu: OptionMenu) => [menu.isOpen(), menu.button.getAttribute('aria-expanded')];

suite('Option menu', () => {
  const globals = globalThis as Record<string, unknown>;
  const saved = ['document', 'innerWidth', 'innerHeight', 'getComputedStyle'].map((name) => [name, globals[name]] as const);

  setup(() => {
    fakeDocument.activeElement = null;
    fakeDocument.body = new FakeElement('body');
    fakeDocument.listeners.clear();
    windowCapture.clear();
    Object.assign(globals, { document: fakeDocument, innerWidth: 1000, innerHeight: 800, getComputedStyle: () => ({ maxHeight: 'none' }) });
    closeOptionMenu();
  });
  teardown(() => {
    for (const [name, value] of saved) {
      globals[name] = value;
    }
  });

  test('a press on the button opens the panel with the focus on its first control, and Escape closes it and gives the focus back', () => {
    const { menu, button, checkbox } = createMenu('Cliffs');

    assert.strictEqual(button.textContent, 'Cliffs ▾');
    dispatch(button, 'click');
    assert.deepStrictEqual(isOpen(menu), [true, 'true']);
    assert.strictEqual(fakeDocument.activeElement, checkbox);

    const escape = dispatch(checkbox, 'keydown', { key: 'Escape' });

    assert.deepStrictEqual(isOpen(menu), [false, 'false']);
    assert.strictEqual(fakeDocument.activeElement, button);
    assert.ok(escape.isStopped, 'the page never saw the Escape');
  });

  test('keys pressed in an open panel stay out of the page, and reach it once the panel is closed', () => {
    const { menu, button, checkbox } = createMenu('Edge');

    dispatch(button, 'click');
    assert.ok(dispatch(checkbox, 'keydown', { key: 'k' }).isStopped);
    menu.close();
    assert.ok(!dispatch(button, 'keydown', { key: 'k' }).isStopped);
  });

  test('a page hearing keys on the window\'s capture phase leaves those of an open menu alone, its button\'s too, and hears them once it closes', () => {
    const { menu, button } = createMenu('Snap');
    const heard: string[] = [];

    windowCapture.set('keydown', [(event) => !isInOpenOptionMenu(event.target as unknown as EventTarget) && heard.push(event.key!)]);
    dispatch(button, 'click');
    dispatch(button, 'keydown', { key: '3' });
    menu.close();
    dispatch(button, 'keydown', { key: '4' });
    assert.deepStrictEqual(heard, ['4']);
  });

  test('closing the open menu from outside, as a tool\'s options are swapped out, stops its listening', () => {
    const { menu, button } = createMenu('Edge');

    dispatch(button, 'click');
    closeOptionMenu();
    assert.ok(!menu.isOpen());
    assert.strictEqual(fakeDocument.listeners.get('pointerdown')?.length, 0);
    assert.ok(!isInOpenOptionMenu(button as unknown as EventTarget));
  });

  test('opening a menu closes the one open, so one is open at a time', () => {
    const cliffs = createMenu('Cliffs');
    const edge = createMenu('Edge');

    dispatch(cliffs.button, 'click');
    edge.menu.open();
    assert.deepStrictEqual([cliffs.menu.isOpen(), edge.menu.isOpen()], [false, true]);
  });

  test('a press outside closes the panel and a press inside keeps it open', () => {
    const { menu, button, checkbox } = createMenu('Cliffs');
    const outside = new FakeElement('div');

    fakeDocument.body.append(outside);
    dispatch(button, 'click');
    dispatch(checkbox, 'pointerdown');
    assert.ok(menu.isOpen());
    dispatch(outside, 'pointerdown');
    assert.ok(!menu.isOpen());
    assert.strictEqual(fakeDocument.listeners.get('pointerdown')?.length, 0, 'the closed menu stopped listening');
  });

  test('the focus leaving for another element closes the panel; the focus leaving the window does not', () => {
    const { menu, button, checkbox } = createMenu('Cliffs');
    const field = new FakeElement('input');

    fakeDocument.body.append(field);
    dispatch(button, 'click');
    dispatch(checkbox, 'focusout', { relatedTarget: button });
    dispatch(checkbox, 'focusout', { relatedTarget: null });
    assert.ok(menu.isOpen());
    dispatch(checkbox, 'focusout', { relatedTarget: field });
    assert.ok(!menu.isOpen());
  });

  test('a second press on the button closes the panel, and Arrow Down opens it from the keyboard', () => {
    const { menu, button } = createMenu('Cliffs');

    dispatch(button, 'click');
    dispatch(button, 'click');
    assert.ok(!menu.isOpen());
    dispatch(button, 'keydown', { key: 'ArrowDown' });
    assert.ok(menu.isOpen());
  });

  test('the button is marked while a setting differs from its default, and the mark goes once none does', () => {
    const { menu, button } = createMenu('Cliffs');

    menu.setChanged(true);
    assert.ok(button.hasAttribute('data-changed') && button.hasAttribute('aria-description'));
    menu.setChanged(false);
    assert.ok(!button.hasAttribute('data-changed') && !button.hasAttribute('aria-description'));
  });

  test('a panel opens below its button, moves left at the window\'s right edge and opens above where only above has room', () => {
    const button = { left: 100, top: 20, right: 160, bottom: 44 };

    assert.deepStrictEqual(placeOptionPanel(button, { width: 200, height: 100 }, { width: 1000, height: 800 }), { shift: 0, isAbove: false, maxHeight: 752 });
    assert.strictEqual(placeOptionPanel({ ...button, left: 900, right: 960 }, { width: 200, height: 100 }, { width: 1000, height: 800 }).shift, 104);
    assert.strictEqual(placeOptionPanel({ ...button, left: 10, right: 60 }, { width: 2000, height: 100 }, { width: 1000, height: 800 }).shift, 6, 'never past the left edge');

    const low = placeOptionPanel({ left: 100, top: 700, right: 160, bottom: 724 }, { width: 200, height: 300 }, { width: 1000, height: 800 });

    assert.deepStrictEqual(low, { shift: 0, isAbove: true, maxHeight: 696 });
  });
});
