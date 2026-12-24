import type { Character } from '../../formats/apt/aptMovie';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import { getVsCodeApi } from '../shared/vscodeApi';
import { showNotice } from '../shared/noticeBar';
import { createButton, createRow } from './dom';
import { openDialog } from './dialog';
import type { Dialog } from './dialog';
import { pickMovie } from './importPicker';
import { fetchMovie } from './movieLoads';
import { startPlacement } from './placeTool';
import { previewCharacter } from './previewCharacter';
import type { CharacterPreview } from './previewCharacter';
import type { FromPage, PageMovie } from './protocol';
import { TYPE_NAMES } from './typeNames';

const vscode = getVsCodeApi<FromPage>();

const PREVIEW_WIDTH = 300;
const PREVIEW_HEIGHT = 220;

const PLACEABLE: readonly Character['type'][] = ['sprite', 'shape', 'button', 'editText', 'text'];

const round = (value: number) => Math.round(value * 10) / 10;

const getExportName = (source: PageMovie, id: number): string | undefined =>
  source.exports.find((each) => each.character === id)?.name;

export const suggestExportName = (source: PageMovie, id: number): string => {
  const { type } = source.characters[id];
  const taken = new Set(source.exports.map((each) => each.name.toLowerCase()));
  const base = `${type[0].toUpperCase()}${type.slice(1)}${id}`;
  let name = base;

  for (let at = 2; taken.has(name.toLowerCase()); at++) {
    name = `${base}_${at}`;
  }
  return name;
};

export const listExportable = (source: PageMovie): { id: number; title: string; detail: string }[] =>
  source.characters.flatMap((character) => {
    if (['movie', 'placeholder', 'unknown'].includes(character.type)) {
      return [];
    }

    const type = TYPE_NAMES[character.type];
    const exported = getExportName(source, character.id);
    const size =
      'bounds' in character
        ? `${round(character.bounds[2] - character.bounds[0])}×${round(character.bounds[3] - character.bounds[1])}`
        : character.type === 'sprite'
          ? formatCount(character.frameCount, l10n.t('frame'), l10n.t('frames'))
          : '';

    return [
      {
        id: character.id,
        title: exported ?? `${type} #${character.id}`,
        detail: [exported ? `${type} #${character.id}` : '', size].filter(Boolean).join(' · '),
      },
    ];
  });

const draw = (canvas: HTMLCanvasElement, preview: CharacterPreview) => {
  const [left, top, right, bottom] = preview.bounds;
  const scale = Math.min(4, (PREVIEW_WIDTH - 8) / Math.max(1, right - left), (PREVIEW_HEIGHT - 8) / Math.max(1, bottom - top));
  const ctx = canvas.getContext('2d')!;

  canvas.width = PREVIEW_WIDTH;
  canvas.height = PREVIEW_HEIGHT;
  ctx.setTransform(scale, 0, 0, scale, PREVIEW_WIDTH / 2 - ((left + right) / 2) * scale, PREVIEW_HEIGHT / 2 - ((top + bottom) / 2) * scale);
  preview.paint(ctx);
};

const showCharacters = (dialog: Dialog, name: string, source: PageMovie) => {
  const all = listExportable(source);
  const filter = document.createElement('input');
  const columns = document.createElement('div');
  const list = document.createElement('div');
  const side = document.createElement('div');
  const canvas = document.createElement('canvas');
  const info = document.createElement('div');
  const exportName = document.createElement('input');
  const note = document.createElement('div');
  const add = createButton(l10n.t('Place on stage'), () => confirm());
  let selected: number | undefined;
  let preview: CharacterPreview | undefined;

  const isPlaceable = () => selected !== undefined && PLACEABLE.includes(source.characters[selected].type);

  const select = (id: number) => {
    selected = id;
    preview = previewCharacter(source, id);
    draw(canvas, preview);

    const [left, top, right, bottom] = preview.bounds;
    const existing = getExportName(source, id);
    const type = TYPE_NAMES[source.characters[id].type];

    info.textContent = preview.isEmpty
      ? l10n.t('{0} #{1}: nothing to show', type, id)
      : l10n.t('{0} #{1}, {2}×{3}', type, id, round(right - left), round(bottom - top));
    exportName.value = existing ?? suggestExportName(source, id);
    exportName.disabled = !!existing;
    note.textContent = existing
      ? l10n.t('{0} already exports it; only this movie changes.', name)
      : l10n.t('Saving also changes {0}.apt: it gets this export. A game file is copied into your mod instead.', name);
    add.textContent = isPlaceable() ? l10n.t('Place on stage') : l10n.t('Import');
    add.disabled = false;
    for (const row of list.children) {
      row.classList.toggle('selected', row.getAttribute('data-id') === String(id));
    }
  };

  const confirm = () => {
    if (selected === undefined || !preview) {
      return;
    }

    const request = { kind: 'addFromMovie' as const, movie: name, character: selected, name: exportName.value.trim() };

    if (!isPlaceable()) {
      vscode.postMessage(request);
    } else {
      const ghost = preview;
      const refused = startPlacement({
        name: request.name,
        bounds: ghost.bounds,
        paint: ghost.paint,
        commit: (at) => vscode.postMessage({ ...request, at }),
      });

      if (refused) {
        showNotice(refused);
        return;
      }
    }
    dialog.close();
  };

  const showList = () => {
    const needle = filter.value.trim().toLowerCase();

    list.replaceChildren(
      ...all
        .filter((each) => `#${each.id} ${each.title} ${each.detail}`.toLowerCase().includes(needle))
        .map((each) => {
          const row = document.createElement('div');
          const title = document.createElement('span');
          const detail = document.createElement('span');

          row.className = 'row' + (each.id === selected ? ' selected' : '');
          row.setAttribute('role', 'option');
          row.setAttribute('data-id', String(each.id));
          row.tabIndex = 0;
          title.className = 'row-name';
          title.textContent = each.title;
          detail.className = 'row-detail';
          detail.textContent = each.detail;
          row.append(title, detail);
          row.onclick = () => select(each.id);
          row.ondblclick = () => confirm();
          row.onkeydown = (event) => {
            if (event.key === 'Enter') {
              select(each.id);
              confirm();
            }
          };
          return row;
        }),
    );
  };

  filter.className = 'picker-input';
  filter.placeholder = l10n.t('Filter by name, type or id');
  filter.oninput = showList;
  columns.className = 'add-columns';
  list.className = 'add-list';
  list.setAttribute('role', 'listbox');
  canvas.className = 'atlas';
  canvas.width = PREVIEW_WIDTH;
  canvas.height = PREVIEW_HEIGHT;
  note.className = 'muted';
  exportName.className = 'line';
  side.append(canvas, info, createRow(l10n.t('Export name'), exportName), note);
  columns.append(list, side);
  add.className = 'chosen';
  add.disabled = true;
  dialog.body.replaceChildren(filter, columns);
  dialog.actions.append(add);
  showList();
  filter.focus();
};

export const openAddFromMovie = (): void => {
  pickMovie(l10n.t('Add from which movie?'), (name) => {
    const dialog = openDialog(l10n.t('Add from {0}', name));
    const wait = document.createElement('div');

    wait.textContent = l10n.t('Reading {0}…', name);
    dialog.body.append(wait);
    fetchMovie(name, (source) => {
      if (typeof source === 'string') {
        wait.textContent = source;
      } else if (dialog.body.isConnected) {
        showCharacters(dialog, name, source);
      }
    });
  });
};
