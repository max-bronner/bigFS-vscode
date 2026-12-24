import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { MAX_TEXTURE_TILES } from '../../formats/map/mapCheck';
import { MAX_TEXTURE_CLASSES, describeTextureBudgetRefusal } from '../../formats/map/mapTextureClasses';
import type { MapBrush } from '../../game/mapbrush/mapBrush';
import { element } from '../shared/element';
import { startItemDrag } from './itemDrag';
import { PREVIEW_PIXELS, placePopup } from '../shared/pickerPopup';
import type { HoverPreview } from '../shared/pickerPopup';
import { l10n } from '../../core/l10n';

export interface TexturePickerHost {
  getClasses(): readonly MapTextureClass[];
  getSelected(): number | undefined;
  select(textureClass: number): void;
  createSwatch(name: string, size: number): HTMLElement;
  getTerrainTypes(): readonly string[] | undefined;
  requestTerrainTypes(): void;
  add(name: string): void;
  emptyLabel?: string;
  clear?(): void;
  title?: string;
  preview?: HoverPreview;
  importTextures?(files?: readonly File[]): void;
  editTexture?(name: string): void;
  newTexture?(): void;
  getMapBrushes?(): readonly MapBrush[];
  getSelectedBrush?(): string | undefined;
  selectBrush?(name: string): void;
  hoverBrush?(name: string): void;
}

export interface TexturePicker {
  readonly element: HTMLElement;
  refresh(): void;
  close(): void;
}

const MAX_RESULTS = 40;
const MENU_HEIGHT = 420;

export const countTextureTiles = (classes: readonly MapTextureClass[]): number =>
  classes.reduce((end, entry) => Math.max(end, entry.firstTile + entry.tileCount), 0);

export const formatTileBudget = (tiles: number): string =>
  l10n.t('Texture tiles {0} / {1}', tiles.toLocaleString('en-US'), MAX_TEXTURE_TILES.toLocaleString('en-US'));

export const describeAddRefusal = (classes: readonly MapTextureClass[]): string | undefined =>
  describeTextureBudgetRefusal(classes.length, countTextureTiles(classes), 1);

const IMAGE_FILE = /\.(png|tga|dds|jpe?g|bmp)$/i;

const createImportButton = (importTextures: (files?: readonly File[]) => void, menu: HTMLElement, close: () => void): HTMLButtonElement => {
  const button = element('button', l10n.t('Import textures…'), 'check-menu-item texture-import-entry');

  button.type = 'button';
  button.title = l10n.t('Make images (PNG, TGA, DDS, JPEG) new terrain types in the mod and add them to the map; or drop them on this menu');
  button.onclick = () => {
    close();
    importTextures();
  };
  menu.addEventListener('dragover', (event) => {
    if (!button.disabled && event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      menu.classList.add('texture-drop');
    }
  });
  menu.addEventListener('dragleave', () => menu.classList.remove('texture-drop'));
  menu.addEventListener('drop', (event) => {
    menu.classList.remove('texture-drop');

    const files = [...(event.dataTransfer?.files ?? [])].filter((file) => IMAGE_FILE.test(file.name));

    if (button.disabled || !files.length) {
      return;
    }
    event.preventDefault();
    close();
    importTextures(files);
  });
  return button;
};

const createNewTextureButton = (newTexture: () => void, close: () => void): HTMLButtonElement => {
  const button = element('button', l10n.t('New terrain texture…'), 'check-menu-item texture-import-entry texture-new-entry');

  button.type = 'button';
  button.title = l10n.t('Start a terrain texture from a texture of this map or an image file and edit it in the texture editor; its first save makes it a terrain type in the mod and adds it to the map');
  button.onclick = () => {
    close();
    newTexture();
  };
  return button;
};

export const listTextureBrushes = (brushes: readonly MapBrush[]): MapBrush[] => brushes.filter((mapBrush) => (mapBrush.texture?.textures.length ?? 0) > 0);

const BRUSH_SWATCH_TEXTURES = 4;

