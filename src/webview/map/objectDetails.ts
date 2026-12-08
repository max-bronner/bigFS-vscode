import { element } from '../shared/element';
import { showNotice } from '../shared/noticeBar';
import type { MapActions } from './actions';
import { createDictTable } from './dictionary';
import { objectDetails } from './elements';
import {
  getObjectName,
  getWaypointId,
  splitOwner,
  isWaypoint,
  describeValueType,
  parseValue,
  formatWaypointLabel,
  waypointsById,
} from './mapModel';
import { labelRemoveProperty, labelSetField } from './editLabels';
import { formatCount, getLastSelected, listSelected } from './mapSelection';
import { sendEdit } from './messaging';
import type { ObjectView } from './protocol';
import { deleteSelected, runSelectKey, sendBatch, toggleLink } from './objectEdits';
import { createSearchPicker } from '../shared/createSearchPicker';
import {
  buildFieldBatch,
  buildPropertyBatch,
  buildTemplateSwap,
  listPlayers,
  listTeamsOf,
  pickTeamName,
  summarizeObjects,
} from './selectionEdits';
import type { LabelledEdits, ObjectSummary, SharedValue } from './selectionEdits';
import { state } from './state';
import type { DictValue } from '../../formats/map/mapFile';
import { OBJECT_PROPERTY_TYPES } from '../../formats/map/objectPropertyTypes';
import type { ScriptNameKind } from '../../formats/map/mapScriptRefs';
import { createRenameField } from './renameField';
import { listTeamFieldsNaming } from './renameEdits';
import { createScriptReferences } from './scriptReferences';
import { l10n } from '../../core/l10n';

const listNamesOf = (object: ObjectView): { kind: ScriptNameKind; name: string }[] =>
  object.properties.flatMap(({ key, value }) => {
    const name = value.type === 'string' ? value.value : '';
    const kind: ScriptNameKind | undefined =
      key === 'waypointName' ? 'waypoint' : key === 'objectName' ? 'unit' : /^waypointPathLabel[123]$/.test(key) ? 'path' : undefined;

    return kind && name ? [{ kind, name }] : [];
  });

const nameObject = (object: ObjectView): string => getObjectName(object) || object.template;

const refuseEntry = (field: HTMLInputElement, label: string, type: DictValue['type']) => {
  field.classList.add('invalid');
  showNotice(l10n.t('{0} takes {1}', label, describeValueType(type)));
};

const createPropertyField = (
  object: ObjectView,
  label: string,
  key: string,
  type: DictValue['type'],
  list?: string,
): HTMLDivElement => {
  const entry = object.properties.find((candidate) => candidate.key === key);
  const row = element('div', undefined, 'field');
  const field = element('input');

  if (list) {
    field.setAttribute('list', list);
  }
  field.value = entry ? String(entry.value.value) : '';
  field.placeholder = entry ? '' : l10n.t('not set');
  field.disabled = state.readOnly;
  field.onchange = () => {
    const owner = { object: object.index };

    if (field.value.trim() === '') {
      field.classList.remove('invalid');
      sendEdit({ kind: 'property', owner, key, value: null, label: labelRemoveProperty(key, nameObject(object)) });
      return;
    }
    const value = parseValue(entry ? entry.value.type : type, field.value);

    if (!value) {
      refuseEntry(field, label, entry ? entry.value.type : type);
      return;
    }
    field.classList.remove('invalid');
    sendEdit({ kind: 'property', owner, key, value, label: labelSetField(key, nameObject(object)) });
  };
  row.append(element('label', label), field);
  return row;
};

