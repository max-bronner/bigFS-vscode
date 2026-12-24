import { adoptStyle } from './adoptStyle';
import { createOptionMenu, type OptionMenu } from './createOptionMenu';
import { element } from './element';

export interface MenuAction {
  label: string;
  key?: string;
  title?: string;
  isSeparated?: boolean;
  isChecked?: boolean;
  isDisabled?: boolean;
  keepsOpen?: boolean;
  onSelect(): void;
}

const ACTION_MENU_STYLE = `
.option-menu-panel > .menu-action { display: flex; justify-content: space-between; gap: 18px; width: 100%; min-height: 0; box-sizing: border-box; margin: 0; padding: 3px 12px 3px 24px; border: 0; border-radius: 0; outline: none; background: transparent; color: inherit; font: inherit; text-align: left; white-space: nowrap; cursor: pointer; position: relative; }
.option-menu-panel > .menu-action:hover:not(:disabled), .option-menu-panel > .menu-action:focus-visible { background: var(--vscode-menu-selectionBackground, var(--vscode-list-hoverBackground)); color: var(--vscode-menu-selectionForeground, inherit); }
.option-menu-panel > .menu-action:disabled { opacity: 0.5; cursor: default; }
.option-menu-panel > .menu-action[aria-checked=true]::before { content: '\\2713'; position: absolute; left: 8px; }
.menu-action .key { opacity: 0.6; }
.menu-separator { height: 1px; margin: 4px 0; background: var(--vscode-menu-separatorBackground, var(--vscode-widget-border, var(--vscode-panel-border))); }
`;

export const createMenuAction = (action: Omit<MenuAction, 'isSeparated' | 'keepsOpen'>, after: () => void): HTMLButtonElement => {
  adoptStyle(ACTION_MENU_STYLE);

  const button = element('button', undefined, 'menu-action');

  button.type = 'button';
  button.append(element('span', action.label), ...(action.key ? [element('span', action.key, 'key')] : []));
  if (action.title) {
    button.title = action.title;
  }
  if (action.isChecked !== undefined) {
    button.setAttribute('role', 'menuitemcheckbox');
    button.setAttribute('aria-checked', String(action.isChecked));
  } else {
    button.setAttribute('role', 'menuitem');
  }
  button.disabled = !!action.isDisabled;
  button.onclick = () => {
    action.onSelect();
    after();
  };
  return button;
};

export const createMenuSeparator = (): HTMLElement => {
  adoptStyle(ACTION_MENU_STYLE);

  const line = element('div', undefined, 'menu-separator');

  line.setAttribute('role', 'separator');
  return line;
};

export const createActionMenu = (label: string, title: string, listActions: () => MenuAction[], className?: string): OptionMenu => {
  const menu = createOptionMenu({
    label,
    title,
    ...(className ? { className } : {}),
    onOpen: () => render(),
  });
  const render = () => {
    menu.panel.replaceChildren(
      ...listActions().flatMap((action) => [
        ...(action.isSeparated ? [createMenuSeparator()] : []),
        createMenuAction(action, () => (action.keepsOpen ? render() : menu.close())),
      ]),
    );
  };

  menu.setLabel(label);
  menu.panel.setAttribute('role', 'menu');
  return menu;
};
