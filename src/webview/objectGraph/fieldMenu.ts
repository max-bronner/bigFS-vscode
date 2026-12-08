import type { SchemaFieldDescription } from '../../game/objects/objectBlocks';
import { l10n } from '../../core/l10n';
import { createButton } from '../shared/createButton';
import { element } from '../shared/element';

const FIELDS_SHOWN = 200;

export interface FieldChoice {
  keyword: string;
  value: string;
  isBlock: boolean;
}

export interface FieldMenuOptions {
  title: string;
  id: string;
  fields: readonly string[];
  blocks: readonly string[];
  add(choice: FieldChoice): void;
}

export interface FieldMenu {
  box: HTMLElement;
  search: HTMLInputElement;
  describe(described: readonly SchemaFieldDescription[]): void;
}

const ANY_VALUE = l10n.t('value');

export const toValuePlaceholder = (description: string): string => {
  const takes = description.split(';')[0].trim();
  const named = /^names (an?) (.+)$/.exec(takes);

  if (named) {
    return named[1] === 'an' ? l10n.t('an {0} name', named[2]) : l10n.t('a {0} name', named[2]);
  }
  return takes.startsWith('the engine') ? ANY_VALUE : takes || ANY_VALUE;
};

export const createFieldMenu = ({ title, id, fields: offered, blocks: blockNames, add }: FieldMenuOptions): FieldMenu => {
  const box = element('div', undefined, 'picker menu field-menu');
  const search = element('input');
  const list = element('ul');
  const chosen = element('div', l10n.t('Pick a field or block, then give it a value'), 'field-chosen muted');
  const value = element('input');
  const problem = element('div', undefined, 'field-problem');
  const listId = `field-list-${id.replace(/[^\w-]/g, '_')}`;
  const blocks = new Set(blockNames.map((name) => name.toLowerCase()));
  const blockEntries = blockNames.map((name) => ({ name, description: l10n.t('a block inside; the value is what its header writes, if anything') }));
  let fields = [...offered.map((name) => ({ name, description: '' })), ...blockEntries];
  let shown: typeof fields = [];
  let active = 0;
  let picked: string | undefined;

  const addButton = createButton(l10n.t('Add'), l10n.t('Add it to {0}', title), () => {
    const isBlock = picked !== undefined && blocks.has(picked.toLowerCase());

    if (!picked || (!isBlock && !value.value.trim())) {
      problem.textContent = picked ? l10n.t('Give {0} a value', picked) : l10n.t('Pick a field or block first');
      (picked ? value : search).focus();
      return;
    }
    add({ keyword: picked, value: value.value, isBlock });
  });
  const pick = (name: string) => {
    const field = fields.find((each) => each.name === name);

    picked = name;
    search.value = name;
    problem.textContent = '';
    chosen.textContent = field?.description ? l10n.t('Takes {0}', field.description) : l10n.t('Give it a value');
    chosen.classList.remove('muted');
    value.placeholder = blocks.has(name.toLowerCase()) ? l10n.t('header value, if any') : toValuePlaceholder(field?.description ?? '');
    value.focus();
  };
  const render = () => {
    const query = search.value.trim().toLowerCase();
    const matches = (text: string) => text.toLowerCase().includes(query);

    shown = [
      ...fields.filter((field) => field.name.toLowerCase().startsWith(query)),
      ...fields.filter((field) => !field.name.toLowerCase().startsWith(query) && (matches(field.name) || matches(field.description))),
    ].slice(0, FIELDS_SHOWN);
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.replaceChildren(
      ...shown.map((field, index) => {
        const item = element('li');

        item.id = `${listId}-${index}`;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(index === active));
        item.append(element('span', field.name, 'field-name'), element('span', field.description, 'field-description'));
        item.onpointerdown = (event) => {
          event.preventDefault();
          pick(field.name);
        };
        return item;
      }),
    );
    if (!shown.length) {
      list.append(element('li', l10n.t('No field matches'), 'muted'));
    }
    search.setAttribute('aria-activedescendant', shown.length ? `${listId}-${active}` : '');
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  };

  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', l10n.t('Add a field or block to {0}', title));
  search.type = 'text';
  search.placeholder = l10n.t('Search fields and blocks…');
  search.spellcheck = false;
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-controls', listId);
  search.setAttribute('aria-expanded', 'true');
  search.setAttribute('aria-label', l10n.t('Field to add'));
  list.id = listId;
  list.setAttribute('role', 'listbox');
  value.type = 'text';
  value.placeholder = ANY_VALUE;
  value.spellcheck = false;
  value.setAttribute('aria-label', l10n.t('Value of the field'));
  problem.setAttribute('role', 'alert');
  search.oninput = () => {
    active = 0;
    picked = undefined;
    problem.textContent = '';
    render();
  };
  value.oninput = () => {
    problem.textContent = '';
  };
  search.onkeydown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      active = Math.max(0, Math.min(shown.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
      render();
    } else if (event.key === 'Enter' && shown[active]) {
      event.preventDefault();
      pick(shown[active].name);
    }
  };
  value.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addButton.click();
    }
  };

  const row = element('div', undefined, 'menu-row');

  row.append(value, addButton);
  box.append(element('div', l10n.t('Add a field or block to {0}', title), 'picker-title'), search, list, chosen, row, problem);
  render();
  return {
    box,
    search,
    describe(described) {
      const names = new Set(offered.map((name) => name.toLowerCase()));

      fields = [...described.filter((field) => names.has(field.name.toLowerCase())), ...blockEntries];
      render();
    },
  };
};