const createAddPropertyRow = (object: ObjectView): HTMLDivElement => {
  const row = element('div', undefined, 'addproperty');
  const key = element('input');

  key.setAttribute('list', 'propertyKeys');
  key.placeholder = l10n.t('property');
  const type = element('select');

  for (const name of ['string', 'int', 'real', 'bool', 'wide']) {
    type.append(element('option', name));
  }
  key.oninput = () => {
    const known = OBJECT_PROPERTY_TYPES.get(key.value.trim());

    if (known) {
      type.value = known;
    }
  };
  const value = element('input');

  value.placeholder = l10n.t('value');
  const add = element('button', l10n.t('Add'));

  add.onclick = () => {
    const parsed = parseValue(type.value as DictValue['type'], value.value);

    key.classList.remove('invalid');
    value.classList.remove('invalid');
    if (!key.value.trim()) {
      key.classList.add('invalid');
      return;
    }
    if (!parsed) {
      refuseEntry(value, key.value.trim(), type.value as DictValue['type']);
      return;
    }
    sendEdit({
      kind: 'property',
      owner: { object: object.index },
      key: key.value.trim(),
      value: parsed,
      label: labelSetField(key.value.trim(), nameObject(object)),
    });
  };
  row.append(key, type, value, add);
  return row;
};

const createWaypointLinkSection = (object: ObjectView, actions: MapActions): HTMLDivElement => {
  const id = getWaypointId(object);
  const section = element('div');

  if (id === undefined) {
    return section;
  }
  const ids = waypointsById(state.map.objects);

  section.append(element('h3', l10n.t('Links')));
  const links = state.map.waypointLinks;
  const rows = [
    ...links
      .filter((link) => link.from === id)
      .map((link) => ({ link, arrow: '→', other: ids.get(link.to), otherId: link.to })),
    ...links
      .filter((link) => link.to === id)
      .map((link) => ({ link, arrow: '←', other: ids.get(link.from), otherId: link.from })),
  ];

  for (const { link, arrow, other, otherId } of rows) {
    const line = element(
      'div',
      `${arrow} ${other ? formatWaypointLabel(other) : l10n.t('missing #{0}', otherId)}`,
      'object',
    );

    if (other) {
      line.onclick = () => actions.select(other.index);
    }
    if (!state.readOnly) {
      const remove = element('button', '×', 'icon');

      remove.title = l10n.t('Remove this link');
      remove.onclick = (event) => {
        event.stopPropagation();
        toggleLink(link.from, link.to, false);
      };
      line.append(remove);
    }
    section.append(line);
  }
  if (!rows.length) {
    section.append(element('p', l10n.t('No links'), 'muted'));
  }
  if (!state.readOnly) {
    const target = element('select');

    for (const [otherId, other] of ids) {
      if (otherId !== id) {
        target.append(
          Object.assign(element('option', formatWaypointLabel(other)), {
            value: String(otherId),
          }),
        );
      }
    }
    const add = element('button', l10n.t('Link to'));

    add.title =
      l10n.t('Alt-click a waypoint on the map does the same, and removes a link that is there');
    add.onclick = () => {
      if (target.value !== '') {
        toggleLink(id, Number(target.value), true);
      }
    };
    const bar = element('div', undefined, 'addproperty');

    bar.append(add, target);
    section.append(bar);
  }
  return section;
};

let templateNames: readonly string[] = [];

export const setTemplateNames = (names: readonly string[]): void => {
  templateNames = names;
};

const sendIfAny = (batch: LabelledEdits) => {
  if (batch.edits.length) {
    sendBatch(batch);
  }
};

const showShared = (field: HTMLInputElement, value: SharedValue<unknown>, format = (shown: unknown) => String(shown)) => {
  field.value = value.kind === 'same' && value.value !== undefined ? format(value.value) : '';
  field.placeholder = value.kind === 'mixed' ? l10n.t('Mixed') : '';
};

const createSharedNumber = (label: string, value: SharedValue<number | undefined>, onCommit: (value: number) => void): HTMLDivElement => {
  const row = element('div', undefined, 'field');
  const field = element('input');

  field.type = 'number';
  field.step = 'any';
  showShared(field, value, (shown) => String(Math.round((shown as number) * 1000) / 1000));
  field.disabled = state.readOnly;
  field.setAttribute('aria-label', label);
  field.onchange = () => {
    const number = Number(field.value);

    if (field.value.trim() === '' || !Number.isFinite(number)) {
      refuseEntry(field, label, 'real');
      return;
    }
    field.classList.remove('invalid');
    onCommit(number);
  };
  row.append(element('label', label), field);
  return row;
};

