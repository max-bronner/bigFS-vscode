import { MAX_PALETTE_NAME, appendPaletteEntries, getPaletteItem, insertPaletteItem, movePaletteItem, removePaletteItem, renamePalette } from '../../game/mapbrush/mapPalette';
import type { MapPalette, PaletteEntry, PaletteItem, PalettePath } from '../../game/mapbrush/mapPalette';
import { element } from '../shared/element';
import type { BrushTexturePicker } from './brushTextureForm';
import { ITEM_DROP_EVENT, startItemDrag } from './itemDrag';
import type { ItemDropDetail } from './itemDrag';
import { PREVIEW_PIXELS } from './pickerPopup';
import type { HoverPreview } from './pickerPopup';
import { renderThumbnail } from './templatePicker';
import { l10n } from '../../core/l10n';
import type { TemplatePicker } from './templatePicker';
import type { ThumbnailKind } from './thumbnailSlots';

export interface PalettePanelHost {
  save(palettes: MapPalette[]): void;
  importPalettes(): void;
  exportPalettes(names: string[]): void;
  arm(entry: PaletteEntry): void;
  listSelectedTemplates(): string[];
  getThumbnail(template: string): string | null | undefined;
  requestThumbnail(template: string): void;
  createThumbnail(kind: ThumbnailKind, name: string, size: number): HTMLElement;
  createTemplatePicker?(onPick: (template: string) => void): TemplatePicker;
  createTexturePicker?(onPick: (name: string) => void): BrushTexturePicker;
  preview: HoverPreview;
}

export interface PalettePanel {
  readonly element: HTMLDetailsElement;
  setPalettes(palettes: readonly MapPalette[]): void;
  showThumbnail(template: string): void;
  readonly templatePicker: TemplatePicker | undefined;
}

const ENTRY_THUMBNAIL_PIXELS = 20;

const DELETE_CONFIRM_MS = 3000;

const KIND_MARKS: Record<PaletteEntry['kind'], string> = { template: '◆', texture: '▦', brush: '✎' };
const KIND_NAMES: Record<PaletteEntry['kind'], string> = { template: 'object', texture: 'texture', brush: l10n.t('map brush') };

const createButton = (text: string, title: string, onClick: () => void): HTMLButtonElement => {
  const button = element('button', text);

  button.type = 'button';
  button.title = title;
  button.onclick = onClick;
  return button;
};

const toKey = (path: PalettePath): string => path.join('/');

