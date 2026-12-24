import { clampPanelWidth, getPanelPlacement, getWidthClass } from './barLayout';
import type { LayoutStore, LayoutTarget, SidePanel, ViewKind, WidthClass } from './barLayout';

export type SideTab = 'objects' | 'playground' | 'script';

export interface PageLayout {
  readonly store: LayoutStore;
  setView(view: ViewKind): void;
  setPopped(isPopped: boolean): void;
  toggle(target: LayoutTarget): void;
  closeDrawer(): void;
  showTab(tab: SideTab): void;
  showPanel(panel: SidePanel): void;
  holdPanels(): () => void;
}

const LABELLED_BAR = 900;
const CHIP_FADE_MS = 2000;
const CHIP_WAKE_ZONE = 64;
const HANDLE_STEP = 16;

const PANEL_ELEMENTS: Record<SidePanel, string> = { info: 'infoPanel', objects: 'side' };

export const attachBarToggles = (
  store: LayoutStore,
  onChange: () => void,
  onTabPick: (tab: SideTab) => void = () => {},
): PageLayout => {
  const body = document.body;
  const topBar = document.getElementById('topbar')!;
  const chip = document.getElementById('immersiveExit') as HTMLButtonElement;
  const buttons = new Map<LayoutTarget, HTMLButtonElement>(
    Array.from(topBar.querySelectorAll<HTMLButtonElement>('[data-toggle]')).map((button) => [
      button.dataset.toggle as LayoutTarget,
      button,
    ]),
  );
  const popOutButton = document.getElementById('popout') as HTMLButtonElement;
  const panels = { info: document.getElementById(PANEL_ELEMENTS.info)!, objects: document.getElementById(PANEL_ELEMENTS.objects)! };
  let widthClass: WidthClass = getWidthClass(body.clientWidth);
  let isPopped = false;
  let chipTimer: ReturnType<typeof setTimeout> | undefined;

  const getPlacement = (panel: SidePanel) =>
    getPanelPlacement(store.layout, panel, widthClass, store.lastOpened, store.drawer);

  const apply = () => {
    const { layout } = store;

    body.classList.remove('width-wide', 'width-medium', 'width-narrow');
    body.classList.add(`width-${widthClass}`);
    body.classList.toggle('immersive', store.isImmersive);
    body.classList.toggle('hide-overlays', !layout.overlays);
    body.classList.toggle('view-3d', store.view === '3d');
    for (const panel of ['info', 'objects'] as const) {
      const placement = getPlacement(panel);
      const width = store.widths[panel];

      panels[panel].hidden = placement === 'none';
      panels[panel].classList.toggle('drawer', placement === 'drawer');
      body.style.setProperty(`--${panel}-width`, width && widthClass === 'wide' ? `${clampPanelWidth(width, body.clientWidth)}px` : '');
      buttons.get(panel)?.setAttribute('aria-pressed', String(placement !== 'none'));
    }
    body.classList.toggle('has-drawer', !!store.drawer && widthClass === 'narrow');

    const overlays = buttons.get('overlays');

    if (overlays) {
      overlays.disabled = store.view !== '3d';
      overlays.setAttribute('aria-pressed', String(store.view === '3d' && layout.overlays));
    }
    buttons.get('immersive')?.setAttribute('aria-pressed', String(store.isImmersive));
    popOutButton.hidden = isPopped;
    chip.hidden = !store.isImmersive;
    onChange();
  };

  const fadeChipLater = () => {
    chip.classList.remove('faded');
    clearTimeout(chipTimer);
    chipTimer = setTimeout(() => chip.classList.add('faded'), CHIP_FADE_MS);
  };

  const toggle = (target: LayoutTarget) => {
    if (target === 'immersive') {
      const hadFocus = topBar.contains(document.activeElement) || chip === document.activeElement;

      store.toggleImmersive();
      apply();
      if (store.isImmersive) {
        fadeChipLater();
        if (hadFocus) {
          chip.focus();
        }
      } else {
        clearTimeout(chipTimer);
        if (hadFocus) {
          buttons.get('immersive')?.focus();
        }
      }
      return;
    }
    const isShown = target === 'overlays' ? store.layout.overlays : getPlacement(target) !== 'none';

    if (store.isImmersive) {
      store.toggleImmersive();
      clearTimeout(chipTimer);
      if (!isShown) {
        store.toggle(target, widthClass);
      }
    } else {
      store.toggle(target, widthClass);
    }
    apply();
  };

  for (const [target, button] of buttons) {
    button.onclick = () => toggle(target);
  }
  chip.onclick = () => toggle('immersive');
  chip.addEventListener('focus', () => chip.classList.remove('faded'));
  chip.addEventListener('blur', () => store.isImmersive && fadeChipLater());
  window.addEventListener('pointermove', (event) => {
    if (store.isImmersive && event.clientY < CHIP_WAKE_ZONE) {
      fadeChipLater();
    }
  });

  window.addEventListener(
    'pointerdown',
    (event) => {
      const drawer = store.drawer && widthClass === 'narrow' ? panels[store.drawer] : undefined;
      const target = event.target as Node;

      if (drawer && !drawer.contains(target) && !buttons.get(store.drawer!)?.contains(target)) {
        store.closeDrawer();
        apply();
      }
    },
    true,
  );

  new ResizeObserver(() => {
    const next = getWidthClass(body.clientWidth);

    if (next !== widthClass) {
      widthClass = next;
      store.closeDrawer();
      apply();
    }
  }).observe(body);
  new ResizeObserver(() => topBar.classList.toggle('labelled', topBar.clientWidth >= LABELLED_BAR)).observe(topBar);

  for (const handle of Array.from(document.querySelectorAll<HTMLElement>('.panel-handle'))) {
    const panel = handle.dataset.panel as SidePanel;
    const setWidth = (width: number, isKept: boolean) => {
      const clamped = clampPanelWidth(width, body.clientWidth);

      body.style.setProperty(`--${panel}-width`, `${clamped}px`);
      handle.setAttribute('aria-valuenow', String(clamped));
      if (isKept) {
        store.setWidth(panel, clamped);
      }
      onChange();
    };
    const measure = (clientX: number) => {
      const box = panels[panel].getBoundingClientRect();

      return panel === 'info' ? clientX - box.left : box.right - clientX;
    };

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();

      const move = (moved: PointerEvent) => setWidth(measure(moved.clientX), false);
      const up = (released: PointerEvent) => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        setWidth(measure(released.clientX), true);
      };

      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
        return;
      }
      event.preventDefault();

      const grows = (event.key === 'ArrowRight') === (panel === 'info');

      setWidth(panels[panel].getBoundingClientRect().width + (grows ? HANDLE_STEP : -HANDLE_STEP), true);
    });
  }

  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('#side [role=tab]'));
  const showTab = (tab: SideTab) => {
    for (const button of tabs) {
      const isSelected = button.dataset.tab === tab;

      button.setAttribute('aria-selected', String(isSelected));
      button.tabIndex = isSelected ? 0 : -1;
      document.getElementById(button.getAttribute('aria-controls')!)!.hidden = !isSelected;
    }
  };

  for (const button of tabs) {
    button.onclick = () => {
      showTab(button.dataset.tab as SideTab);
      onTabPick(button.dataset.tab as SideTab);
    };
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
        return;
      }
      event.preventDefault();

      const shown = tabs.filter((tab) => !tab.hidden);
      const next = shown[(shown.indexOf(button) + (event.key === 'ArrowRight' ? 1 : shown.length - 1)) % shown.length];

      showTab(next.dataset.tab as SideTab);
      onTabPick(next.dataset.tab as SideTab);
      next.focus();
    });
  }

  apply();
  return {
    store,
    showPanel(panel) {
      if (getPlacement(panel) === 'none') {
        toggle(panel);
      }
    },
    holdPanels() {
      const { info, objects } = store.layout;
      const { windowKind, view } = store;

      return () => {
        store.setPanels({ info, objects }, windowKind, view);
        store.closeDrawer();
        apply();
      };
    },
    setView(view) {
      store.setView(view);
      apply();
    },
    setPopped(next) {
      isPopped = next;
      store.setWindowKind(next ? 'popped' : 'docked');
      apply();
    },
    toggle,
    closeDrawer() {
      store.closeDrawer();
      apply();
    },
    showTab,
  };
};