const createTemplatePicker = (summary: ObjectSummary, indexes: readonly number[]): HTMLDivElement => {
  const row = element('div', undefined, 'field');
  const picker = createSearchPicker({
    placeholder: summary.template.kind === 'mixed' ? l10n.t('Mixed') : l10n.t('Template'),
    label: l10n.t('Template'),
    onPick: (name) => {
      const known = templateNames.find((each) => each.toLowerCase() === name.toLowerCase());

      if (templateNames.length && !known) {
        showNotice(l10n.t('No template is called {0}', name));
        return;
      }
      sendIfAny(buildTemplateSwap(state.map.objects, indexes, known ?? name));
    },
  });
  const input = picker.element.querySelector('input')!;

  picker.setChoices(templateNames);
  picker.setValue(summary.template.kind === 'same' ? summary.template.value : '');
  input.disabled = state.readOnly;
  input.addEventListener('focus', () => input.select());
  picker.element.id = 'inspectorTemplate';
  row.append(element('label', l10n.t('Template')), picker.element);
  return row;
};

const MIXED_OWNER = 'mixed:';
const NEW_TEAM = 'new:';

const createOwnerFields = (summary: ObjectSummary, indexes: readonly number[]): HTMLDivElement[] => {
  const ownerRow = element('div', undefined, 'field');
  const teamRow = element('div', undefined, 'field');
  const owner = element('select');
  const team = element('select');
  const shared = summary.owner.kind === 'same' ? splitOwner(summary.owner.value) : undefined;
  const players = listPlayers(state.map.sides);

  owner.setAttribute('aria-label', l10n.t('Owner'));
  team.setAttribute('aria-label', l10n.t('Team'));
  owner.disabled = state.readOnly;
  if (!shared) {
    owner.append(Object.assign(element('option', l10n.t('Mixed')), { value: MIXED_OWNER, disabled: true }));
  }
  owner.append(...players.map((player) => Object.assign(element('option', player.name || l10n.t('Neutral')), { value: player.name })));
  owner.value = shared ? shared.player : MIXED_OWNER;

  const fillTeams = (selected?: string) => {
    const names = listTeamsOf(state.map.teams, owner.value);

    team.disabled = state.readOnly || owner.value === MIXED_OWNER;
    team.replaceChildren(
      ...(selected === undefined ? [Object.assign(element('option', l10n.t('Choose a team')), { value: '', disabled: true })] : []),
      ...names.map((name) => Object.assign(element('option', name), { value: name })),
      Object.assign(element('option', l10n.t('New team…')), { value: NEW_TEAM }),
    );
    team.value = selected !== undefined && names.includes(selected) ? selected : '';
  };

  fillTeams(shared?.team);
  owner.onchange = () => {
    fillTeams();
    team.focus();
  };
  team.onchange = () => {
    const player = owner.value;

    if (player === MIXED_OWNER) {
      return;
    }
    if (team.value === NEW_TEAM) {
      const name = pickTeamName(state.map.teams, player);
      const batch = buildPropertyBatch(state.map.objects, indexes, 'originalOwner', { type: 'string', value: `${player}/${name}` });

      sendBatch({ edits: [{ kind: 'teamAdd', name, owner: player }, ...batch.edits], label: batch.label });
    } else if (team.value) {
      sendIfAny(buildPropertyBatch(state.map.objects, indexes, 'originalOwner', { type: 'string', value: `${player}/${team.value}` }));
    }
  };
  ownerRow.append(element('label', l10n.t('Owner')), owner);
  teamRow.append(element('label', l10n.t('Team')), team);
  return [ownerRow, teamRow];
};

const createSharedProperties = (summary: ObjectSummary, indexes: readonly number[]): HTMLTableElement => {
  const table = element('table', undefined, 'dict');

  for (const property of summary.properties) {
    const row = element('tr');
    const cell = element('td');
    const field = element('input');

    if (property.type === 'bool') {
      field.type = 'checkbox';
      field.checked = property.value.kind === 'same' && property.value.value === true;
      field.indeterminate = property.value.kind === 'mixed';
      field.onchange = () => sendIfAny(buildPropertyBatch(state.map.objects, indexes, property.key, { type: 'bool', value: field.checked }));
    } else {
      showShared(field, property.value);
      field.onchange = () => {
        const value = parseValue(property.type, field.value);

        if (!value) {
          refuseEntry(field, property.key, property.type);
          return;
        }
        field.classList.remove('invalid');
        sendIfAny(buildPropertyBatch(state.map.objects, indexes, property.key, value));
      };
    }
    field.disabled = state.readOnly;
    field.setAttribute('aria-label', property.key);
    cell.append(field);
    row.append(element('td', property.key, 'key'), cell);
    table.append(row);
  }
  return table;
};

