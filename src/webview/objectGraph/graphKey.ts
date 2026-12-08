import { l10n } from '../../core/l10n';
import { createButton } from '../shared/createButton';
import { element } from '../shared/element';
import { createFamilyIcon, paintFamily } from './familyView';
import { NAMESPACE_FAMILIES } from './namespaceStyle';

export const KEY_MARKS: readonly { mark: string; meaning: string }[] = [
  { mark: l10n.t('Grey'), meaning: l10n.t('a block of this object, wired from its slot (Body, Behavior…)') },
  { mark: l10n.t('Icon on a port'), meaning: l10n.t('the kind of definition it names; hover it for the full name') },
  { mark: l10n.t('Dashed red'), meaning: l10n.t('missing: nothing of that name is defined') },
  { mark: l10n.t('🔒 and a hollow dot'), meaning: l10n.t("in the game's own files, which bigFS never changes; click the lock to edit it in your mod") },
  { mark: l10n.t('Dashed dot with +'), meaning: l10n.t('not on the plane yet; click + to show it') },
  { mark: l10n.t('Dashed box'), meaning: l10n.t('the parts of one ability or one weapon set; drag its bar to move them together, ▾ to fold it') },
  { mark: '≡', meaning: l10n.t('on a node with values: extend it to list them and change them in place; again for compact') },
  { mark: '#4', meaning: l10n.t("the block's place in the object; the inspector moves it") },
  { mark: l10n.t('Inspector'), meaning: l10n.t('select a node to see and change all its fields on the right; ＋ adds a field or block') },
];

export const KEY_SHORTCUTS: readonly { keys: string; action: string }[] = [
  { keys: 'Shift+A', action: l10n.t('add an ability, a block or a field') },
  { keys: 'Ctrl+F', action: l10n.t('search node names, fields and values; Enter or F3 for the next, Shift for the one before') },
  { keys: 'Alt+←', action: l10n.t('back to what was shown before') },
  { keys: 'F', action: l10n.t('fit everything in view') },
  { keys: 'Shift+E', action: l10n.t('expand all: every node lists its values, to change in place') },
  { keys: 'Shift+C', action: l10n.t('collapse all: every node back to its ports') },
  { keys: l10n.t('0, + and -'), action: l10n.t('zoom to 100%, in and out') },
  { keys: l10n.t('Shift and drag'), action: l10n.t('select the nodes in a box') },
  { keys: l10n.t('Double-click'), action: l10n.t('zoom to 100% on a node') },
  { keys: 'Tab, Enter, Esc', action: l10n.t('move from node to node, go into one and its ports with the arrows, leave it') },
  { keys: l10n.t('Arrows'), action: l10n.t('move the selected nodes; with Shift, further') },
  { keys: 'Delete', action: l10n.t('remove the selected wire or block, or delete the selected definition') },
  { keys: 'Ctrl+C, Ctrl+V', action: l10n.t("copy the selected node's INI text; paste INI text into the selected node, else the object or the mod") },
  { keys: 'Ctrl+D', action: l10n.t('duplicate the selected block, section or definition') },
  { keys: 'F2', action: l10n.t('rename the selected definition, or the tag of a block') },
  { keys: 'Shift+F10', action: l10n.t('open the menu of the selected node') },
  { keys: 'Ctrl+Z, Ctrl+Y', action: l10n.t('undo and redo in the text') },
  { keys: 'Esc', action: l10n.t('close a menu, clear the selection') },
];

export const createGraphKey = (onClose: () => void): HTMLElement => {
  const box = element('div', undefined, 'picker menu key-menu');
  const families = element('ul', undefined, 'key-list');
  const marks = element('ul', undefined, 'key-list');
  const shortcuts = element('ul', undefined, 'key-list');
  const close = createButton(l10n.t('Close'), l10n.t('Close the key'), onClose);
  const actions = element('div', undefined, 'menu-row key-actions');

  for (const family of NAMESPACE_FAMILIES) {
    const item = element('li');
    const swatch = element('span', undefined, 'key-swatch');

    swatch.append(createFamilyIcon(family));
    paintFamily(swatch, family);
    item.append(swatch, element('strong', family.name), element('span', ` ${family.examples}`, 'muted'));
    families.append(item);
  }
  for (const { mark, meaning } of KEY_MARKS) {
    const item = element('li');

    item.append(element('strong', mark), element('span', ` ${meaning}`, 'muted'));
    marks.append(item);
  }
  for (const { keys, action } of KEY_SHORTCUTS) {
    const item = element('li');

    item.append(element('kbd', keys), element('span', ` ${action}`, 'muted'));
    shortcuts.append(item);
  }

  box.tabIndex = -1;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', l10n.t('Key to the object graph'));
  actions.append(close);
  box.append(
    element('div', l10n.t('Colours: what a node or port is'), 'picker-title'),
    families,
    element('div', l10n.t('Marks'), 'picker-title'),
    marks,
    element('div', l10n.t('Keys'), 'picker-title'),
    shortcuts,
    actions,
  );
  return box;
};
