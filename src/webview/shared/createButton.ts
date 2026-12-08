import { element } from './element';

export const createButton = (
  text: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement => {
  const button = element('button', text);

  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.onclick = onClick;
  return button;
};
