import type { Problem } from '../../formats/apt/aptIntegrity';
import { openCreateText } from './createTextDialog';
import { byId, createButton } from './dom';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

const panel = byId('integrity');

export const showIntegrity = (
  problems: Problem[],
  select: (character: number) => void,
): void => {
  const count = (severity: Problem['severity']) =>
    problems.filter((problem) => problem.severity === severity).length;
  const errors = count('error');
  const warnings = count('warning');
  const header = document.createElement('div');

  header.textContent =
    errors || warnings
      ? l10n.t('Integrity: {0}, {1}', formatCount(errors, l10n.t('error'), l10n.t('errors')), formatCount(warnings, l10n.t('warning'), l10n.t('warnings')))
      : l10n.t('Integrity: the movie and its files hold together');
  header.className = errors ? 'error' : warnings ? 'warning' : 'info';

  const rows = problems.map((problem) => {
    const element = document.createElement('div');

    element.className = `problem ${problem.severity}`;
    element.textContent = `${problem.severity === 'error' ? '✖' : problem.severity === 'warning' ? '⚠' : 'ℹ'} ${problem.message}`;
    if (problem.character !== undefined) {
      const character = problem.character;

      element.dataset.character = String(character);
      element.title = l10n.t('Select #{0}', character);
      element.onclick = () => select(character);
    }
    if (problem.textKey !== undefined) {
      const key = problem.textKey;

      const create = createButton(l10n.t('Create text…'), () => openCreateText(key));

      create.addEventListener('click', (event) => event.stopPropagation());
      element.append(create);
    }
    return element;
  });

  panel.replaceChildren(header, ...rows);
};