export const createTexturePicker = (host: TexturePickerHost): TexturePicker => {
  const root = element('span', undefined, 'tool-option-group texture-picker');
  const menu = element('div', undefined, 'check-menu check-menu-below');
  const button = element('button', undefined, 'check-menu-button texture-pick');
  const list = element('div', undefined, 'check-menu-list texture-menu');
  const counter = element('span', undefined, 'tool-option texture-budget');
  const search = element('input', undefined, 'texture-search');
  const results = element('div', undefined, 'texture-results');
  const reason = element('div', undefined, 'texture-reason muted');

  button.type = 'button';
  button.title = host.title ?? l10n.t('The texture a stroke paints · I picks the one under the pointer');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  list.setAttribute('role', 'dialog');
  list.setAttribute('aria-label', l10n.t('Textures'));
  list.hidden = true;
  search.type = 'search';
  search.placeholder = l10n.t('Add texture… search terrain.ini');
  search.setAttribute('aria-label', l10n.t('Add texture: search the Terrain blocks of terrain.ini'));
  counter.title = l10n.t('The tiles the map\'s texture classes cut, of the {0} the game takes, in at most {1} classes', MAX_TEXTURE_TILES.toLocaleString('en-US'), MAX_TEXTURE_CLASSES);
  const itemList = element('div', undefined, 'texture-items');
  const brushHeading = element('div', l10n.t('Map brushes'), 'texture-heading');
  const brushList = element('div', undefined, 'texture-items texture-brushes');

  list.append(search, reason, results, element('div', l10n.t('Textures of this map'), 'texture-heading'), itemList, brushHeading, brushList);
  menu.append(button, list);
  root.append(menu, counter);

  const swatch = (name: string, size: number) => {
    const image = host.createSwatch(name, size);

    image.classList.add('texture-swatch');
    return image;
  };

  const brushSwatch = (mapBrush: MapBrush, size: number) => {
    const names = [...new Map((mapBrush.texture?.textures ?? []).map((texture) => [texture.name.toLowerCase(), texture.name])).values()].slice(0, BRUSH_SWATCH_TEXTURES);
    const columns = names.length > 1 ? 2 : 1;
    const rows = names.length > 2 ? 2 : 1;
    const box = element('span', undefined, 'texture-swatch brush-swatch');

    box.style.width = box.style.height = `${size}px`;
    box.setAttribute('aria-hidden', 'true');
    box.append(
      ...names.map((name) => {
        const part = host.createSwatch(name, size);

        part.style.width = `${size / columns}px`;
        part.style.height = `${size / rows}px`;
        return part;
      }),
    );
    return box;
  };

  const getSelectedBrush = () => {
    const name = host.getSelectedBrush?.();

    return name === undefined ? undefined : listTextureBrushes(host.getMapBrushes?.() ?? []).find((mapBrush) => mapBrush.name === name);
  };

  const showButton = () => {
    const classes = host.getClasses();
    const selected = host.getSelected();
    const entry = selected === undefined ? undefined : classes[selected];
    const mapBrush = getSelectedBrush();

    button.replaceChildren(
      ...(mapBrush ? [brushSwatch(mapBrush, 16), mapBrush.name] : entry ? [swatch(entry.name, 16), entry.name] : [host.emptyLabel ?? l10n.t('Pick a texture')]),
      ' ▾',
    );
    counter.textContent = formatTileBudget(countTextureTiles(classes));
    counter.classList.toggle('over-hard', countTextureTiles(classes) > MAX_TEXTURE_TILES);
  };

  const showPreview = (item: HTMLElement, name: string, textureClass: number | undefined) => {
    const picture = host.createSwatch(name, PREVIEW_PIXELS);

    picture.classList.add('texture-preview');
    host.preview?.show(item, picture, textureClass === undefined ? l10n.t('{0} · not on this map yet', name) : name);
  };

  const attach = (item: HTMLElement, name: string, textureClass: number | undefined) => {
    item.onpointerenter = () => showPreview(item, name, textureClass);
    item.onpointerleave = () => host.preview?.hide();
    item.addEventListener('pointerdown', (event) => startItemDrag(event, { item: { kind: 'texture', name } }, name, () => close()));
  };

  const showResults = () => {
    const classes = host.getClasses();
    const refusal = describeAddRefusal(classes);
    const types = host.getTerrainTypes();
    const query = search.value.trim().toLowerCase();
    const present = new Set(classes.map((entry) => entry.name.toLowerCase()));

    search.disabled = !!refusal;
    if (importButton) {
      importButton.disabled = !!refusal;
    }
    if (newTextureButton) {
      newTextureButton.disabled = !!refusal;
    }
    reason.textContent = refusal ?? (types ? '' : l10n.t('Reading terrain.ini…'));
    reason.hidden = !reason.textContent;
    if (!types || refusal || !query) {
      results.replaceChildren();
      return;
    }

    const matches = types.filter((name) => name.toLowerCase().includes(query) && !present.has(name.toLowerCase()));

    results.replaceChildren(
      ...matches.slice(0, MAX_RESULTS).map((name) => {
        const item = element('button', undefined, 'check-menu-item texture-result');

        item.type = 'button';
        item.append(swatch(name, 20), element('span', name));
        item.title = l10n.t('Add {0} to the map\'s textures', name);
        attach(item, name, undefined);
        item.onclick = () => {
          host.add(name);
          search.value = '';
          close();
          button.focus();
        };
        return item;
      }),
      ...(matches.length > MAX_RESULTS ? [element('div', l10n.t('{0} more: type more of the name', matches.length - MAX_RESULTS), 'texture-reason muted')] : []),
      ...(matches.length ? [] : [element('div', l10n.t('No terrain type matches'), 'texture-reason muted')]),
    );
  };

  const showList = () => {
    const classes = host.getClasses();
    const selected = host.getSelected();
    const focused = itemList.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.texture : undefined;
    const items = classes.map((entry, textureClass) => {
      const item = element('button', undefined, 'check-menu-item texture-item');

      item.type = 'button';
      item.dataset.texture = entry.name;
      item.setAttribute('aria-pressed', String(textureClass === selected));
      item.title = l10n.t('{0}: {1} tiles', entry.name, entry.tileCount);
      item.append(swatch(entry.name, 28), element('span', entry.name));
      attach(item, entry.name, textureClass);
      item.onclick = () => {
        host.select(textureClass);
        close();
        button.focus();
      };
      if (!host.editTexture) {
        return item;
      }

      const row = element('div', undefined, 'texture-row');
      const edit = element('button', '✎', 'texture-edit');
      const editTexture = host.editTexture;

      edit.type = 'button';
      edit.title = l10n.t('Edit texture {0}… in the texture editor, beside the other textures of this map', entry.name);
      edit.setAttribute('aria-label', l10n.t('Edit texture {0}…', entry.name));
      edit.onclick = () => {
        close();
        editTexture(entry.name);
      };
      row.append(item, edit);
      return row;
    });

    const clear = host.clear;
    const none = clear && element('button', host.emptyLabel ?? l10n.t('None'), 'check-menu-item texture-item texture-none');

    if (none && clear) {
      none.type = 'button';
      none.dataset.texture = '';
      none.setAttribute('aria-pressed', String(selected === undefined));
      none.onclick = () => {
        clear();
        close();
        button.focus();
      };
    }
    itemList.replaceChildren(...(none ? [none] : []), ...(items.length ? items : [element('div', l10n.t('This map has no textures yet'), 'texture-reason muted')]));
    if (focused !== undefined) {
      [...itemList.querySelectorAll<HTMLElement>('[data-texture]')].find((item) => item.dataset.texture === focused)?.focus();
    }
    showBrushes();
    showResults();
  };

  const showBrushes = () => {
    const brushes = listTextureBrushes(host.getMapBrushes?.() ?? []);
    const selected = getSelectedBrush()?.name;

    brushHeading.hidden = brushList.hidden = !host.getMapBrushes || !brushes.length;
    brushList.replaceChildren(
      ...brushes.map((mapBrush) => {
        const item = element('button', undefined, 'check-menu-item texture-item texture-brush');
        const names = [...new Set(mapBrush.texture!.textures.map((texture) => texture.name))];

        item.type = 'button';
        item.setAttribute('aria-pressed', String(mapBrush.name === selected));
        item.title = mapBrush.bands
          ? l10n.t('{0}: paints {1} in {2} bands', mapBrush.name, names.join(', '), mapBrush.bands.edges.length)
          : l10n.t('{0}: paints {1}', mapBrush.name, names.join(', '));
        item.append(brushSwatch(mapBrush, 28), element('span', mapBrush.name));
        item.onclick = () => {
          host.selectBrush?.(mapBrush.name);
          close();
        };
        item.onpointerenter = item.onfocus = () => host.hoverBrush?.(mapBrush.name);
        return item;
      }),
    );
  };

  const onOutside = (event: PointerEvent) => {
    if (!menu.contains(event.target as Node)) {
      close();
    }
  };

  const open = () => {
    host.requestTerrainTypes();
    showList();
    list.hidden = false;
    placePopup(button, list, MENU_HEIGHT);
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    (list.querySelector<HTMLElement>('[aria-pressed=true]') ?? search).focus();
  };

  function close() {
    if (list.hidden) {
      return;
    }
    list.hidden = true;
    host.preview?.hide();
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
  }

  button.onclick = () => (list.hidden ? open() : close());
  list.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });
  search.oninput = showResults;
  list.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      close();
      button.focus();
    } else if (event.key === 'Enter' && event.target === search) {
      results.querySelector<HTMLButtonElement>('button')?.click();
    }
  });

  const importButton = host.importTextures && createImportButton(host.importTextures, list, () => close());
  const newTextureButton = host.newTexture && createNewTextureButton(host.newTexture, () => close());

  search.after(...[importButton, newTextureButton].filter((button) => button !== undefined));

  return {
    element: root,
    refresh() {
      showButton();
      if (!list.hidden) {
        showList();
      }
    },
    close,
  };
};