const createActionBar = (actions: MapActions): HTMLDivElement => {
  const bar = element('div', undefined, 'toolbar');
  const goTo = element('button', l10n.t('Go to'));
  const duplicate = element('button', l10n.t('Duplicate'), 'edit-only');
  const remove = element('button', l10n.t('Delete'), 'edit-only');

  goTo.title = l10n.t('Show the selection in the 3D view (.)');
  goTo.onclick = () => actions.frameSelection();
  duplicate.title = l10n.t('Copy the selection 10, 10 away (Insert)');
  duplicate.onclick = () => runSelectKey({ kind: 'duplicate' }, () => {});
  remove.title = l10n.t('Delete key');
  remove.onclick = deleteSelected;
  bar.append(goTo, duplicate, remove);
  return bar;
};

export const showObject = (actions: MapActions): void => {
  const indexes = listSelected(state.selection, 'object').filter((index) => state.map.objects[index]);
  const last = getLastSelected(state.selection, 'object');
  const object = last === undefined ? undefined : state.map.objects[last];

  objectDetails.replaceChildren();
  if (!object) {
    return;
  }

  const summary = summarizeObjects(indexes.map((index) => state.map.objects[index]));
  const isOne = indexes.length === 1;
  const waypoint = isOne && isWaypoint(object);

  objectDetails.append(
    element('h3', isOne ? (waypoint ? l10n.t('Waypoint {0}', object.index) : l10n.t('Object {0}', object.index)) : l10n.t('{0} selected', formatCount(indexes.length, 'object'))),
    createActionBar(actions),
    createTemplatePicker(summary, indexes),
  );
  objectDetails.append(
    createSharedNumber('X', summary.x, (value) => sendIfAny(buildFieldBatch(state.map.objects, indexes, 'x', value))),
    createSharedNumber('Y', summary.y, (value) => sendIfAny(buildFieldBatch(state.map.objects, indexes, 'y', value))),
    ...createOwnerFields(summary, indexes),
    createSharedNumber(l10n.t('Angle °'), summary.angle, (value) => sendIfAny(buildFieldBatch(state.map.objects, indexes, 'angle', value))),
    createSharedNumber(l10n.t('Z offset'), summary.z, (value) => sendIfAny(buildFieldBatch(state.map.objects, indexes, 'z', value))),
    createSharedNumber(l10n.t('Health %'), summary.health, (value) =>
      sendIfAny(buildPropertyBatch(state.map.objects, indexes, 'objectInitialHealth', { type: 'int', value: Math.round(value) })),
    ),
  );
  if (isOne) {
    objectDetails.append(
      waypoint
        ? createRenameField(l10n.t('Waypoint name'), { kind: 'waypoint', index: object.index })
        : createPropertyField(object, l10n.t('Name'), 'objectName', 'string'),
    );
  }
  if (waypoint) {
    objectDetails.append(createWaypointLinkSection(object, actions));
  }
  if (isOne) {
    objectDetails.append(createScriptReferences(listNamesOf(object), waypoint ? listTeamFieldsNaming(state.map, getObjectName(object)) : []));
  }

  const properties = element('details');

  properties.append(element('summary', isOne ? l10n.t('Properties') : l10n.t('Properties (shared keys only)')));
  properties.open = isOne;
  if (isOne) {
    properties.append(createDictTable(object.properties, { object: object.index }, true));
    if (!state.readOnly) {
      properties.append(createAddPropertyRow(object));
    }
  } else {
    properties.append(createSharedProperties(summary, indexes));
  }
  objectDetails.append(properties);
};
