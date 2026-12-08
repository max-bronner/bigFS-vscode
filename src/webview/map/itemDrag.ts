import type { PaletteItem, PalettePath } from '../../game/mapbrush/mapPalette';
import { element } from '../shared/element';

export interface ItemDrag {
  item: PaletteItem;
  from?: PalettePath;
}

export interface ItemDropDetail {
  drag: ItemDrag;
  clientY: number;
}

export const ITEM_DROP_EVENT = 'itemdrop';

const DRAG_START_PIXELS = 5;

const findTarget = (x: number, y: number): HTMLElement | undefined =>
  (document.elementFromPoint(x, y)?.closest('[data-drop]') as HTMLElement | null) ?? undefined;

export const startItemDrag = (press: PointerEvent, drag: ItemDrag, label: string, onStart?: () => void): void => {
  if (press.button !== 0) {
    return;
  }

  let ghost: HTMLElement | undefined;
  let over: HTMLElement | undefined;

  const mark = (target: HTMLElement | undefined) => {
    if (target !== over) {
      over?.classList.remove('drop-over');
      target?.classList.add('drop-over');
      over = target;
    }
  };
  const move = (event: PointerEvent) => {
    if (!ghost && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < DRAG_START_PIXELS) {
      return;
    }
    if (!ghost) {
      ghost = element('div', label, 'drag-label');
      document.body.append(ghost);
      document.body.classList.add('item-dragging');
      onStart?.();
    }
    ghost.style.left = `${event.clientX + 12}px`;
    ghost.style.top = `${event.clientY + 8}px`;
    mark(findTarget(event.clientX, event.clientY));
  };
  const finish = (event: PointerEvent | undefined) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', escape, true);

    const target = ghost && event && findTarget(event.clientX, event.clientY);

    mark(undefined);
    if (!ghost) {
      return;
    }
    ghost.remove();
    document.body.classList.remove('item-dragging');
    const swallow = (click: MouseEvent) => click.stopPropagation();

    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    target?.dispatchEvent(new CustomEvent<ItemDropDetail>(ITEM_DROP_EVENT, { detail: { drag, clientY: event!.clientY } }));
  };
  const up = (event: PointerEvent) => finish(event);
  const cancel = () => finish(undefined);
  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      finish(undefined);
    }
  };

  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', escape, true);
};
