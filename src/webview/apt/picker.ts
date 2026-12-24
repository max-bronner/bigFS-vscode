import { l10n } from '../../core/l10n';

export interface PickRow {
  tag?: string;
  title: string;
  detail?: string;
  pick(isShift: boolean): void;
}

export interface Picker {
  update(): void;
  close(): void;
}

let openOne: Picker | undefined;

export const closePicker = (): void => openOne?.close();

export const isPickerOpen = (): boolean => !!openOne;

export const openPicker = (options: {
  placeholder: string;
  hint?: string;
  rows(query: string): PickRow[];
  empty(): string;
}): Picker => {
  closePicker();

  const backdrop = document.createElement('div');
  const box = document.createElement('div');
  const input = document.createElement('input');
  const list = document.createElement('div');
  const hint = document.createElement('div');
  let rows: PickRow[] = [];
  let active = 0;

  backdrop.className = 'picker-backdrop';
  box.className = 'picker';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', options.placeholder);
  input.className = 'picker-input';
  input.placeholder = options.placeholder;
  list.className = 'picker-list';
  list.setAttribute('role', 'listbox');
  hint.className = 'picker-hint muted';
  hint.textContent = options.hint ?? l10n.t('Enter to choose, Esc to close');
  box.append(input, list, hint);
  backdrop.append(box);

  const picker: Picker = {
    update: () => {
      rows = options.rows(input.value.trim());
      active = Math.min(active, Math.max(0, rows.length - 1));
      list.replaceChildren(
        ...rows.map((row, index) => {
          const element = document.createElement('div');
          const title = document.createElement('span');
          const detail = document.createElement('span');

          element.className = 'row picker-row' + (index === active ? ' selected' : '');
          element.setAttribute('role', 'option');
          element.setAttribute('aria-selected', String(index === active));
          if (row.tag) {
            const tag = document.createElement('span');

            tag.className = 'picker-tag';
            tag.textContent = row.tag;
            element.append(tag);
          }
          title.className = 'row-name';
          title.textContent = row.title;
          detail.className = 'row-detail';
          detail.textContent = row.detail ?? '';
          element.title = `${row.title} ${row.detail ?? ''}`.trim();
          element.append(title, detail);
          element.onmousedown = (event) => {
            event.preventDefault();
            picker.close();
            row.pick(event.shiftKey);
          };
          return element;
        }),
      );
      if (!rows.length) {
        const none = document.createElement('div');

        none.className = 'picker-hint muted';
        none.textContent = options.empty();
        list.append(none);
      }
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    },
    close: () => {
      backdrop.remove();
      openOne = undefined;
    },
  };

  input.oninput = () => {
    active = 0;
    picker.update();
  };
  input.onkeydown = (event) => {
    const move = (by: number) => {
      active = (active + by + rows.length) % Math.max(1, rows.length);
      picker.update();
    };

    if (event.key === 'ArrowDown') {
      move(1);
    } else if (event.key === 'ArrowUp') {
      move(-1);
    } else if (event.key === 'Enter') {
      const row = rows[active];

      if (row) {
        picker.close();
        row.pick(event.shiftKey);
      }
    } else if (event.key === 'Escape') {
      picker.close();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  backdrop.onmousedown = (event) => {
    if (event.target === backdrop) {
      picker.close();
    }
  };
  document.body.append(backdrop);
  openOne = picker;
  picker.update();
  input.focus();
  return picker;
};
