import { element } from '../shared/element';
import { showNotice } from '../shared/noticeBar';
import { createDictTable } from './dictionary';
import { sendEdit } from './messaging';
import { describeDefaultTeam, getScriptName, isDefaultTeam } from './renameEdits';
import { createRenameField } from './renameField';
import { createScriptReferences } from './scriptReferences';
import { listPlayers, pickTeamName } from './selectionEdits';
import { state } from './state';
import { announce } from './statusRegion';
import { buildAddTeam, buildDeleteTeam } from './teamEdits';
import { l10n } from '../../core/l10n';

const createButton = (text: string, title: string, onClick: () => void): HTMLButtonElement => {
  const button = element('button', text, 'field-button');

  button.type = 'button';
  button.title = title;
  button.onclick = onClick;
  button.disabled = state.readOnly;
  return button;
};

const createRow = (label: string, ...controls: HTMLElement[]): HTMLDivElement => {
  const row = element('div', undefined, 'field');
  const cell = element('div', undefined, 'field-row');

  cell.append(...controls);
  row.append(element('label', label), cell);
  return row;
};

const createAddRows = (): HTMLDivElement[] => {
  const owner = element('select');
  const name = element('input');
  const offerName = () => {
    name.value = pickTeamName(state.map.teams, owner.value);
  };

  for (const player of listPlayers(state.map.sides)) {
    owner.append(Object.assign(element('option', player.name || l10n.t('Neutral')), { value: player.name }));
  }
  owner.setAttribute('aria-label', l10n.t('Player of the new team'));
  owner.disabled = state.readOnly;
  owner.onchange = offerName;
  name.setAttribute('aria-label', l10n.t('Name of the new team'));
  name.disabled = state.readOnly;
  offerName();

  const add = createButton(l10n.t('Add team'), l10n.t('Adds a team the player owns, not a singleton'), () => {
    const edit = buildAddTeam(state.map, owner.value, name.value);

    if ('refusal' in edit) {
      name.classList.add('invalid');
      showNotice(edit.refusal);
      announce(edit.refusal);
      return;
    }
    name.classList.remove('invalid');
    sendEdit(edit);
    announce(l10n.t('Added {0}', edit.name));
  });

  return [createRow(l10n.t('New team of'), owner), createRow(l10n.t('Name'), name, add)];
};

const createTeam = (team: (typeof state.map.teams)[number], index: number): HTMLDetailsElement => {
  const name = team.find((entry) => entry.key === 'teamName');
  const one = element('details');
  const remove = createButton(
    l10n.t('Delete team'),
    l10n.t('Deletes the team; the objects it starts with go to its player\'s default team'),
    () => {
      const plan = buildDeleteTeam(state.map, index);

      if ('refusal' in plan) {
        showNotice(plan.refusal);
        announce(plan.refusal);
        return;
      }
      sendEdit(plan.batch);
      announce(plan.batch.label);
      if (plan.scripts) {
        showNotice(
          plan.scripts === 1
            ? l10n.t('{0}: a script names it, which now name nothing. Ctrl+Z brings it back.', plan.batch.label)
            : l10n.t('{0}: {1} scripts name it, which now name nothing. Ctrl+Z brings it back.', plan.batch.label, plan.scripts),
        );
      }
    },
  );

  if (isDefaultTeam(state.map, { kind: 'team', index })) {
    remove.disabled = true;
    remove.title = describeDefaultTeam(state.map, { kind: 'team', index });
  }
  one.append(
    element('summary', name ? String(name.value.value) : l10n.t('Team {0}', index + 1)),
    ...(name ? [createRenameField(l10n.t('Name'), { kind: 'team', index }), createScriptReferences([getScriptName(state.map, { kind: 'team', index })])] : []),
    remove,
    createDictTable(name ? team.filter((entry) => entry !== name) : team, { team: index }),
  );
  return one;
};

export const createTeamsSection = (): HTMLDetailsElement => {
  const section = element('details');

  section.append(element('summary', l10n.t('Teams')), element('p', l10n.t('{0} teams', state.map.teams.length), 'muted'), ...createAddRows());
  state.map.teams.forEach((team, index) => section.append(createTeam(team, index)));
  return section;
};
