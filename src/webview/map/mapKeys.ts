export interface MapKeyTarget {
  isHidden(): boolean;
  isTyping(): boolean;
  cancelMode(): void;
  deleteSelected(): void;
}

export const isTyping = (): boolean =>
  ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName ?? '') ||
  !!(document.activeElement as HTMLElement | null)?.isContentEditable;

const CONTROL_ROLES: ReadonlySet<string> = new Set(['button', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'treeitem']);

export const isOnControl = (target: EventTarget | null): boolean => {
  const node = target as { tagName?: unknown; getAttribute?: (name: string) => string | null } | null;

  return !!node && (node.tagName === 'BUTTON' || CONTROL_ROLES.has(node.getAttribute?.('role') ?? ''));
};

export const isMapFocused = (active: Element | null, canvas: Element): boolean =>
  !active || active === canvas || active.tagName === 'BODY';

export const MAP_EDIT_KEYS: ReadonlySet<string> = new Set(['Delete', 'Backspace']);

export const createMapKeyHandler =
  (target: MapKeyTarget) =>
  (event: Pick<KeyboardEvent, 'key'>): void => {
    if (target.isHidden() || target.isTyping()) {
      return;
    }
    if (event.key === 'Escape') {
      target.cancelMode();
    } else if (event.key === 'Delete') {
      target.deleteSelected();
    }
  };
