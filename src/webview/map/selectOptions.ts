import { createOptionMenu } from '../shared/createOptionMenu';
import { element } from '../shared/element';
import { MOVE_AXES, type MoveAxis } from './moveAxis';
import { SNAP_GRIDS } from './selectionEdits';
import { l10n } from '../../core/l10n';

export interface SelectOptionValues {
  snap: boolean;
  grid: number;
  followGround: boolean;
  axis: MoveAxis;
}

export interface SelectOptions {
  readonly element: HTMLElement;
  readonly values: SelectOptionValues;
  isSnapping(isCtrl: boolean): boolean;
  setView(view: '2d' | '3d'): void;
  showAxis(axis?: MoveAxis): void;
}

export const DEFAULT_SELECT_OPTIONS: Readonly<SelectOptionValues> = { snap: false, grid: 10, followGround: true, axis: 'free' };

export const isGridMenuChanged = (values: SelectOptionValues, view: '2d' | '3d'): boolean =>
  values.grid !== DEFAULT_SELECT_OPTIONS.grid || (view === '3d' && values.followGround !== DEFAULT_SELECT_OPTIONS.followGround);

export const createSelectOptions = (onChange: () => void = () => {}): SelectOptions => {
  const values: SelectOptionValues = { ...DEFAULT_SELECT_OPTIONS };
  const root = element('span', undefined, 'tool-option-group');
  const snap = element('button', l10n.t('Snap'), 'tool-toggle');
  const gridMenu = createOptionMenu({
    label: l10n.t('Grid {0}', values.grid),
    title: l10n.t('The snap grid\'s size, and whether a moved object follows the ground'),
    onOpen: () => show(),
  });
  const grid = element('select');
  const gridRow = element('label', undefined, 'option-menu-row');
  const followRow = element('label', undefined, 'option-menu-row');
  const follow = element('input');
  let view: '2d' | '3d' = '2d';
  const showMenu = () => {
    gridMenu.setLabel(l10n.t('Grid {0}', values.grid));
    gridMenu.setChanged(isGridMenuChanged(values, view));
  };
  const show = () => {
    grid.value = String(values.grid);
    follow.checked = values.followGround;
  };

  snap.type = 'button';
  snap.title = l10n.t('Snap moves to the grid and turns to 15° · hold Ctrl to flip');
  snap.setAttribute('aria-pressed', String(values.snap));
  snap.onclick = () => {
    values.snap = !values.snap;
    snap.setAttribute('aria-pressed', String(values.snap));
    onChange();
  };
  for (const size of SNAP_GRIDS) {
    grid.append(Object.assign(element('option', String(size)), { value: String(size), selected: size === values.grid }));
  }
  grid.setAttribute('aria-label', l10n.t('Snap grid'));
  grid.onchange = () => {
    values.grid = Number(grid.value) || values.grid;
    showMenu();
    onChange();
  };
  gridRow.append(l10n.t('Grid '), grid);
  follow.type = 'checkbox';
  followRow.title = l10n.t('A moved object keeps its height over the ground; off, it keeps its height');
  followRow.append(follow, ` ${l10n.t('Follow ground')}`);
  follow.onchange = () => {
    values.followGround = follow.checked;
    showMenu();
    onChange();
  };
  gridMenu.panel.append(gridRow, followRow);

  const axis = element('select');
  const axisLabel = element('label', undefined, 'tool-option');

  for (const { axis: value, label } of MOVE_AXES) {
    axis.append(Object.assign(element('option', label), { value, selected: value === values.axis }));
  }
  axis.setAttribute('aria-label', l10n.t('Move axis'));
  axisLabel.title = l10n.t('Keeps a move to one axis: X or Y only, or Height, which raises and lowers · while dragging, X, Y and Z switch it and Shift keeps to the main one');
  axis.onchange = () => {
    values.axis = MOVE_AXES.find((each) => each.axis === axis.value)?.axis ?? 'free';
    axisLabel.classList.toggle('is-active', values.axis !== 'free');
    onChange();
  };
  axisLabel.append(l10n.t('Axis '), axis);

  showMenu();
  root.append(snap, gridMenu.element, axisLabel);
  return {
    element: root,
    values,
    isSnapping: (isCtrl) => values.snap !== isCtrl,
    setView(shown) {
      view = shown;
      followRow.hidden = view !== '3d';
      showMenu();
    },
    showAxis(shown) {
      axis.value = shown ?? values.axis;
      axisLabel.classList.toggle('is-active', (shown ?? values.axis) !== 'free');
    },
  };
};
