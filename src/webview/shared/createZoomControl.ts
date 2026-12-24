import { adoptStyle } from './adoptStyle';
import { createMenuAction, createMenuSeparator } from './createActionMenu';
import { createOptionMenu } from './createOptionMenu';
import { element } from './element';
import { l10n } from '../../core/l10n';

export interface ZoomHost {
  getScale(): number;
  setScale(scale: number, around?: { x: number; y: number }): void;
  fit?(): void;
  isFitted?(): boolean;
  min: number;
  max: number;
}

export interface ZoomControl {
  readonly element: HTMLElement;
  readonly button: HTMLButtonElement;
  refresh(): void;
  zoomIn(): void;
  zoomOut(): void;
  bindWheel(target: HTMLElement): () => void;
}

const ZOOM_STEPS = [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

const WHEEL_FACTOR = 1.25;

const ZOOM_STYLE = `
.zoom-control .option-menu-panel { min-width: 0; }
.zoom-row { display: flex; align-items: center; gap: 4px; padding: 2px 8px; }
.zoom-row button { min-width: 26px; padding: 2px 6px; }
.zoom-row label { display: flex; align-items: center; gap: 2px; }
.zoom-row input { width: 4.5em; text-align: right; }
`;

export const stepZoom = (scale: number, direction: 1 | -1, min: number, max: number): number => {
  const steps = ZOOM_STEPS.filter((step) => step >= min && step <= max);
  const next = direction > 0 ? steps.find((step) => step > scale * 1.001) : [...steps].reverse().find((step) => step < scale / 1.001);

  return next ?? (direction > 0 ? max : min);
};

export const readZoomPercent = (text: string): number | undefined => {
  const value = Number(text.trim().replace(/%$/, '').trim().replace(',', '.'));

  return Number.isFinite(value) && value > 0 ? value / 100 : undefined;
};

export interface ZoomControlOptions {
  hasKeys?: boolean;
}

export const createZoomControl = (host: ZoomHost, { hasKeys = true }: ZoomControlOptions = {}): ZoomControl => {
  adoptStyle(ZOOM_STYLE);

  const menu = createOptionMenu({
    label: l10n.t('Zoom'),
    title: l10n.t('Zoom: Fit, 100% or a percentage of your own · Ctrl and + − 0, or Ctrl and the wheel'),
    className: 'zoom-control',
  });
  const clamp = (scale: number) => Math.min(host.max, Math.max(host.min, scale));
  const set = (scale: number, around?: { x: number; y: number }) => {
    host.setScale(clamp(scale), around);
    control.refresh();
  };
  const item = (label: string, key: string, onSelect: () => void) =>
    createMenuAction({ label, key, isChecked: false, onSelect }, () => control.refresh());
  const fitItem = host.fit ? item(l10n.t('Fit'), '', () => host.fit!()) : undefined;
  const actualItem = item('100%', 'Ctrl+0', () => set(1));
  const minus = element('button', '−');
  const plus = element('button', '+');
  const field = element('input');
  const fieldLabel = element('label');

  minus.type = 'button';
  plus.type = 'button';
  minus.title = l10n.t('Zoom out (Ctrl+−)');
  plus.title = l10n.t('Zoom in (Ctrl++)');
  minus.onclick = () => control.zoomOut();
  plus.onclick = () => control.zoomIn();
  field.type = 'text';
  field.inputMode = 'decimal';
  field.setAttribute('aria-label', l10n.t('Zoom in percent'));
  field.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyField();
    } else if (event.key === 'Escape') {
      if (field.value !== formatPercent(host.getScale())) {
        event.stopPropagation();
        field.value = formatPercent(host.getScale());
      }
    }
  };
  field.onblur = () => applyField();
  fieldLabel.append(field, '%');

  const row = element('div', undefined, 'zoom-row');

  row.append(minus, fieldLabel, plus);
  menu.panel.append(...(fitItem ? [fitItem] : []), actualItem, createMenuSeparator(), row);

  function formatPercent(scale: number) {
    const percent = scale * 100;

    return percent >= 10 ? String(Math.round(percent)) : String(Math.round(percent * 10) / 10);
  }
  function applyField() {
    const typed = readZoomPercent(field.value);

    if (typed === undefined) {
      field.value = formatPercent(host.getScale());
    } else if (Math.abs(typed - host.getScale()) > 1e-6) {
      set(typed);
    }
  }

  const control: ZoomControl = {
    element: menu.element,
    button: menu.button,
    refresh() {
      const scale = host.getScale();
      const isFitted = host.isFitted?.() ?? false;

      menu.setLabel(`${formatPercent(scale)}%`);
      fitItem?.setAttribute('aria-checked', String(isFitted));
      actualItem.setAttribute('aria-checked', String(!isFitted && Math.abs(scale - 1) < 1e-6));
      if (document.activeElement !== field) {
        field.value = formatPercent(scale);
      }
      minus.disabled = scale <= host.min * 1.001;
      plus.disabled = scale >= host.max / 1.001;
    },
    zoomIn: () => set(stepZoom(host.getScale(), 1, host.min, host.max)),
    zoomOut: () => set(stepZoom(host.getScale(), -1, host.min, host.max)),
    bindWheel(target) {
      const onWheel = (event: WheelEvent) => {
        if (!event.ctrlKey && !event.metaKey) {
          return;
        }
        event.preventDefault();
        const notches = event.deltaMode === 0 ? event.deltaY / 100 : Math.sign(event.deltaY);

        set(host.getScale() * WHEEL_FACTOR ** -notches, { x: event.clientX, y: event.clientY });
      };

      target.addEventListener('wheel', onWheel, { passive: false });
      return () => target.removeEventListener('wheel', onWheel);
    },
  };

  window.addEventListener('keydown', (event) => {
    if (!hasKeys || !(event.ctrlKey || event.metaKey) || event.altKey || !menu.element.getClientRects().length) {
      return;
    }
    if (event.target instanceof HTMLElement && event.target !== field && event.target.closest('input, textarea, select, [contenteditable=true]')) {
      return;
    }
    if (event.key === '+' || event.key === '=') {
      control.zoomIn();
    } else if (event.key === '-') {
      control.zoomOut();
    } else if (event.key === '0') {
      set(1);
    } else {
      return;
    }
    event.preventDefault();
  });
  control.refresh();
  return control;
};
