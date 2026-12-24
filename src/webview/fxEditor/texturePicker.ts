import { l10n } from '../../core/l10n';
import type { ParticleTexture } from '../../game/fxTextures/rankParticleTextures';
import { adoptStyle } from '../shared/adoptStyle';
import { element } from '../shared/element';
import { PREVIEW_PIXELS, createHoverPreview, placePopup } from '../shared/pickerPopup';
import type { HoverPreview } from '../shared/pickerPopup';
import { findSystemModule } from '../../game/fx/composedEffect';
import { listTextureSections } from './listTextureSections';
import { findDefinition, on } from './page';
import { particleTextures } from './particleTextures';
import { endTextureOnNextEffect, endTextureOnSystem, showTextureOnSystem } from './preview';
import { openTextureCreator } from './textureCreator';
import { TEXTURE_TOOLS_STYLE } from './textureToolsStyle';

export interface TexturePickerOptions {
  anchor: HTMLElement;
  definition: string;
  current?: string;
  onPick(name: string): void;
}

const POPOVER_HEIGHT = 480;
const TILE_PIXELS = 56;
const SEARCH_DELAY = 120;

let openPicker: { definition: string; close(): void } | undefined;
let hoverPreview: HoverPreview | undefined;

on('effect', () => {
  if (openPicker && !findDefinition(openPicker.definition)) {
    openPicker.close();
  }
});

const createThumbnail = (name: string, size: number): HTMLElement => {
  const source = particleTextures.getThumbnail(name);

  if (source === null) {
    const missing = element('span', '?', 'texture-tile-missing');

    missing.style.width = missing.style.height = `${size}px`;
    return missing;
  }

  const image = element('img', undefined, 'texture-tile-image');

  image.alt = '';
  image.width = image.height = size;
  if (source) {
    image.src = source;
  }
  return image;
};

