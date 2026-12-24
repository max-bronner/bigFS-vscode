import { element } from '../shared/element';

export const fillRemovePrompt = (
  box: HTMLElement,
  question: string,
  remove: HTMLButtonElement,
  cancel: HTMLButtonElement,
  ...details: HTMLElement[]
): void => {
  const row = element('div', undefined, 'menu-row');

  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-label', question);
  box.onkeydown = (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === remove ? cancel : remove).focus();
    }
  };
  remove.classList.add('danger');
  row.append(remove, cancel);
  box.append(element('div', question, 'picker-title'), ...details, row);
};
