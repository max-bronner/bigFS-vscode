import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { CLIFF_RANGE } from '../../formats/map/mapTerrain';
import { element } from '../shared/element';
import { createTexturePicker } from './texturePicker';
import { l10n } from '../../core/l10n';

export interface CliffTextureHost {
  getClasses(): readonly MapTextureClass[];
  getCliffClass(): number | undefined;
  setCliffClass(textureClass: number | undefined): void;
  getTerrainTypes(): readonly string[] | undefined;
  requestTerrainTypes(): void;
  addCliffType(name: string): void;
  createSwatch(name: string, size: number): HTMLElement;
}

export interface CliffSettings {
  isMarkingCliffs: boolean;
  cliffSlope: number;
}

export const CLIFF_SLOPES = { min: 1, max: 500 } as const;

export interface CliffTexturePicker {
  readonly element: HTMLElement;
  show(): void;
  close(): void;
}

export const createCliffTexturePicker = (host: CliffTextureHost): CliffTexturePicker => {
  const wrapper = element('span', undefined, 'tool-option cliff-texture');
  const picker = createTexturePicker({
    getClasses: () => host.getClasses(),
    getSelected: () => host.getCliffClass(),
    select: (textureClass) => host.setCliffClass(textureClass),
    clear: () => host.setCliffClass(undefined),
    emptyLabel: l10n.t('None'),
    title: l10n.t('The map\'s one cliff texture, which every cliff face draws, as cliff record 0 names it · a texture the map lacks is added to it · None takes every cliff record away'),
    createSwatch: (name, size) => host.createSwatch(name, size),
    getTerrainTypes: () => host.getTerrainTypes(),
    requestTerrainTypes: () => host.requestTerrainTypes(),
    add: (name) => host.addCliffType(name),
  });

  wrapper.append(`${l10n.t('Cliff texture')} `, picker.element);
  return { element: wrapper, show: () => picker.refresh(), close: () => picker.close() };
};

export interface CliffMenu {
  readonly element: HTMLElement;
  refresh(): void;
  close(): void;
}

export const createCliffMenu = (settings: CliffSettings, onChange: () => void, cliffTexture?: CliffTextureHost): CliffMenu => {
  const menu = element('span', undefined, 'check-menu check-menu-below cliff-menu');
  const button = element('button', `${l10n.t('Cliffs')} ▾`, 'check-menu-button');
  const panel = element('div', undefined, 'check-menu-list cliff-menu-panel');
  const placing = element('label', undefined, 'cliff-menu-row');
  const checkbox = element('input');
  const slopeRow = element('label', undefined, 'cliff-menu-row');
  const slope = element('input');
  const texturePicker = cliffTexture && createCliffTexturePicker(cliffTexture);

  button.type = 'button';
  button.title = l10n.t('Whether sculpting places cliffs, from what slope, and the map\'s cliff texture');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', l10n.t('Cliffs'));
  panel.hidden = true;
  checkbox.type = 'checkbox';
  placing.append(checkbox, l10n.t(' Place cliffs automatically'));
  placing.title = l10n.t('Sculpting makes the ground it steepens past the cliff slope impassable and lays its cliff faces, and levels them back. Off lays no cliffs: the impassable cells and cliff faces there stay as they are');
  slope.type = 'number';
  slope.min = String(CLIFF_SLOPES.min);
  slope.max = String(CLIFF_SLOPES.max);
  slope.step = '0.1';
  slope.setAttribute('aria-label', l10n.t('Cliff slope'));
  slopeRow.title = l10n.t('The height difference across one cell above which sculpting makes it a cliff; the game\'s own is {0}', CLIFF_RANGE);
  slopeRow.append(`${l10n.t('Cliff slope')} `, slope);
  texturePicker?.element.classList.replace('tool-option', 'cliff-menu-row');
  panel.append(placing, slopeRow, ...(texturePicker ? [texturePicker.element] : []));
  menu.append(button, panel);

  const show = () => {
    checkbox.checked = settings.isMarkingCliffs;
    slope.value = String(settings.cliffSlope);
    slope.disabled = !settings.isMarkingCliffs;
    slopeRow.classList.toggle('muted', slope.disabled);
    texturePicker?.show();
  };

  checkbox.onchange = () => {
    settings.isMarkingCliffs = checkbox.checked;
    show();
    onChange();
  };
  slope.onchange = () => {
    const value = Math.round(Number(slope.value) * 10) / 10;

    if (slope.value.trim() && Number.isFinite(value)) {
      settings.cliffSlope = Math.min(Math.max(value, CLIFF_SLOPES.min), CLIFF_SLOPES.max);
    }
    show();
    onChange();
  };

  const onOutside = (event: PointerEvent) => {
    if (!menu.contains(event.target as Node)) {
      close();
    }
  };

  const open = () => {
    show();
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    checkbox.focus();
  };

  function close() {
    if (panel.hidden) {
      return;
    }
    panel.hidden = true;
    texturePicker?.close();
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
  }

  button.onclick = () => (panel.hidden ? open() : close());
  panel.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      close();
      button.focus();
    }
  });

  return {
    element: menu,
    refresh() {
      if (!panel.hidden) {
        show();
      }
    },
    close,
  };
};