export const openTexturePicker = (options: TexturePickerOptions): void => {
  adoptStyle(TEXTURE_TOOLS_STYLE);
  openPicker?.close();
  hoverPreview ??= createHoverPreview();

  const preview = hoverPreview;
  const system = findDefinition(options.definition);
  const root = element('div', undefined, 'texture-picker');
  const head = element('div', undefined, 'texture-picker-head');
  const search = element('input');
  const create = element('button', l10n.t('Create texture…'), 'texture-picker-create');
  const body = element('div', undefined, 'texture-picker-body');
  const foot = element('div', undefined, 'texture-picker-foot');
  const pickedLabel = element('span', undefined, 'texture-picker-picked');
  const use = element('button', l10n.t('Use'));
  const cancel = element('button', l10n.t('Cancel'));
  const current = options.current?.toLowerCase();
  const images = new Map<string, HTMLElement>();
  let picked: string | undefined;

  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', l10n.t('Textures'));
  search.type = 'search';
  search.placeholder = l10n.t('Search textures, or a group such as fire');
  search.setAttribute('aria-label', l10n.t('Search textures'));
  create.type = use.type = cancel.type = 'button';
  create.title = l10n.t('Make a texture of a glow, ring, star, streak, puff, flare or sparkles for this system');
  use.classList.add('texture-picker-use');
  use.disabled = true;
  head.append(search, create);
  foot.append(pickedLabel, use, cancel);
  root.append(head, body, foot);

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          particleTextures.requestThumbnail((entry.target as HTMLElement).dataset.texture!);
          observer.unobserve(entry.target);
        }
      }
    },
    { root: body, rootMargin: '120px' },
  );

  const describe = (texture: ParticleTexture) =>
    texture.uses === 1
      ? l10n.t('{0} · named by 1 particle system', texture.name)
      : texture.uses
        ? l10n.t('{0} · named by {1} particle systems', texture.name, texture.uses)
        : texture.name;

  const showPicked = () => {
    pickedLabel.textContent = picked ?? options.current ?? l10n.t('No texture');
    use.disabled = !picked || picked.toLowerCase() === current;
    body.querySelectorAll<HTMLElement>('.texture-tile').forEach((tile) => tile.setAttribute('aria-selected', String(tile.dataset.texture === picked)));
  };

  const pick = (name: string) => {
    picked = name;
    showPicked();
    void particleTextures.getSource(name).then((source) => {
      if (picked === name && openPicker === picker && system) {
        showTextureOnSystem(system.name, name, source);
      }
    });
  };

  const close = (isWritten: boolean) => {
    if (openPicker !== picker) {
      return;
    }
    openPicker = undefined;
    clearTimeout(searchTimer);
    observer.disconnect();
    preview.hide();
    stopListening();
    document.removeEventListener('pointerdown', onOutside, true);
    root.remove();
    if (isWritten) {
      endTextureOnNextEffect();
    } else {
      endTextureOnSystem();
    }
  };

  const commit = () => {
    const name = picked;

    if (!name || name.toLowerCase() === current) {
      close(false);
      return;
    }
    close(true);
    options.onPick(name);
  };

  const createTile = (texture: ParticleTexture) => {
    const tile = element('button', undefined, 'texture-tile');
    const image = createThumbnail(texture.name, TILE_PIXELS);

    tile.type = 'button';
    tile.dataset.texture = texture.name;
    tile.title = describe(texture);
    tile.setAttribute('aria-selected', String(texture.name === picked));
    tile.classList.toggle('current', texture.name.toLowerCase() === current);
    tile.append(image, element('span', texture.stem, 'texture-tile-name'));
    if (texture.uses) {
      tile.append(element('span', String(texture.uses), 'texture-tile-uses'));
    }
    images.set(texture.name.toLowerCase(), image);
    tile.addEventListener('click', () => pick(texture.name));
    tile.addEventListener('dblclick', () => {
      pick(texture.name);
      commit();
    });
    tile.addEventListener('pointerenter', () => {
      const large = createThumbnail(texture.name, PREVIEW_PIXELS);

      preview.show(tile, large, describe(texture));
      void particleTextures.getSource(texture.name).then((source) => {
        if (source && preview.item === tile) {
          const full = element('img', undefined, 'texture-tile-image');

          full.alt = '';
          full.width = full.height = PREVIEW_PIXELS;
          full.src = source;
          preview.update(tile, full);
        }
      });
    });
    tile.addEventListener('pointerleave', () => preview.hide());
    if (particleTextures.getThumbnail(texture.name) === undefined) {
      observer.observe(tile);
    }
    return tile;
  };

  const render = () => {
    const listing = particleTextures.getListing();

    observer.disconnect();
    images.clear();
    if (!listing) {
      body.replaceChildren(element('div', l10n.t('Listing the textures of the load order…'), 'texture-picker-note'));
      return;
    }

    const sections = listTextureSections(listing, search.value);

    body.replaceChildren(
      ...sections.flatMap((section) => {
        const grid = element('div', undefined, 'texture-picker-grid');

        grid.append(...section.textures.map(createTile));
        return [element('div', `${section.label} · ${section.textures.length}`, 'texture-picker-heading'), grid];
      }),
      ...(sections.length ? [] : [element('div', l10n.t('No texture matches'), 'texture-picker-note')]),
    );
  };

  const stopListening = particleTextures.onChange((change) => {
    if (change.kind === 'thumbnail') {
      const key = change.name.toLowerCase();
      const image = images.get(key);

      if (image?.isConnected) {
        const drawn = createThumbnail(change.name, TILE_PIXELS);

        image.replaceWith(drawn);
        images.set(key, drawn);
      }
      return;
    }
    if (change.kind === 'reset') {
      close(false);
      return;
    }
    if (change.kind === 'listing' || change.kind === 'saved') {
      render();
      showPicked();
    }
  });

  const onOutside = (event: PointerEvent) => {
    const target = event.target as Node;

    if (!root.contains(target) && !options.anchor.contains(target)) {
      close(false);
    }
  };

  const moveFocus = (event: KeyboardEvent) => {
    const tiles = [...body.querySelectorAll<HTMLElement>('.texture-tile')];
    const at = tiles.indexOf(document.activeElement as HTMLElement);
    const grid = (document.activeElement as HTMLElement).parentElement!;
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];

    if (at >= 0 && step) {
      event.preventDefault();
      tiles[Math.max(0, Math.min(tiles.length - 1, at + step))].focus();
    }
  };

  const picker = { definition: options.definition, close: () => close(false) };
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      render();
      showPicked();
    }, SEARCH_DELAY);
  });
  if (!findSystemModule(system)) {
    create.disabled = true;
    create.title = l10n.t('A flat ParticleSystem is previewed, not edited: its texture is set in its file');
  }
  create.addEventListener('click', () => {
    close(false);
    openTextureCreator(options.definition);
  });
  use.addEventListener('click', commit);
  cancel.addEventListener('click', () => close(false));
  body.addEventListener('scroll', () => preview.hide(), { passive: true });
  root.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close(false);
      options.anchor.focus();
    } else if (event.key === 'Enter' && (event.target as HTMLElement).classList.contains('texture-tile')) {
      event.preventDefault();
      pick((event.target as HTMLElement).dataset.texture!);
      commit();
    } else if (event.key === 'Enter' && event.target === search) {
      clearTimeout(searchTimer);
      render();
      showPicked();
      body.querySelector<HTMLElement>('.texture-tile')?.focus();
    } else {
      moveFocus(event);
    }
  });

  openPicker = picker;
  document.body.append(root);
  render();
  showPicked();
  placePopup(options.anchor, root, POPOVER_HEIGHT);
  document.addEventListener('pointerdown', onOutside, true);
  body.querySelector<HTMLElement>('.texture-tile.current')?.scrollIntoView({ block: 'center' });
  search.focus();
};