export const createPalettePanel = (host: PalettePanelHost): PalettePanel => {
  const root = element('details', undefined, 'palettes');
  const summary = element('summary', l10n.t('Palette'));
  const tree = element('div', undefined, 'palette-tree');
  const actions = element('div', undefined, 'toolbar palette-actions');
  const message = element('div', '', 'muted palette-message');
  const unfolded = new Set<string>();
  let palettes: MapPalette[] = [];
  let picked: PalettePath | undefined;
  let deleteTimer: ReturnType<typeof setTimeout> | undefined;
  let renaming: string | undefined;

  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', l10n.t('Palettes'));
  tree.dataset.drop = 'top';

  const say = (text: string) => (message.textContent = text);

  const commit = (next: MapPalette[], pick?: PalettePath) => {
    palettes = next;
    picked = pick ?? picked;
    show();
    host.save(next);
  };

  const getTargetPalette = (): PalettePath | undefined => {
    if (!picked) {
      return undefined;
    }
    return getPaletteItem(palettes, picked)?.kind === 'palette' ? picked : picked.slice(0, -1);
  };

  const addEntries = (entries: readonly PaletteEntry[]) => {
    const parent = getTargetPalette() ?? (palettes.length ? [0] : undefined);

    if (!parent) {
      say(l10n.t('Make a palette first with New palette'));
      return;
    }

    const unique = [...new Map(entries.map((entry) => [`${entry.kind}:${entry.name.toLowerCase()}`, entry])).values()];
    const result = appendPaletteEntries(palettes, parent, unique);

    if ('error' in result) {
      say(result.error);
      return;
    }

    const name = (getPaletteItem(palettes, parent) as MapPalette).name;

    unfolded.add(toKey(parent));
    say(
      [
        result.added.length ? l10n.t('Added {0} to {1}', result.added.length === 1 ? result.added[0] : result.added.length, name) : l10n.t('Nothing new for {0}', name),
        result.present.length && l10n.t('{0} in it already', result.present.length === 1 ? result.present[0] : result.present.length),
      ]
        .filter(Boolean)
        .join(' · '),
    );
    commit(result.palettes, picked ?? parent);
  };

  const apply = (result: { palettes: MapPalette[] } | { error: string }, pick?: PalettePath): boolean => {
    if ('error' in result) {
      say(result.error);
      return false;
    }
    say('');
    commit(result.palettes, pick);
    return true;
  };

  const drop = (target: PalettePath | undefined, detail: ItemDropDetail, row: HTMLElement | undefined) => {
    const item = target && getPaletteItem(palettes, target);
    let parent: PalettePath;
    let index: number;

    if (!target) {
      parent = [];
      index = palettes.length;
    } else if (item?.kind === 'palette' && row) {
      const box = row.getBoundingClientRect();
      const isEdge = detail.clientY < box.top + box.height * 0.25 || detail.clientY > box.bottom - box.height * 0.25;

      if (isEdge && (detail.drag.item.kind === 'palette' || target.length > 1)) {
        parent = target.slice(0, -1);
        index = target.at(-1)! + (detail.clientY > box.top + box.height / 2 ? 1 : 0);
      } else {
        parent = target;
        index = item.items.length;
        unfolded.add(toKey(target));
      }
    } else {
      parent = target.slice(0, -1);
      index = target.at(-1)! + (row && detail.clientY > row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2 ? 1 : 0);
    }
    if (!parent.length && detail.drag.item.kind !== 'palette') {
      say(l10n.t('Drop it on a palette: make one with New palette first'));
      return;
    }

    const result = detail.drag.from ? movePaletteItem(palettes, detail.drag.from, parent, index) : insertPaletteItem(palettes, parent, index, detail.drag.item);

    if (apply(result) && !detail.drag.from) {
      say(l10n.t('Added {0}', detail.drag.item.name));
    }
  };

  const renderEntry = (entry: PaletteEntry, path: PalettePath, depth: number): HTMLElement => {
    const row = element('div', undefined, 'palette-item');
    const mark =
      entry.kind === 'brush'
        ? element('span', KIND_MARKS[entry.kind], `palette-mark palette-${entry.kind}`)
        : host.createThumbnail(entry.kind === 'template' ? 'model' : 'texture', entry.name, ENTRY_THUMBNAIL_PIXELS);

    row.append(mark, element('span', entry.name, 'label'));
    row.title = l10n.t('{0}: click to {1} · drag to move', entry.name, entry.kind === 'template' ? l10n.t('place this object') : entry.kind === 'texture' ? l10n.t('paint this texture') : l10n.t('arm this map brush'));
    row.dataset.template = entry.kind === 'template' ? entry.name : '';
    row.onclick = () => {
      picked = path;
      show();
      host.arm(entry);
    };
    row.onpointerenter = () => {
      if (entry.kind === 'template') {
        const thumbnail = host.getThumbnail(entry.name);

        host.preview.show(row, renderThumbnail(thumbnail), entry.name);
        if (thumbnail === undefined) {
          host.requestThumbnail(entry.name);
        }
      } else if (entry.kind === 'texture') {
        host.preview.show(row, host.createThumbnail('texture', entry.name, PREVIEW_PIXELS), entry.name);
      }
    };
    row.onpointerleave = () => host.preview.hide();
    return decorate(row, path, depth, `${KIND_NAMES[entry.kind]} ${entry.name}`, entry);
  };

  const decorate = (row: HTMLElement, path: PalettePath, depth: number, label: string, item: PaletteItem): HTMLElement => {
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-label', label);
    row.setAttribute('aria-selected', String(!!picked && toKey(picked) === toKey(path)));
    row.style.paddingLeft = `${4 + depth * 14}px`;
    row.tabIndex = 0;
    row.dataset.drop = toKey(path);
    row.addEventListener(ITEM_DROP_EVENT, (event) => {
      event.stopPropagation();
      drop(path, (event as CustomEvent<ItemDropDetail>).detail, row);
    });
    row.addEventListener('pointerdown', (event) => {
      if ((event.target as HTMLElement).closest('input, button')) {
        return;
      }
      host.preview.hide();
      startItemDrag(event, { item, from: path }, item.name);
    });
    row.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        row.click();
      } else if (event.key === 'Delete') {
        event.preventDefault();
        picked = path;
        remove();
      }
    };
    return row;
  };

  const renderPalette = (palette: MapPalette, path: PalettePath, depth: number): HTMLElement[] => {
    const key = toKey(path);
    const isOpen = unfolded.has(key);
    const row = element('div', undefined, 'palette-folder');
    const toggle = element('span', isOpen ? '▾' : '▸', 'palette-toggle');

    row.setAttribute('aria-expanded', String(isOpen));
    if (renaming === key) {
      const input = element('input');
      const finish = (isKept: boolean) => {
        if (renaming !== key) {
          return;
        }
        renaming = undefined;
        if (isKept && input.value.trim() !== palette.name) {
          apply(renamePalette(palettes, path, input.value.slice(0, MAX_PALETTE_NAME)));
        } else {
          show();
        }
      };

      input.value = palette.name;
      input.setAttribute('aria-label', l10n.t('Palette name'));
      input.onkeydown = (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          finish(true);
        } else if (event.key === 'Escape') {
          finish(false);
        }
      };
      input.onblur = () => finish(true);
      row.append(toggle, input);
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
    } else {
      row.append(toggle, element('span', palette.name, 'label'), element('span', String(palette.items.length), 'muted'));
    }
    row.title = l10n.t('{0}: click to pick and fold · drop objects, textures and brushes here', palette.name);
    row.onclick = () => {
      picked = path;
      if (isOpen) {
        unfolded.delete(key);
      } else {
        unfolded.add(key);
      }
      show();
    };
    row.ondblclick = () => {
      renaming = key;
      show();
    };

    const rows: HTMLElement[] = [decorate(row, path, depth, `palette ${palette.name}`, palette)];

    if (isOpen) {
      palette.items.forEach((item, index) => {
        const childPath = [...path, index];

        rows.push(...(item.kind === 'palette' ? renderPalette(item, childPath, depth + 1) : [renderEntry(item, childPath, depth + 1)]));
      });
      if (!palette.items.length) {
        const hint = element('div', l10n.t('Empty: drag objects, textures or brushes here'), 'muted palette-empty');

        hint.style.paddingLeft = `${18 + (depth + 1) * 14}px`;
        rows.push(hint);
      }
    }
    return rows;
  };

  const show = () => {
    tree.replaceChildren(...palettes.flatMap((palette, index) => renderPalette(palette, [index], 0)));
    if (!palettes.length) {
      tree.append(element('div', l10n.t('No palettes yet: New palette makes one, such as Trees, to drag objects, textures and brushes into'), 'muted'));
    }
  };

  const remove = () => {
    const item = picked && getPaletteItem(palettes, picked);
    const button = actions.querySelector<HTMLButtonElement>('button[data-delete]')!;

    if (!item || !picked) {
      say(l10n.t('Pick an item or a palette first'));
      return;
    }
    if (item.kind !== 'palette') {
      say(l10n.t('Removed {0}', item.name));
      commit(removePaletteItem(palettes, picked), picked.length > 1 ? picked.slice(0, -1) : undefined);
      return;
    }
    if (!deleteTimer) {
      button.textContent = l10n.t('Delete?');
      say(l10n.t('Press Delete again to delete the palette {0} and all it holds', item.name));
      deleteTimer = setTimeout(() => {
        deleteTimer = undefined;
        button.textContent = l10n.t('Delete');
        say('');
      }, DELETE_CONFIRM_MS);
      return;
    }
    clearTimeout(deleteTimer);
    deleteTimer = undefined;
    button.textContent = l10n.t('Delete');
    say(l10n.t('Deleted {0}', item.name));

    const at = picked;

    picked = undefined;
    commit(removePaletteItem(palettes, at));
  };

  tree.addEventListener(ITEM_DROP_EVENT, (event) => {
    drop(undefined, (event as CustomEvent<ItemDropDetail>).detail, undefined);
  });

  actions.append(
    createButton(l10n.t('New palette'), l10n.t('A new palette at the top; with a palette picked, a new one inside it'), () => {
      const parent = getTargetPalette() ?? [];
      const siblings = parent.length ? (getPaletteItem(palettes, parent) as MapPalette).items : palettes;
      const taken = new Set(siblings.filter((item) => item.kind === 'palette').map((item) => item.name.toLowerCase()));
      let name = parent.length ? l10n.t('Folder') : l10n.t('Palette');

      for (let number = 2; taken.has(name.toLowerCase()); number++) {
        name = `${parent.length ? l10n.t('Folder') : l10n.t('Palette')} ${number}`;
      }

      const path = [...parent, siblings.length];

      if (apply(insertPaletteItem(palettes, parent, siblings.length, { kind: 'palette', name, items: [] }), path)) {
        if (parent.length) {
          unfolded.add(toKey(parent));
        }
        unfolded.add(toKey(path));
        renaming = toKey(path);
        show();
      }
    }),
    createButton(l10n.t('Add selected'), l10n.t('Adds the selected objects\' templates to the picked palette'), () => {
      const templates = host.listSelectedTemplates();
      if (!templates.length) {
        say(l10n.t('Select objects on the map first'));
        return;
      }
      addEntries(templates.map((name) => ({ kind: 'template', name })));
    }),
    createButton(l10n.t('Rename'), l10n.t('Renames the picked palette; a double click on it does too'), () => {
      if (picked && getPaletteItem(palettes, picked)?.kind === 'palette') {
        renaming = toKey(picked);
        show();
      } else {
        say(l10n.t('Pick a palette first'));
      }
    }),
    createButton(l10n.t('Delete'), l10n.t('Removes the picked item, or deletes the picked palette; press twice for a palette'), remove),
    createButton(l10n.t('Import…'), l10n.t('Adds palettes from JSON files'), () => host.importPalettes()),
    createButton(l10n.t('Export…'), l10n.t('Saves the picked top palette, or every palette when none is picked, as JSON'), () =>
      host.exportPalettes(picked ? [palettes[picked[0]]?.name].filter((name): name is string => !!name) : []),
    ),
  );
  actions.querySelector('button:nth-child(4)')!.setAttribute('data-delete', '');

  const adders = element('div', undefined, 'toolbar palette-adders');
  const templatePicker = host.createTemplatePicker?.((template) => addEntries([{ kind: 'template', name: template }]));
  const texturePicker = host.createTexturePicker?.((name) => addEntries([{ kind: 'texture', name }]));

  adders.append(...[templatePicker, texturePicker].filter((picker) => !!picker).map((picker) => picker.element));
  adders.hidden = !adders.childElementCount;
  texturePicker?.refresh();
  root.open = true;
  root.append(summary, tree, actions, adders, message);
  show();

  return {
    element: root,
    setPalettes(next) {
      palettes = structuredClone(next) as MapPalette[];
      if (picked && !getPaletteItem(palettes, picked)) {
        picked = undefined;
      }
      if (renaming === undefined) {
        show();
      }
    },
    showThumbnail(template) {
      const item = host.preview.item;

      if (item?.dataset.template?.toLowerCase() === template.toLowerCase()) {
        host.preview.update(item, renderThumbnail(host.getThumbnail(template)));
      }
    },
    templatePicker,
  };
};
