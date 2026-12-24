import { adoptStyle } from './adoptStyle';
import { element } from './element';
import { l10n } from '../../core/l10n';

export interface OptionMenuOptions {
  label: string;
  title: string;
  panelLabel?: string;
  className?: string;
  onOpen?(): void;
  onClose?(): void;
}

export interface OptionMenu {
  readonly element: HTMLElement;
  readonly button: HTMLButtonElement;
  readonly panel: HTMLElement;
  isOpen(): boolean;
  open(): void;
  close(): void;
  setLabel(label: string): void;
  setChanged(isChanged: boolean): void;
  place(): void;
}

export interface ScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PanelPlace {
  shift: number;
  isAbove: boolean;
  maxHeight: number;
}

const EDGE_GAP = 4;
const LEAST_HEIGHT = 120;

const FOCUSABLE = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const placeOptionPanel = (
  button: ScreenBox,
  panel: { width: number; height: number },
  window: { width: number; height: number },
): PanelPlace => {
  const below = window.height - button.bottom - EDGE_GAP;
  const above = button.top - EDGE_GAP;
  const isAbove = panel.height > below && above > below && above >= Math.min(panel.height, LEAST_HEIGHT);
  const overflow = button.left + panel.width - (window.width - EDGE_GAP);
  const shift = Math.max(0, Math.min(overflow, button.left - EDGE_GAP));

  return { shift, isAbove, maxHeight: Math.max(isAbove ? above : below, LEAST_HEIGHT) };
};

let shown: OptionMenu | undefined;

export const isInOpenOptionMenu = (target: EventTarget | null): boolean => !!shown && shown.element.contains(target as Node);

export const closeOptionMenu = (): void => shown?.close();

const OPTION_MENU_STYLE = `
:where(.option-menu) { position: relative; display: inline-block; }
:where(.option-menu-panel) { position: absolute; z-index: 40; top: 100%; left: 0; margin-top: 2px; min-width: 180px; box-sizing: border-box; overflow: auto; padding: 4px 0; display: flex; flex-direction: column; overscroll-behavior: contain; background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #252526)); color: var(--vscode-menu-foreground, var(--vscode-foreground, #ccc)); border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border)); box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36)); }
.option-menu-panel[hidden] { display: none; }
.option-menu-above > .option-menu-panel { top: auto; bottom: 100%; margin: 0 0 2px; }
:where(.option-menu-row) { display: flex; align-items: center; gap: 4px; padding: 2px 8px; white-space: nowrap; }
:where(.option-menu-row input[type=number]) { width: 5em; }
.option-menu-button[data-changed]::after { content: ''; display: inline-block; width: 6px; height: 6px; margin-left: 4px; vertical-align: middle; border-radius: 50%; background: var(--vscode-notificationsInfoIcon-foreground, var(--vscode-focusBorder, #3794ff)); }
`;

const getClipRight = (element: HTMLElement): number => {
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowX !== 'visible') {
      return Math.min(innerWidth, parent.getBoundingClientRect().left + parent.clientLeft + parent.clientWidth);
    }
  }
  return innerWidth;
};

export const createOptionMenu = (options: OptionMenuOptions): OptionMenu => {
  adoptStyle(OPTION_MENU_STYLE);

  const root = element('span', undefined, `option-menu${options.className ? ` ${options.className}` : ''}`);
  const button = element('button', undefined, 'option-menu-button');
  const panel = element('div', undefined, 'option-menu-panel');

  button.type = 'button';
  button.title = options.title;
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', options.panelLabel ?? options.label);
  panel.hidden = true;
  root.append(button, panel);

  const onOutside = (event: Event) => {
    if (!root.contains(event.target as Node)) {
      menu.close();
    }
  };
  const place = () => {
    panel.style.maxHeight = '';
    root.classList.remove('option-menu-above');
    panel.style.left = '';

    const box = button.getBoundingClientRect();
    const where = placeOptionPanel(box, { width: panel.offsetWidth, height: panel.offsetHeight }, { width: getClipRight(root), height: innerHeight });

    const cap = parseFloat(getComputedStyle(panel).maxHeight);

    root.classList.toggle('option-menu-above', where.isAbove);
    panel.style.left = where.shift ? `${-where.shift}px` : '';
    panel.style.maxHeight = `${Number.isFinite(cap) ? Math.min(cap, where.maxHeight) : where.maxHeight}px`;
  };

  const menu: OptionMenu = {
    element: root,
    button,
    panel,
    isOpen: () => !panel.hidden,
    open() {
      if (!panel.hidden) {
        return;
      }
      if (shown !== menu) {
        shown?.close();
      }
      options.onOpen?.();
      panel.hidden = false;
      shown = menu;
      button.setAttribute('aria-expanded', 'true');
      place();
      document.addEventListener('pointerdown', onOutside, true);
      panel.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    },
    close() {
      if (panel.hidden) {
        return;
      }
      panel.hidden = true;
      if (shown === menu) {
        shown = undefined;
      }
      button.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onOutside, true);
      options.onClose?.();
    },
    setLabel(label) {
      button.textContent = `${label} ▾`;
    },
    place() {
      if (!panel.hidden) {
        place();
      }
    },
    setChanged(isChanged) {
      button.toggleAttribute('data-changed', isChanged);
      if (isChanged) {
        button.setAttribute('aria-description', l10n.t('Changed from the defaults'));
      } else {
        button.removeAttribute('aria-description');
      }
    },
  };

  menu.setLabel(options.label);
  button.addEventListener('click', () => (panel.hidden ? menu.open() : menu.close()));
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && panel.hidden) {
      event.preventDefault();
      menu.open();
    }
  });
  root.addEventListener('keydown', (event) => {
    if (panel.hidden) {
      return;
    }
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      menu.close();
      button.focus();
    }
  });
  root.addEventListener('focusout', (event) => {
    const next = (event as FocusEvent).relatedTarget as Node | null;

    if (next && !root.contains(next)) {
      menu.close();
    }
  });
  return menu;
};
