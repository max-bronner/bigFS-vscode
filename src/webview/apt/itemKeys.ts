export interface ItemKeyHost {
  isWorking(): boolean;
  selectedText(): string;
  copy(): boolean;
  cut(): boolean;
  paste(): boolean;
  delete(): boolean;
  duplicate(): boolean;
  openMenu(event: MouseEvent): void;
}

const TEXT_FIELDS = 'textarea, [contenteditable], input:not([type=range], [type=checkbox], [type=radio], [type=color])';

const OWN_KEYS = '#details, .bk-popup, .menu';

export const attachItemKeys = (page: Pick<Document, 'addEventListener' | 'activeElement' | 'body'>, host: ItemKeyHost): void => {
  const actsOnItems = (focused: Element): boolean => host.isWorking() && !focused.matches(TEXT_FIELDS) && !focused.closest(OWN_KEYS);

  for (const command of ['copy', 'cut', 'paste'] as const) {
    page.addEventListener(command, () => {
      if (actsOnItems(page.activeElement ?? page.body) && (command === 'paste' || !host.selectedText())) {
        host[command]();
      }
    });
  }

  page.addEventListener('keydown', (event) => {
    const isCommand = event.ctrlKey || event.metaKey;
    const run =
      !isCommand && (event.key === 'Delete' || event.key === 'Backspace')
        ? host.delete
        : isCommand && event.key.toLowerCase() === 'd'
          ? host.duplicate
          : undefined;

    if (run && !event.altKey && !event.shiftKey && actsOnItems(event.target as Element) && run()) {
      event.preventDefault();
    }
  });

  page.addEventListener('contextmenu', (event) => {
    const target = event.target as Element;

    if (event.defaultPrevented || target.matches(TEXT_FIELDS) || host.selectedText()) {
      return;
    }
    event.preventDefault();
    if (host.isWorking() && target.matches('main, #frame-label')) {
      host.openMenu(event);
    }
  });
};
