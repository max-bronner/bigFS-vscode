import { element } from '../shared/element';
import { showNotice } from '../shared/noticeBar';
import { listSelected } from './mapSelection';
import { READ_ONLY_NOTICE } from './messaging';
import { sendBatch } from './objectEdits';
import { buildTemplateReplace, listOfTemplate } from './selectBy';
import { state } from './state';
import { announce } from './statusRegion';
import { l10n } from '../../core/l10n';

export interface ReplaceForm {
  readonly element: HTMLElement;
  open(filterText: string): void;
  close(): void;
}

export interface ReplaceFormHost {
  listTemplates(): readonly string[];
}

export const createReplaceForm = (host: ReplaceFormHost): ReplaceForm => {
  const root = element('form', undefined, 'replace-form');
  const from = element('input');
  const to = element('input');
  const scope = element('select');
  const replace = element('button', l10n.t('Replace'));
  const cancel = element('button', l10n.t('Cancel'));

  root.hidden = true;
  root.setAttribute('aria-label', l10n.t('Replace template'));
  for (const [input, label] of [
    [from, l10n.t('Template to replace')],
    [to, l10n.t('Template to put in its place')],
  ] as const) {
    input.setAttribute('list', 'templates');
    input.setAttribute('aria-label', label);
    input.placeholder = label;
  }
  scope.setAttribute('aria-label', l10n.t('Which objects change'));
  replace.type = 'submit';
  cancel.type = 'button';
  root.append(element('span', l10n.t('Replace'), 'muted'), from, element('span', l10n.t('with'), 'muted'), to, scope, replace, cancel);

  const listSelectedOfTemplate = () => {
    const matching = new Set(listOfTemplate(state.map.objects, from.value));

    return listSelected(state.selection, 'object').filter((index) => matching.has(index));
  };

  const showScopes = () => {
    const chosen = scope.value;
    const selected = listSelectedOfTemplate().length;
    const all = listOfTemplate(state.map.objects, from.value).length;

    scope.replaceChildren(
      ...(selected ? [Object.assign(element('option', l10n.t('Selected ({0})', selected)), { value: 'selected' })] : []),
      Object.assign(element('option', l10n.t('All on the map ({0})', all)), { value: 'all' }),
    );
    scope.value = selected && chosen !== 'all' ? 'selected' : 'all';
  };

  from.addEventListener('input', showScopes);
  cancel.onclick = () => form.close();
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      form.close();
    }
  });
  root.addEventListener('submit', (event) => {
    event.preventDefault();
    if (state.readOnly) {
      showNotice(READ_ONLY_NOTICE);
      return;
    }

    const templates = host.listTemplates();
    const name = to.value.trim();
    const known = templates.find((each) => each.toLowerCase() === name.toLowerCase());

    if (!name) {
      showNotice(l10n.t('Type the template to put in its place'));
      to.focus();
      return;
    }
    if (templates.length && !known) {
      showNotice(l10n.t('No template is called {0}', name));
      to.focus();
      return;
    }

    const indexes = scope.value === 'selected' ? listSelectedOfTemplate() : listOfTemplate(state.map.objects, from.value);
    const batch = buildTemplateReplace(state.map.objects, indexes, from.value, known ?? name);

    if (!batch.edits.length) {
      showNotice(l10n.t('No object here is a {0}', from.value.trim() || 'template'));
      return;
    }
    sendBatch(batch);
    announce(batch.label);
    form.close();
  });

  const form: ReplaceForm = {
    element: root,
    open(filterText) {
      const last = listSelected(state.selection, 'object').at(-1);
      const filter = filterText.trim().toLowerCase();
      const fromFilter = state.map.objects.find((object) => object.template.toLowerCase() === filter)?.template;

      from.value = (last !== undefined ? state.map.objects[last]?.template : undefined) ?? fromFilter ?? from.value;
      root.hidden = false;
      showScopes();
      (from.value ? to : from).focus();
    },
    close() {
      root.hidden = true;
    },
  };

  return form;
};
