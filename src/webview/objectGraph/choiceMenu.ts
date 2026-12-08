import { element } from '../shared/element';
import { createButton } from '../shared/createButton';
import { openPopover, placePopover } from './popover';
import type { Popover } from './popover';

export interface MenuChoice {
  label: string;
  tooltip: string;
  run(): void;
}

export const openChoiceMenu = (
  host: HTMLElement,
  at: { x: number; y: number },
  title: string,
  choices: readonly MenuChoice[],
  onClose: () => void = () => undefined,
): Pick<Popover, 'close'> => {
  const box = element('div', undefined, 'picker menu choice-menu');
  const column = element('div', undefined, 'menu-column');
  let isOpen = true;
  const close = () => {
    if (isOpen) {
      isOpen = false;
      popover.close();
      onClose();
    }
  };
  const buttons = choices.map((choice) =>
    createButton(choice.label, choice.tooltip, () => {
      close();
      choice.run();
    }),
  );

  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', title);
  box.onkeydown = (event) => {
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);

    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && at >= 0) {
      event.preventDefault();
      buttons[(at + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus();
    }
  };
  buttons[0]?.classList.add('primary');
  column.append(...buttons);
  box.append(element('div', title, 'picker-title'), column);

  const popover = openPopover(box, {
    host,
    place: (size) => placePopover(size, at, { left: 0, top: 0, width: host.clientWidth, height: host.clientHeight }),
    focus: buttons[0],
    onDismiss: close,
  });

  return { close };
};
