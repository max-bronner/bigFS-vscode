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

export const createSelectOptions = (onChange: () => void = () => {}): SelectOptions => {
  const values: SelectOptionValues = { snap: false, grid: 10, followGround: true, axis: 'free' };
  const root = element('span', undefined, 'tool-option-group');
  const toggle = (label: string, title: string, key: 'snap' | 'followGround') => {
    const button = element('button', label, 'tool-toggle');

    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-pressed', String(values[key]));
    button.onclick = () => {
      values[key] = !values[key];
      button.setAttribute('aria-pressed', String(values[key]));
      onChange();
    };
    return button;
  };
  const grid = element('select');
  const gridLabel = element('label', undefined, 'tool-option');

  for (const size of SNAP_GRIDS) {
    grid.append(Object.assign(element('option', String(size)), { value: String(size), selected: size === values.grid }));
  }
  grid.setAttribute('aria-label', l10n.t('Snap grid'));
  grid.onchange = () => {
    values.grid = Number(grid.value) || values.grid;
    onChange();
  };
  gridLabel.append(l10n.t('Grid '), grid);
  const follow = toggle('Follow ground', 'A moved object keeps its height over the ground; off, it keeps its height', 'followGround');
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

  root.append(toggle('Snap', 'Snap moves to the grid and turns to 15° · hold Ctrl to flip', 'snap'), gridLabel, follow, axisLabel);
  return {
    element: root,
    values,
    isSnapping: (isCtrl) => values.snap !== isCtrl,
    setView(view) {
      follow.hidden = view !== '3d';
    },
    showAxis(shown) {
      axis.value = shown ?? values.axis;
      axisLabel.classList.toggle('is-active', (shown ?? values.axis) !== 'free');
    },
  };
};
