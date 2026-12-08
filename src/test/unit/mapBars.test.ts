import * as assert from 'assert';
import {
  DEFAULT_LAYOUTS,
  createLayoutStore,
  getEscapeStep,
  getPanelPlacement,
  getWidthClass,
  readWindowLayouts,
} from '../../webview/map/barLayout';
import type { EscapeTargets, WindowKind } from '../../webview/map/barLayout';
import { VIEW_LAYERS } from '../../webview/map/layerSettings';
import { createStateSlot } from '../../webview/shared/createStateSlot';

const createPageState = (held?: unknown) => ({
  held,
  getState() {
    return this.held;
  },
  setState(next: unknown) {
    this.held = next;
  },
});

const createKept = (values: Record<WindowKind, unknown> = DEFAULT_LAYOUTS) => {
  const sent: [string, unknown][] = [];

  return {
    sent,
    section: {
      values: { ...values },
      set: (key: WindowKind, value: unknown) => {
        sent.push([key, value]);
      },
    },
  };
};

const NOTHING_OPEN: EscapeTargets = {
  isHelpOpen: false,
  hasDrawer: false,
  isPlacing: false,
  hasSelection: false,
  isToolLeavable: false,
  isImmersive: false,
};

suite('Map page layout', () => {
  test('a first map opens 2D with both panels, and 3D with the objects panel and the overlays, docked or popped', () => {
    assert.deepStrictEqual(DEFAULT_LAYOUTS.docked['2d'], { info: true, objects: true, overlays: true });
    assert.deepStrictEqual(DEFAULT_LAYOUTS.docked['3d'], { info: false, objects: true, overlays: true });
    assert.deepStrictEqual(DEFAULT_LAYOUTS.popped['3d'], { info: false, objects: true, overlays: true });
    assert.deepStrictEqual(readWindowLayouts(undefined), DEFAULT_LAYOUTS);
  });

  test('a layout held before keeps each panel it set; anything missing or not a switch takes the fallback', () => {
    const read = readWindowLayouts({ popped: { '3d': { info: true, objects: 'no' } }, docked: 'x' });

    assert.deepStrictEqual(read.popped['3d'], { info: true, objects: true, overlays: true });
    assert.deepStrictEqual(read.docked, DEFAULT_LAYOUTS.docked);
  });

  test('each window kind and view keeps its own layout, in the page state and for the next map', () => {
    const page = createPageState();
    const kept = createKept();
    const store = createLayoutStore(page, kept.section);

    store.toggle('info', 'wide');
    assert.strictEqual(store.layout.info, false);

    store.setView('3d');
    assert.deepStrictEqual(store.layout, DEFAULT_LAYOUTS.docked['3d']);
    store.toggle('info', 'wide');

    store.setWindowKind('popped');
    assert.deepStrictEqual(store.layout, DEFAULT_LAYOUTS.popped['3d']);
    store.setView('2d');
    assert.deepStrictEqual(store.layout, DEFAULT_LAYOUTS.popped['2d']);

    const held = page.held as { docked: Record<string, { info: boolean }> };

    assert.strictEqual(held.docked['2d'].info, false);
    assert.strictEqual(held.docked['3d'].info, true);
    assert.deepStrictEqual(
      kept.sent.map(([key]) => key),
      ['docked', 'docked'],
    );

    const rebuilt = createLayoutStore(page, createKept().section);

    assert.strictEqual(rebuilt.layout.info, false);
    rebuilt.setView('3d');
    assert.strictEqual(rebuilt.layout.info, true);
  });

  test('a new page opens with the kept layouts, and the page state wins over them', () => {
    const kept = createKept({ docked: { '2d': { objects: false } }, popped: {} });

    assert.strictEqual(createLayoutStore(createPageState(), kept.section).layout.objects, false);
    assert.strictEqual(
      createLayoutStore(createPageState({ docked: { '2d': { objects: true } } }), kept.section).layout.objects,
      true,
    );
  });

  test('the immersive view and a drawer are never kept', () => {
    const page = createPageState();
    const kept = createKept();
    const store = createLayoutStore(page, kept.section);

    store.toggleImmersive();
    store.toggle('objects', 'narrow');
    assert.strictEqual(store.isImmersive, true);
    assert.strictEqual(store.drawer, 'objects');
    assert.strictEqual(page.held, undefined);
    assert.deepStrictEqual(kept.sent, []);

    store.toggle('overlays', 'wide');
    assert.ok(!JSON.stringify(page.held).includes('immersive'));
    assert.ok(!JSON.stringify(kept.sent).includes('immersive'));
    assert.strictEqual(createLayoutStore(page, kept.section).isImmersive, false);
    assert.strictEqual(createLayoutStore(page, kept.section).drawer, undefined);
  });

  test('the page width lays the side panels out as columns, one column, or drawers closed until opened', () => {
    assert.strictEqual(getWidthClass(1500), 'wide');
    assert.strictEqual(getWidthClass(1100), 'wide');
    assert.strictEqual(getWidthClass(1099), 'medium');
    assert.strictEqual(getWidthClass(700), 'medium');
    assert.strictEqual(getWidthClass(699), 'narrow');

    const both = DEFAULT_LAYOUTS.docked['2d'];

    assert.strictEqual(getPanelPlacement(both, 'info', 'wide', 'objects', undefined), 'column');
    assert.strictEqual(getPanelPlacement(both, 'objects', 'wide', 'objects', undefined), 'column');
    assert.strictEqual(getPanelPlacement(both, 'info', 'medium', 'objects', undefined), 'none');
    assert.strictEqual(getPanelPlacement(both, 'objects', 'medium', 'objects', undefined), 'column');
    assert.strictEqual(getPanelPlacement(both, 'info', 'narrow', 'objects', undefined), 'none');
    assert.strictEqual(getPanelPlacement(both, 'objects', 'narrow', 'objects', undefined), 'none');
    assert.strictEqual(getPanelPlacement(both, 'info', 'narrow', 'objects', 'info'), 'drawer');
  });

  test('a medium page opens one side panel at a time, and a narrow one leaves the layout as it was', () => {
    const page = createPageState();
    const store = createLayoutStore(page, createKept().section);

    store.toggle('info', 'medium');
    assert.deepStrictEqual(store.layout, { info: true, objects: false, overlays: true });
    assert.strictEqual(store.lastOpened, 'info');
    store.toggle('objects', 'medium');
    assert.deepStrictEqual(store.layout, { info: false, objects: true, overlays: true });

    const before = JSON.stringify(page.held);

    store.toggle('info', 'narrow');
    assert.strictEqual(store.drawer, 'info');
    store.toggle('info', 'narrow');
    assert.strictEqual(store.drawer, undefined);
    assert.strictEqual(JSON.stringify(page.held), before);
  });

  test('Escape closes the help, then a drawer, stops placing, clears the selection, goes back to Select and leaves immersive, one at a time', () => {
    const all: EscapeTargets = {
      isHelpOpen: true,
      hasDrawer: true,
      isPlacing: true,
      hasSelection: true,
      isToolLeavable: true,
      isImmersive: true,
    };

    assert.strictEqual(getEscapeStep(all), 'help');
    assert.strictEqual(getEscapeStep({ ...all, isHelpOpen: false }), 'drawer');
    assert.strictEqual(getEscapeStep({ ...all, isHelpOpen: false, hasDrawer: false }), 'placing');
    assert.strictEqual(getEscapeStep({ ...NOTHING_OPEN, hasSelection: true, isToolLeavable: true, isImmersive: true }), 'selection');
    assert.strictEqual(getEscapeStep({ ...NOTHING_OPEN, isToolLeavable: true, isImmersive: true }), 'tool');
    assert.strictEqual(getEscapeStep({ ...NOTHING_OPEN, isImmersive: true }), 'immersive');
    assert.strictEqual(getEscapeStep(NOTHING_OPEN), undefined);
  });

  test('the Layers menu lists only the layers the view draws, in the groups of the design', () => {
    assert.deepStrictEqual(VIEW_LAYERS['2d'], ['objects', 'waypoints', 'links', 'starts', 'areas', 'boundary']);
    assert.deepStrictEqual(VIEW_LAYERS['3d'], ['objects', 'markers', 'waypoints', 'links', 'starts', 'areas', 'boundary', 'waterBorders', 'playground']);
  });

  test('two parts of the page hold their state under their own keys without writing over each other', () => {
    let held: unknown = { settings: { openedWith: 'x' } };
    const page = { getState: () => held, setState: (next: unknown) => (held = next) };
    const layout = createStateSlot(page, 'layout');
    const settings = createStateSlot(page, 'settings');

    layout.setState({ docked: {} });
    settings.setState({ openedWith: 'y' });

    assert.deepStrictEqual(held, { settings: { openedWith: 'y' }, layout: { docked: {} } });
    assert.deepStrictEqual(layout.getState(), { docked: {} });
  });
});
