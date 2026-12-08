import type { Point } from '../../game/objects/objectGraphLayout';

const EDGE_MARGIN = 8;

const BESIDE_GAP = 12;

export interface PopoverRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PopoverPlace {
  left: number;
  top: number;
  maxHeight: number;
}

export interface PopoverSize {
  width: number;
  height: number;
}

export const placePopover = (size: PopoverSize, at: Point, room: PopoverRect): PopoverPlace => {
  const right = room.left + room.width - EDGE_MARGIN;
  const bottom = room.top + room.height - EDGE_MARGIN;
  const left = Math.max(room.left + EDGE_MARGIN, Math.min(at.x, right - size.width));
  const top = Math.max(room.top + EDGE_MARGIN, Math.min(at.y, bottom - size.height));

  return { left, top, maxHeight: Math.max(0, bottom - top) };
};

export const placePopoverBeside = (size: PopoverSize, beside: PopoverRect, room: PopoverRect): PopoverPlace => {
  const rightOf = beside.left + beside.width + BESIDE_GAP;
  const leftOf = beside.left - BESIDE_GAP - size.width;
  const x =
    rightOf + size.width <= room.left + room.width - EDGE_MARGIN
      ? rightOf
      : leftOf >= room.left + EDGE_MARGIN
        ? leftOf
        : beside.left;

  return placePopover(size, { x, y: beside.top }, room);
};

export interface PopoverOptions {
  host: HTMLElement;
  place(size: PopoverSize): PopoverPlace;
  focus?: HTMLElement;
  keepOpenOn?: readonly Element[];
  onDismiss(isEscape: boolean): void;
}

export interface Popover {
  layout(): void;
  close(): void;
}

export const openPopover = (box: HTMLElement, { host, place, focus, keepOpenOn = [], onDismiss }: PopoverOptions): Popover => {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
    }
  };
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as Node;

    if (!box.contains(target) && !keepOpenOn.some((each) => each.contains(target))) {
      onDismiss(false);
    }
  };

  const layout = () => {
    box.style.maxHeight = '';

    const placed = place({ width: box.offsetWidth, height: box.offsetHeight });

    box.style.left = `${placed.left}px`;
    box.style.top = `${placed.top}px`;
    box.style.maxHeight = `${placed.maxHeight}px`;
  };

  host.append(box);
  layout();
  box.addEventListener('keydown', onKeyDown);
  document.addEventListener('pointerdown', onPointerDown, true);
  (focus ?? box).focus({ preventScroll: true });
  return {
    layout,
    close() {
      box.remove();
      box.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    },
  };
};
