import {
  CHARACTER_KINDS,
  KIND_TITLES,
  listCharacterRows,
  matchesFilter,
} from './characterGroups';
import type { CharacterKind, CharacterRow } from './characterGroups';
import { describeHover } from './describeHover';
import { getPlacedNames } from './componentNames';
import { countUses, getAssetGroup } from './componentUses';
import type { AssetGroup } from './componentUses';
import { byId } from './dom';
import { resolve } from './resolve';
import { movie, state } from './state';
import { l10n } from '../../core/l10n';
import { showLayers } from './layersPanel';
import { openMenu } from '../shared/popupMenu';
import { symbolCopyEntries } from './itemCommands';

const list = byId('list');
const filter = byId<HTMLInputElement>('filter');
const kinds = byId('kinds');

let shownKind: CharacterKind | undefined;
let onSelect: (id: number) => void = () => {};

const createChip = (label: string, count: number, kind: CharacterKind | undefined) => {
  const chip = document.createElement('button');
  const number = document.createElement('span');

  chip.className = 'chip';
  chip.setAttribute('aria-pressed', String(kind === shownKind));
  number.className = 'count';
  number.textContent = String(count);
  chip.append(label, number);
  chip.onclick = () => {
    shownKind = kind;
    showList();
  };
  return chip;
};

const ANONYMOUS: CharacterKind[] = ['sprites', 'buttons', 'shapes', 'images', 'other'];

const createRow = (row: CharacterRow, uses: number | undefined, placedName: string | undefined) => {
  const character = movie().characters[row.id];
  const element = document.createElement('div');
  const id = document.createElement('span');
  const name = document.createElement('span');
  const detail = document.createElement('span');

  element.className = 'row' + (row.id === state.selected ? ' selected' : '');
  element.dataset.id = String(row.id);
  element.title = describeHover(movie(), movie(), row.id, (ANONYMOUS.includes(row.kind) && placedName) || row.name);
  id.className = 'row-id';
  id.textContent = `#${row.id}`;
  name.className = 'row-name';
  name.textContent = (ANONYMOUS.includes(row.kind) && placedName) || row.name;
  detail.className = 'row-detail';
  detail.textContent = row.detail;

  const count = document.createElement('span');

  count.className = 'row-uses';
  count.textContent = uses ? `×${uses}` : '';
  count.title = uses ? l10n.t('Used {0}× in {1}', uses, movie().name) : '';
  element.append(id, name, detail, count);
  element.onclick = () => onSelect(row.id);
  element.oncontextmenu = (event) => {
    event.preventDefault();
    if (row.id) {
      openMenu(symbolCopyEntries(row.id), { x: event.clientX, y: event.clientY }, element);
    }
  };
  element.draggable = character.type !== 'movie';
  element.ondragstart = (event) =>
    event.dataTransfer?.setData('application/x-apt-character', String(row.id));
  return element;
};

export const onCharacterSelect = (select: (id: number) => void): void => {
  onSelect = select;
};

const GROUP_TITLES: Record<AssetGroup, string> = {
  here: l10n.t('This movie'),
  imported: l10n.t('Imported'),
  unused: l10n.t('Unused'),
};

export const showList = (): void => {
  const source = movie();
  const rows = listCharacterRows(source, (id) => !!resolve(source, id));
  const names = getPlacedNames(source);
  const ordered = CHARACTER_KINDS.flatMap((kind) => rows.filter((row) => row.kind === kind));
  const matching = ordered.filter((row) => matchesFilter(row, filter.value.trim(), names.get(row.id)));
  const present = CHARACTER_KINDS.filter((kind) => rows.some((row) => row.kind === kind));

  if (shownKind && !present.includes(shownKind)) {
    shownKind = undefined;
  }
  kinds.replaceChildren(
    createChip(l10n.t('All'), matching.length, undefined),
    ...present.map((kind) =>
      createChip(
        KIND_TITLES[kind],
        matching.filter((row) => row.kind === kind).length,
        kind,
      ),
    ),
  );

  const uses = countUses(source);
  const shown = matching.filter((row) => !shownKind || row.kind === shownKind);

  list.replaceChildren(
    ...(['here', 'imported', 'unused'] as const).flatMap((group) => {
      const inGroup = shown.filter((row) => getAssetGroup(source, row.id) === group);
      const heading = document.createElement('div');

      heading.className = 'group';
      heading.textContent = GROUP_TITLES[group];
      return inGroup.length ? [heading, ...inGroup.map((row) => createRow(row, row.id ? uses.get(row.id) : undefined, names.get(row.id)?.[0]))] : [];
    }),
  );
};

export const markSelected = (): void =>
  list
    .querySelectorAll<HTMLElement>('.row')
    .forEach((each) =>
      each.classList.toggle('selected', Number(each.dataset.id) === state.selected),
    );

filter.addEventListener('input', showList);
filter.addEventListener('input', () => showLayers());
