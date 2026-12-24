import { element } from '../../shared/element';

let shown: { box: HTMLElement; close: (returnFocus: boolean) => void } | undefined;

export const closePopover = (returnFocus = false): void => shown?.close(returnFocus);

export const openPopover = (anchor: HTMLElement, label: string, fill: (box: HTMLElement, close: () => void) => void, className = ''): void => {
  closePopover();

  const box = element('div', undefined, `script-popover ${className}`);
  const close = (returnFocus: boolean) => {
    if (shown?.box !== box) {
      return;
    }
    shown = undefined;
    box.remove();
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('resize', lose);
    if (returnFocus && anchor.isConnected) {
      anchor.focus();
    }
  };
  const outside = (event: Event) => {
    if (!box.contains(event.target as Node)) {
      close(false);
    }
  };
  const lose = () => close(false);
  const place = () => {
    const under = anchor.getBoundingClientRect();
    const size = box.getBoundingClientRect();
    const top = under.bottom + size.height > window.innerHeight - 4 ? Math.max(4, under.top - size.height - 2) : under.bottom + 2;

    box.style.left = `${Math.max(4, Math.min(under.left, window.innerWidth - size.width - 4))}px`;
    box.style.top = `${Math.max(4, Math.min(top, window.innerHeight - size.height - 4))}px`;
  };

  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', label);
  box.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  });
  document.body.append(box);
  shown = { box, close };
  fill(box, () => close(true));
  place();
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', lose);
  box.querySelector<HTMLElement>('input, select, button')?.focus();
};
