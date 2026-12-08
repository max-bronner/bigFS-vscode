import { element } from '../shared/element';
import { showNotice } from '../shared/noticeBar';
import { describeValueType, parseValue } from './mapModel';
import { sendEdit } from './messaging';
import type { DictEntryView, DictOwner } from './protocol';
import { state } from './state';
import type { DictValue } from '../../formats/map/mapFile';
import { l10n } from '../../core/l10n';

const nameOwner = (owner: DictOwner): string =>
  owner === 'world'
    ? l10n.t('the map')
    : 'side' in owner
      ? l10n.t('player {0}', owner.side + 1)
      : 'team' in owner
        ? l10n.t('team {0}', owner.team + 1)
        : l10n.t('object {0}', owner.object);

const createValueInput = (
  entry: DictEntryView,
  onCommit: (value: DictValue) => void,
): HTMLInputElement => {
  const value = entry.value;

  if (value.type === 'bool') {
    const box = element('input');

    box.type = 'checkbox';
    box.checked = value.value;
    box.disabled = state.readOnly;
    box.onchange = () => onCommit({ type: 'bool', value: box.checked });
    return box;
  }
  const field = element('input');

  field.value =
    value.type === 'real'
      ? String(Math.round(value.value * 1e6) / 1e6)
      : String(value.value);
  field.disabled = state.readOnly;
  field.onchange = () => {
    if (value.type === 'int' || value.type === 'real') {
      const parsed = parseValue(value.type, field.value);

      if (!parsed) {
        field.classList.add('invalid');
        showNotice(l10n.t('{0} takes {1}', entry.key, describeValueType(value.type)));
        return;
      }
      field.classList.remove('invalid');
      onCommit(parsed);
    } else {
      onCommit({ type: value.type, value: field.value });
    }
  };
  return field;
};

export const createDictTable = (
  entries: readonly DictEntryView[],
  owner: DictOwner,
  removable?: boolean,
): HTMLTableElement => {
  const table = element('table', undefined, 'dict');

  for (const entry of entries) {
    const row = element('tr');
    const key = element('td', entry.key, 'key');

    key.title = entry.value.type;
    const cell = element('td');

    cell.append(
      createValueInput(entry, (value) =>
        sendEdit({ kind: 'dict', owner, key: entry.key, value, label: l10n.t('Set {0} of {1}', entry.key, nameOwner(owner)) }),
      ),
    );
    row.append(key, cell);
    if (removable && !state.readOnly) {
      const remove = element('button', '×', 'icon');

      remove.title = l10n.t('Remove {0}', entry.key);
      remove.onclick = () =>
        sendEdit({ kind: 'property', owner, key: entry.key, value: null, label: l10n.t('Remove {0} from {1}', entry.key, nameOwner(owner)) });
      const end = element('td');

      end.append(remove);
      row.append(end);
    }
    table.append(row);
  }
  if (!entries.length) {
    const row = element('tr');

    row.append(element('td', l10n.t('no properties'), 'muted'));
    table.append(row);
  }
  return table;
};
