import { element } from '../../shared/element';
import { searchCalls, type CallEntry, type CallPart } from '../../../game/mapScripts/callCatalogue';
import { openPopover } from './popover';
import { l10n } from '../../../core/l10n';

const MAX_LISTED = 80;

const recent: string[] = [];

export const openAddCallPopup = (anchor: HTMLElement, part: CallPart, catalogue: readonly CallEntry[], add: (entry: CallEntry) => void): void => {
  const title = part === 'condition' ? l10n.t('Add a condition') : l10n.t('Add an action');
  const entries = catalogue.filter((entry) => entry.part === part);

  openPopover(
    anchor,
    title,
    (box, close) => {
      const search = element('input');
      const chips = element('div', undefined, 'script-chips');
      const list = element('div', undefined, 'script-choices');
      const help = element('div', undefined, 'script-call-help');
      let category = '';
      let shown: CallEntry[] = [];
      let active = 0;
      const categories = [...new Set(entries.map((entry) => entry.category))].sort();

      search.type = 'search';
      search.placeholder = l10n.t('What should happen? Try "message", "spawn", "timer"');
      search.setAttribute('aria-label', title);
      search.setAttribute('role', 'combobox');
      search.setAttribute('aria-expanded', 'true');
      list.setAttribute('role', 'listbox');
      list.id = 'script-call-list';
      search.setAttribute('aria-controls', list.id);

      const select = document.createElement('select');

      select.setAttribute('aria-label', l10n.t('Category'));
      select.append(new Option(l10n.t('All categories'), ''), ...categories.map((name) => new Option(name, name)));
      select.onchange = () => {
        category = select.value;
        active = 0;
        render();
      };
      chips.append(select);

      const choose = (entry: CallEntry) => {
        const key = `${entry.part}:${entry.name}`;

        recent.splice(0, recent.length, key, ...recent.filter((other) => other !== key).slice(0, 7));
        close();
        add(entry);
      };
      const showHelp = () => {
        const entry = shown[active];

        help.replaceChildren();
        if (!entry) {
          return;
        }
        if (entry.help) {
          help.append(element('div', entry.help));
        }
        if (entry.title) {
          help.append(element('div', entry.title, 'script-where'));
        }
        if (!entry.types) {
          help.append(element('div', l10n.t('bigFS does not know what values this takes: add them yourself. A wrong set can stop the game.'), 'script-warning'));
        }
        help.append(element('code', `${entry.name}${entry.types ? `(${entry.types.length})` : ''}`));
        search.setAttribute('aria-activedescendant', `script-call-${active}`);
        for (const [at, row] of [...list.children].entries()) {
          row.setAttribute('aria-selected', String(at === active));
        }
        list.children[active]?.scrollIntoView({ block: 'nearest' });
      };
      const render = () => {
        const query = search.value.trim();
        const found = searchCalls(category ? entries.filter((entry) => entry.category === category) : entries, query);
        const used = !query && !category ? recent.flatMap((key) => entries.find((entry) => `${entry.part}:${entry.name}` === key) ?? []) : [];

        shown = [...used, ...found.filter((entry) => !used.includes(entry))].slice(0, MAX_LISTED);
        active = 0;
        list.replaceChildren(
          ...shown.map((entry, at) => {
            const row = element('button', entry.label, 'script-choice');

            row.type = 'button';
            row.id = `script-call-${at}`;
            row.setAttribute('role', 'option');
            row.onclick = () => choose(entry);
            row.onpointerenter = () => {
              active = at;
              showHelp();
            };
            row.append(element('span', at < used.length ? l10n.t('recent') : entry.category, 'script-where'));
            return row;
          }),
        );
        if (!shown.length) {
          list.append(element('div', l10n.t('Nothing matches. Try another word.'), 'script-where'));
        } else if (found.length > MAX_LISTED) {
          list.append(element('div', l10n.t('{0} more: type to narrow', found.length - MAX_LISTED), 'script-where'));
        }
        showHelp();
      };

      search.oninput = render;
      search.onkeydown = (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          active = Math.max(0, Math.min(shown.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
          showHelp();
        } else if (event.key === 'Enter' && shown[active]) {
          event.preventDefault();
          choose(shown[active]);
        }
      };
      box.append(element('div', title, 'script-popover-title'), search, chips, list, help);
      render();
    },
    'wide',
  );
};
