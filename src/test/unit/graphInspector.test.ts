import * as assert from 'assert';
import { bindSectionToggle } from '../../webview/objectGraph/inspector';

const createDetails = (): Pick<HTMLDetailsElement, 'open' | 'ontoggle'> => ({ open: false, ontoggle: null });

const toggle = (details: Pick<HTMLDetailsElement, 'open' | 'ontoggle'>) => details.ontoggle?.call(details as never, {} as ToggleEvent);

suite('Graph inspector', () => {
  test('a section opens as it does by default, and the toggle its drawing queues keeps no layout', () => {
    const details = createDetails();
    const state = { layout: { sections: {} } };
    let kept = 0;

    bindSectionToggle(details, 'inherited:object', true, state, () => (kept += 1));
    toggle(details);
    assert.deepStrictEqual([details.open, kept, state.layout.sections], [true, 0, {}]);
  });

  test('a section the user closes is kept closed in the layout, and opens closed when drawn again', () => {
    const details = createDetails();
    const state = { layout: { sections: {} } };
    let kept = 0;

    bindSectionToggle(details, 'inherited:object', true, state, () => (kept += 1));
    details.open = false;
    toggle(details);

    const redrawn = createDetails();

    bindSectionToggle(redrawn, 'inherited:object', true, state, () => (kept += 1));
    toggle(redrawn);
    assert.deepStrictEqual([kept, state.layout.sections, redrawn.open], [1, { 'inherited:object': false }, false]);
  });
});
