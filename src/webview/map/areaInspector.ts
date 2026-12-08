import { element } from '../shared/element';
import type { MapActions } from './actions';
import { labelAddPoint, labelDelete, labelMovePoint, labelRemovePoint } from './editLabels';
import { commitWhenSettled } from './inspectorFields';
import { roundTo } from './mapModel';
import { toAreaId } from './mapSelection';
import { sendEdit } from './messaging';
import { createRenameField } from './renameField';
import { createScriptReferences } from './scriptReferences';
import { state } from './state';
import { l10n } from '../../core/l10n';

const createCoordinate = (value: number, label: string, onCommit: (value: number) => void): HTMLTableCellElement => {
  const cell = element('td');
  const input = element('input');

  input.type = 'number';
  input.step = 'any';
  input.value = String(roundTo(value));
  input.disabled = state.readOnly;
  input.setAttribute('aria-label', label);
  commitWhenSettled(input, () => {
    const number = Number(input.value.replace(',', '.'));

    input.classList.toggle('invalid', input.value.trim() === '' || !Number.isFinite(number));
    if (!input.classList.contains('invalid')) {
      onCommit(number);
    }
  });
  cell.append(input);
  return cell;
};

export const showAreaInspector = (container: HTMLElement, index: number, actions: MapActions): void => {
  const area = state.map.triggerAreas[index];

  if (!area) {
    return;
  }

  const sendPoints = (points: [number, number][], label: string) => sendEdit({ kind: 'areaSet', index, points, label });
  const bar = element('div', undefined, 'toolbar');
  const goTo = element('button', l10n.t('Go to'));
  const remove = element('button', l10n.t('Delete'), 'edit-only');

  goTo.title = l10n.t('Show the area in the 3D view (Enter in the list)');
  goTo.onclick = () => actions.goTo(toAreaId(index));
  remove.title = l10n.t('Delete key');
  remove.onclick = () => {
    state.selection.delete(toAreaId(index));
    sendEdit({ kind: 'areaDelete', index, label: labelDelete(0, [area.name]) });
  };
  bar.append(goTo, remove);

  const points = element('details', undefined, 'area-points');
  const table = element('table', undefined, 'points');
  const head = element('tr');

  points.open = true;
  points.append(element('summary', l10n.t('Points ({0})', area.points.length)));
  head.append(element('th', ''), element('th', 'X'), element('th', 'Y'), element('th', ''));
  table.append(head);
  area.points.forEach(([x, y], at) => {
    const line = element('tr');
    const change = (axis: 0 | 1) => (value: number) => {
      const next = area.points.map((point) => point.slice() as [number, number]);

      next[at][axis] = value;
      sendPoints(next, labelMovePoint(area.name));
    };
    const removeCell = element('td');

    if (!state.readOnly) {
      const removePoint = element('button', '×', 'icon');

      removePoint.title = area.points.length > 3 ? l10n.t('Remove point {0}', at + 1) : l10n.t('An area needs at least 3 points');
      removePoint.disabled = area.points.length <= 3;
      removePoint.setAttribute('aria-label', l10n.t('Remove point {0}', at + 1));
      removePoint.onclick = () => sendPoints(area.points.filter((_, other) => other !== at), labelRemovePoint(area.name));
      removeCell.append(removePoint);
    }
    line.append(
      element('td', String(at + 1), 'muted'),
      createCoordinate(x, l10n.t('Point {0} X', at + 1), change(0)),
      createCoordinate(y, l10n.t('Point {0} Y', at + 1), change(1)),
      removeCell,
    );
    table.append(line);
  });
  points.append(table);
  if (!state.readOnly) {
    const add = element('button', l10n.t('Add point'));

    add.title = l10n.t('Adds a point half way along the closing edge');
    add.onclick = () => {
      const first = area.points[0];
      const last = area.points[area.points.length - 1];

      sendPoints([...area.points, [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2]], labelAddPoint(area.name));
    };
    points.append(add);
  }
  container.append(
    element('h3', l10n.t('Area {0}', area.name)),
    bar,
    createRenameField(l10n.t('Name'), { kind: 'area', index }),
    points,
    createScriptReferences([{ kind: 'area', name: area.name }]),
  );
};
