import { element } from '../shared/element';

const EDGE_GAP = 8;
const LEAST_HEIGHT = 160;

export const placePopup = (anchor: HTMLElement, popup: HTMLElement, preferredHeight: number): void => {
  const box = anchor.getBoundingClientRect();
  const below = window.innerHeight - box.bottom - EDGE_GAP;
  const above = box.top - EDGE_GAP;
  const isBelow = below >= Math.min(preferredHeight, LEAST_HEIGHT) || below >= above;
  const width = popup.offsetWidth || 280;

  popup.style.position = 'fixed';
  popup.style.left = `${Math.max(EDGE_GAP, Math.min(box.left, window.innerWidth - width - EDGE_GAP))}px`;
  popup.style.maxHeight = `${Math.max(Math.min(preferredHeight, isBelow ? below : above), 80)}px`;
  if (isBelow) {
    popup.style.top = `${box.bottom + 2}px`;
    popup.style.bottom = 'auto';
  } else {
    popup.style.top = 'auto';
    popup.style.bottom = `${window.innerHeight - box.top + 2}px`;
  }
};

export interface HoverPreview {
  readonly element: HTMLElement;
  show(item: HTMLElement, content: Node, caption: string): void;
  update(item: HTMLElement, content: Node): void;
  hide(): void;
  readonly item: HTMLElement | undefined;
}

export const PREVIEW_PIXELS = 128;

export const createHoverPreview = (): HoverPreview => {
  const root = element('div', undefined, 'hover-preview');
  const picture = element('div', undefined, 'hover-preview-picture');
  const caption = element('div', undefined, 'hover-preview-caption');
  let shown: HTMLElement | undefined;

  root.hidden = true;
  root.setAttribute('aria-hidden', 'true');
  root.append(picture, caption);
  document.body.append(root);

  return {
    element: root,
    show(item, content, text) {
      shown = item;
      picture.replaceChildren(content);
      caption.textContent = text;
      root.hidden = false;

      const box = item.getBoundingClientRect();
      const width = root.offsetWidth || PREVIEW_PIXELS + 16;
      const height = root.offsetHeight || PREVIEW_PIXELS + 36;
      const left = box.right + EDGE_GAP + width < window.innerWidth ? box.right + EDGE_GAP : Math.max(EDGE_GAP, box.left - width - EDGE_GAP);

      root.style.left = `${left}px`;
      root.style.top = `${Math.max(EDGE_GAP, Math.min(box.top, window.innerHeight - height - EDGE_GAP))}px`;
    },
    update(item, content) {
      if (item === shown) {
        picture.replaceChildren(content);
      }
    },
    hide() {
      shown = undefined;
      root.hidden = true;
    },
    get item() {
      return shown;
    },
  };
};
