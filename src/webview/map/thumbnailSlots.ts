export type ThumbnailKind = 'model' | 'texture';

export interface ThumbnailSlotsHost {
  get(kind: ThumbnailKind, name: string): string | null | undefined;
  request(kind: ThumbnailKind, name: string): void;
  getColour(name: string): string;
}

export interface ThumbnailSlots {
  create(kind: ThumbnailKind, name: string, size?: number): HTMLElement;
  fill(kind: ThumbnailKind, name: string): void;
}

const SWEEP_AT = 400;

export const createThumbnailSlots = (host: ThumbnailSlotsHost): ThumbnailSlots => {
  const watched = new Set<HTMLElement>();
  let isSweepQueued = false;
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const slot = entry.target as HTMLElement;

            if (entry.isIntersecting) {
              observer!.unobserve(slot);
              watched.delete(slot);
              host.request(slot.dataset.thumbKind as ThumbnailKind, slot.dataset.thumbName!);
            }
          }
        });

  const paint = (slot: HTMLElement, kind: ThumbnailKind, name: string): boolean => {
    const thumbnail = host.get(kind, name);

    slot.classList.toggle('thumb-none', thumbnail === null);
    if (thumbnail) {
      slot.style.backgroundImage = `url(${thumbnail})`;
    }
    return thumbnail !== undefined;
  };

  const sweep = () => {
    isSweepQueued = false;
    for (const slot of watched) {
      if (!slot.isConnected) {
        observer?.unobserve(slot);
        watched.delete(slot);
      }
    }
  };

  return {
    create(kind, name, size = 20) {
      const slot = document.createElement('span');

      slot.className = `thumb-slot thumb-${kind}`;
      slot.dataset.thumbKind = kind;
      slot.dataset.thumbName = name;
      slot.style.width = slot.style.height = `${size}px`;
      slot.setAttribute('aria-hidden', 'true');
      if (kind === 'texture') {
        slot.style.backgroundColor = host.getColour(name);
      }
      if (!paint(slot, kind, name)) {
        if (observer) {
          if (watched.size >= SWEEP_AT && !isSweepQueued) {
            isSweepQueued = true;
            setTimeout(sweep, 0);
          }
          watched.add(slot);
          observer.observe(slot);
        } else {
          host.request(kind, name);
        }
      }
      return slot;
    },
    fill(kind, name) {
      const key = name.toLowerCase();

      for (const slot of document.querySelectorAll<HTMLElement>(`.thumb-slot.thumb-${kind}`)) {
        if (slot.dataset.thumbName?.toLowerCase() === key) {
          paint(slot, kind, name);
        }
      }
    },
  };
};
