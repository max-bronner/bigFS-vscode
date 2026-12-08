import { element } from '../shared/element';
import { showNotice } from '../shared/noticeBar';
import { describeNamers } from './editLabels';
import { sendEdit } from './messaging';
import { buildRenameBatch, checkRename, countNamingScripts, countNamingTeams, describeDefaultTeam, getTargetName, isDefaultTeam, type RenameTarget } from './renameEdits';
import { state } from './state';
import { l10n } from '../../core/l10n';

export const RENAME_FIELD_CLASS = 'rename-field';

export const createRenameField = (label: string, target: RenameTarget): HTMLDivElement => {
  const wrapper = element('div');
  const row = element('div', undefined, 'field');
  const field = element('input', undefined, RENAME_FIELD_CLASS);
  const from = getTargetName(state.map, target);

  field.value = from;
  field.disabled = state.readOnly;
  field.title = l10n.t('Enter renames it, Escape keeps the old name');
  field.setAttribute('aria-label', label);
  row.append(element('label', label), field);
  wrapper.append(row);
  if (isDefaultTeam(state.map, target)) {
    const why = describeDefaultTeam(state.map, target);

    field.readOnly = true;
    field.title = why;
    wrapper.append(element('p', why, 'muted'));
    return wrapper;
  }

  let bar: HTMLElement | undefined;
  const closeBar = () => {
    bar?.remove();
    bar = undefined;
  };
  const send = (to: string, withNamers: boolean) => {
    const batch = buildRenameBatch(state.map, target, to, withNamers);

    closeBar();
    if (batch) {
      sendEdit(batch);
    }
  };

  wrapper.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target === field) {
      event.preventDefault();
      event.stopPropagation();
      commit();
    } else if (event.key === 'Escape' && (bar || field.value !== from)) {
      event.preventDefault();
      event.stopPropagation();
      field.value = from;
      field.classList.remove('invalid');
      closeBar();
      field.focus();
    }
  });
  const commit = () => {
    const to = field.value.trim();

    field.classList.toggle('invalid', !to);
    closeBar();
    if (!to || to === from) {
      return;
    }

    const refusal = checkRename(state.map, target, to);

    if (refusal) {
      field.classList.add('invalid');
      showNotice(refusal);
      return;
    }

    const namers = describeNamers(countNamingScripts(state.map, target), countNamingTeams(state.map, target));

    if (!namers) {
      send(to, false);
      return;
    }
    bar = element('div', undefined, 'rename-guard');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', l10n.t('Named {0} by {1}', from, namers));

    const withNamers = element('button', l10n.t('Rename in {0} too', namers));
    const onlyHere = element('button', l10n.t('Only here'), 'secondary');

    withNamers.type = 'button';
    onlyHere.type = 'button';
    withNamers.title = l10n.t('Named {0} by {1}; rename them to {2} in the same step', from, namers, to);
    onlyHere.title = l10n.t('Rename it only here and leave {0} in {1}', from, namers);
    withNamers.onclick = () => send(to, true);
    onlyHere.onclick = () => send(to, false);
    bar.append(withNamers, onlyHere);
    wrapper.append(bar);
    withNamers.focus();
  };
  return wrapper;
};
