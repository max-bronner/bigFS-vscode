import { element } from '../../shared/element';
import type { ScriptIndex } from '../../../game/mapScripts/indexScripts';
import { toPathKey, type ScriptLine } from '../../../game/mapScripts/scriptNodes';
import { l10n } from '../../../core/l10n';

export interface ProblemsDockHost {
  getIndex(): ScriptIndex;
  open(key: string, line?: ScriptLine): void;
  isEmbedded?: boolean;
}

export interface ProblemsDock {
  readonly element: HTMLElement;
  toggle(): void;
  close(): void;
  isOpen(): boolean;
  update(): void;
}

const MAX_ROWS = 500;

export const createProblemsDock = (element_: HTMLElement, host: ProblemsDockHost): ProblemsDock => {
  const notes = element('input');
  let isOpen = false;

  notes.type = 'checkbox';
  element_.setAttribute('aria-label', l10n.t('Script problems'));

  const update = () => {
    element_.hidden = !isOpen;
    if (!isOpen) {
      return;
    }

    const index = host.getIndex();
    const rank = { error: 0, warning: 1, note: 2 };
    const shown = index.problems.filter((problem) => notes.checked || problem.severity !== 'note').sort((first, second) => rank[first.severity] - rank[second.severity]);
    const hidden = index.problems.length - index.problems.filter((problem) => problem.severity !== 'note').length;
    const head = element('div', undefined, 'script-dock-head');
    const label = element('label');
    const close = element('button', '×', 'script-button');
    const list = element('div', undefined, 'script-dock-list');

    close.type = 'button';
    close.title = l10n.t('Close');
    close.setAttribute('aria-label', close.title);
    close.onclick = () => {
      isOpen = false;
      update();
    };
    label.append(notes, document.createTextNode(l10n.t('Show {0} notes', hidden)));
    label.title = l10n.t('Notes are often meant, as a script the designer left off');
    head.append(element('strong', l10n.t('Problems ({0})', shown.length)), label, ...(host.isEmbedded ? [] : [close]));
    for (const problem of shown.slice(0, MAX_ROWS)) {
      const key = toPathKey(problem.path);
      const entry = index.byKey.get(key);
      const row = element('button', undefined, `script-dock-row ${problem.severity}`);
      const icon = problem.severity === 'note' ? 'ℹ' : problem.severity === 'warning' ? '⚠' : '✖';

      row.type = 'button';
      row.append(element('span', icon, 'script-dock-icon'), element('span', problem.message), element('span', entry ? `${entry.side || l10n.t('Neutral')} › ${entry.node.name}` : '', 'script-where'));
      row.onclick = () => host.open(key, problem.line);
      list.append(row);
    }
    if (shown.length > MAX_ROWS) {
      list.append(element('div', l10n.t('And {0} more', shown.length - MAX_ROWS), 'script-where'));
    }
    if (!shown.length) {
      list.append(element('div', l10n.t('No problems found'), 'script-where'));
    }
    element_.replaceChildren(head, list);
  };

  notes.onchange = update;

  return {
    element: element_,
    toggle() {
      isOpen = !isOpen;
      update();
    },
    close() {
      isOpen = false;
      update();
    },
    isOpen: () => isOpen,
    update,
  };
};
