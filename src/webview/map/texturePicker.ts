import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { MAX_TEXTURE_TILES } from '../../formats/map/mapCheck';
import { MAX_TEXTURE_CLASSES, describeTextureBudgetRefusal } from '../../formats/map/mapTextureClasses';
import { element } from '../shared/element';
import { startItemDrag } from './itemDrag';
import { PREVIEW_PIXELS, placePopup } from './pickerPopup';
import type { HoverPreview } from './pickerPopup';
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
  preview?: HoverPreview;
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
  button.title = l10n.t('The texture a stroke paints · I picks the one under the pointer');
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

  list.append(search, reason, results, element('div', l10n.t('Textures of this map'), 'texture-heading'), itemList);
  menu.append(button, list);
  root.append(menu, counter);

  const swatch = (name: string, size: number) => {
    const image = host.createSwatch(name, size);

    image.classList.add('texture-swatch');
    return image;
  };

  const showButton = () => {
    const classes = host.getClasses();
    const selected = host.getSelected();
    const entry = selected === undefined ? undefined : classes[selected];

    button.replaceChildren(
      ...(entry ? [swatch(entry.name, 16), entry.name] : [host.emptyLabel ?? l10n.t('Pick a texture')]),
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
    const items = classes.map((entry, textureClass) => {
      const item = element('button', undefined, 'check-menu-item texture-item');

      item.type = 'button';
      item.setAttribute('aria-pressed', String(textureClass === selected));
      item.title = l10n.t('{0}: {1} tiles', entry.name, entry.tileCount);
      item.append(swatch(entry.name, 28), element('span', entry.name));
      attach(item, entry.name, textureClass);
      item.onclick = () => {
        host.select(textureClass);
        close();
      };
      return item;
    });

    itemList.replaceChildren(...(items.length ? items : [element('div', l10n.t('This map has no textures yet'), 'texture-reason muted')]));
    showResults();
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
