import { element } from '../shared/element';

export interface CheckMenuItem {
  label: string;
  isChecked?: boolean;
  isRadio?: boolean;
  isDisabled?: boolean;
  isSeparated?: boolean;
  keepsOpen?: boolean;
  onSelect(): void;
}

export type CheckMenuPlacement = 'below' | 'below-end' | 'above';

export interface CheckMenu {
  readonly element: HTMLElement;
  readonly button: HTMLButtonElement;
  isOpen(): boolean;
  close(): void;
}

export const createCheckMenu = (
  label: string,
  title: string,
  listItems: () => CheckMenuItem[],
  placement: CheckMenuPlacement = 'below',
): CheckMenu => {
  const wrapper = element('div', undefined, `check-menu check-menu-${placement}`);
  const button = element('button', `${label} ▾`, 'check-menu-button');
  const list = element('div', undefined, 'check-menu-list');

  button.type = 'button';
  button.title = title;
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  list.setAttribute('role', 'menu');
  list.setAttribute('aria-label', label);
  list.hidden = true;
  wrapper.append(button, list);
  wrapper.addEventListener('click', (event) => event.preventDefault());

  const getItems = () => Array.from(list.querySelectorAll<HTMLButtonElement>('[role^=menuitem]'));
  const render = (focusAt?: number) => {
    list.replaceChildren(
      ...listItems().flatMap((item) => {
        const row = element('button', item.label, 'check-menu-item');

        row.type = 'button';
        row.tabIndex = -1;
        if (item.isChecked === undefined) {
          row.setAttribute('role', 'menuitem');
        } else {
          row.setAttribute('role', item.isRadio ? 'menuitemradio' : 'menuitemcheckbox');
          row.setAttribute('aria-checked', String(item.isChecked));
        }
        if (item.isDisabled) {
          row.setAttribute('aria-disabled', 'true');
        }
        row.onclick = () => {
          const at = getItems().indexOf(row);

          if (item.isDisabled) {
            return;
          }
          item.onSelect();
          if (item.isChecked === undefined && !item.keepsOpen) {
            close();
            button.focus();
          } else {
            render(at);
          }
        };

        const separator = item.isSeparated ? element('div', undefined, 'check-menu-separator') : undefined;

        separator?.setAttribute('role', 'separator');
        return separator ? [separator, row] : [row];
      }),
    );
    if (focusAt !== undefined) {
      getItems()[focusAt]?.focus();
    }
  };
  const onOutside = (event: PointerEvent) => {
    if (!wrapper.contains(event.target as Node)) {
      close();
    }
  };
  const open = (focusAt?: number) => {
    render(focusAt);
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    window.addEventListener('pointerdown', onOutside, true);
  };
  const close = () => {
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    window.removeEventListener('pointerdown', onOutside, true);
  };

  button.onclick = () => (list.hidden ? open() : close());
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open(event.key === 'ArrowDown' ? 0 : listItems().length - 1);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  list.addEventListener('keydown', (event) => {
    const items = getItems();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      items[event.key === 'Home' ? 0 : items.length - 1]?.focus();
    } else if (event.key === 'Escape') {
      close();
      button.focus();
    } else if (event.key === 'Tab') {
      close();
      return;
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  return { element: wrapper, button, isOpen: () => !list.hidden, close };
};
