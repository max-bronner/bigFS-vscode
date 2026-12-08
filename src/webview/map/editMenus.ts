import { element } from '../shared/element';
import { createCheckMenu } from './checkMenu';
import type { CheckMenu, CheckMenuItem } from './checkMenu';
import type { EditAids } from './editAids';
import { HIDE_LOCK_KINDS, addThings } from './hideLock';
import type { HideLockState } from './hideLock';
import { listSelected } from './mapSelection';
import type { MapSelection } from './mapSelection';
import type { MapView } from './protocol';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

export const formatThings = (count: number): string => `${formatCount(count, l10n.t('thing'), l10n.t('things'))}`;

export interface EditMenuHost {
  aids: EditAids;
  getSelection(): MapSelection;
  selectSimilar(): void;
  selectInArea(): void;
  replaceTemplate(): void;
  hideSelected(): void;
  lockSelected(): void;
}

export interface EditControls {
  readonly element: HTMLElement;
  update(): void;
}

export const createEditControls = (host: EditMenuHost): EditControls => {
  const root = element('span', undefined, 'tool-option-group');
  const toggle = (label: string, title: string, onClick: () => void) => {
    const button = element('button', label, 'tool-toggle');

    button.type = 'button';
    button.title = title;
    button.onclick = onClick;
    return button;
  };
  const grid = toggle('Show grid', 'Show the grid at the snap size (G)', () => host.aids.toggleGrid());
  const measure = toggle('Measure', 'Drag to measure the distance, height difference and slope (M)', () => host.aids.toggleMeasure());
  const menu: CheckMenu = createCheckMenu(l10n.t('Edit'), l10n.t('Copy, paste and select by what objects share'), () => {
    const selection = host.getSelection();
    const objects = listSelected(selection, 'object').length;
    const areas = listSelected(selection, 'area').length;
    const isEmpty = !selection.size;

    return [
      { label: l10n.t('Copy (Ctrl+C)'), isDisabled: isEmpty, onSelect: () => host.aids.copy() },
      { label: l10n.t('Cut (Ctrl+X)'), isDisabled: isEmpty, onSelect: () => host.aids.cut() },
      { label: l10n.t('Paste (Ctrl+V)'), onSelect: () => host.aids.paste() },
      { label: l10n.t('Select similar'), isDisabled: !objects, isSeparated: true, onSelect: host.selectSimilar },
      { label: l10n.t('Select in area'), isDisabled: !areas, onSelect: host.selectInArea },
      { label: l10n.t('Replace template…'), isSeparated: true, onSelect: host.replaceTemplate },
      { label: l10n.t('Hide selected'), isDisabled: isEmpty, isSeparated: true, onSelect: host.hideSelected },
      { label: l10n.t('Lock selected'), isDisabled: isEmpty, onSelect: host.lockSelected },
    ];
  });

  root.append(grid, measure, menu.element);
  return {
    element: root,
    update() {
      grid.setAttribute('aria-pressed', String(host.aids.isGridOn));
      measure.setAttribute('aria-pressed', String(host.aids.isMeasuring));
    },
  };
};

export const listHideLockItems = (hideLock: HideLockState, onChange: () => void): CheckMenuItem[] => {
  const flip = <T>(set: Set<T>, value: T) => {
    if (!set.delete(value)) {
      set.add(value);
    }
    onChange();
  };

  return [
    ...HIDE_LOCK_KINDS.map(
      ({ kind, label }): CheckMenuItem => ({
        label: l10n.t('Hide {0}', label.toLowerCase()),
        isChecked: hideLock.hiddenKinds.has(kind),
        onSelect: () => flip(hideLock.hiddenKinds, kind),
      }),
    ),
    ...HIDE_LOCK_KINDS.map(
      ({ kind, label }, at): CheckMenuItem => ({
        label: l10n.t('Lock {0}', label.toLowerCase()),
        isChecked: hideLock.lockedKinds.has(kind),
        isSeparated: at === 0,
        onSelect: () => flip(hideLock.lockedKinds, kind),
      }),
    ),
    {
      label: hideLock.hiddenThings.size ? l10n.t('Show {0} hidden one by one', formatThings(hideLock.hiddenThings.size)) : l10n.t('Nothing hidden one by one'),
      isDisabled: !hideLock.hiddenThings.size,
      isSeparated: true,
      onSelect: () => {
        hideLock.hiddenThings.clear();
        onChange();
      },
    },
    {
      label: hideLock.lockedThings.size ? l10n.t('Unlock {0} locked one by one', formatThings(hideLock.lockedThings.size)) : l10n.t('Nothing locked one by one'),
      isDisabled: !hideLock.lockedThings.size,
      onSelect: () => {
        hideLock.lockedThings.clear();
        onChange();
      },
    },
  ];
};

export const addSelectedThings = (things: Set<string>, map: Pick<MapView, 'objects' | 'triggerAreas'>, selection: MapSelection): number =>
  addThings(things, map, listSelected(selection, 'object'), listSelected(selection, 'area'));
