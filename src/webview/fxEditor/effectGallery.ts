import { l10n } from '../../core/l10n';
import type { EffectDefinitionKind } from '../../game/fx/composedEffect';
import { listEffectCategories, listEffectTemplates } from '../../game/fx/effectTemplates';
import type { EffectTemplate } from '../../game/fx/effectTemplate';
import type { EffectChoice } from '../../game/fx/effectTemplates';
import type { CatalogueEffect } from '../../game/fx/listCatalogueEffects';
import { element } from '../shared/element';
import { on, post, state } from './page';
import { endSample, moveNextEffect, showSample } from './preview';
import type { SampleEffect } from './protocol';

const MAX_LISTED = 200;

type Tab = 'templates' | 'existing' | 'empty';

export const createEffectGallery = (host: HTMLElement, getWidth: () => number, onShownChange: (isShown: boolean) => void) => {
  const root = element('div', undefined, 'gallery');
  const head = element('div', undefined, 'gallery-head');
  const tabs = element('div', undefined, 'gallery-tabs');
  const content = element('div', undefined, 'gallery-content');
  const foot = element('div', undefined, 'gallery-foot');
  const close = element('button', '×', 'gallery-close');
  const nameInput = element('input', undefined, 'gallery-name');
  const create = element('button', l10n.t('Create'), 'gallery-create primary');
  const share = element('input');
  const systemOnly = element('input');
  const filter = element('input', undefined, 'gallery-filter');
  const list = element('div', undefined, 'gallery-list');
  const search = element('input', undefined, 'gallery-filter gallery-search');
  const category = element('select', undefined, 'gallery-category');
  const cards = element('div', undefined, 'gallery-groups');

  let tab: Tab = 'templates';
  let template: EffectTemplate | undefined;
  let existing: { kind: EffectDefinitionKind; name: string } | undefined;
  let token = 0;
  let isNameTyped = false;
  let wantsEffects = false;

  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', l10n.t('New effect'));
  close.title = l10n.t('Close without creating (Escape)');
  close.setAttribute('aria-label', close.title);
  head.append(element('span', l10n.t('New effect'), 'gallery-title'), tabs, close);
  nameInput.type = 'text';
  nameInput.spellcheck = false;
  nameInput.setAttribute('aria-label', l10n.t('Name of the new effect'));
  nameInput.title = nameInput.getAttribute('aria-label')!;
  share.type = 'checkbox';
  systemOnly.type = 'checkbox';
  filter.type = 'search';
  filter.placeholder = l10n.t('Filter effects');
  filter.setAttribute('aria-label', filter.placeholder);
  search.type = 'search';
  search.placeholder = l10n.t('Search templates');
  search.setAttribute('aria-label', search.placeholder);
  category.setAttribute('aria-label', l10n.t('Category'));
  category.append(new Option(l10n.t('All categories'), ''), ...listEffectCategories().map((each) => new Option(each.label, each.id)));
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', l10n.t('Effects to copy'));
  foot.append(nameInput, create);
  root.append(head, content, foot);
  host.append(root);

  const getChoice = (): EffectChoice | undefined => {
    switch (tab) {
      case 'templates':
        return template && { source: 'template', template: template.id, ...(template.category === 'layer' && systemOnly.checked ? { isSystemOnly: true } : {}) };
      case 'existing':
        return existing && { source: 'existing', effectKind: existing.kind, name: existing.name, isSharing: share.checked };
      case 'empty':
        return { source: 'empty' };
    }
  };

  const isTrailPicked = () => tab === 'templates' && !!template?.isTrail;

  const sample = () => {
    const choice = getChoice();

    create.disabled = !choice;
    if (choice) {
      post({ kind: 'sampleEffect', choice, token: ++token });
    }
  };

  const hide = () => {
    if (root.hidden) {
      return;
    }
    root.hidden = true;
    endSample();
    onShownChange(false);
  };

  const submit = () => {
    const choice = getChoice();

    if (!choice) {
      return;
    }

    const name = nameInput.value.trim();
    const isTrail = isTrailPicked();

    hide();
    if (isTrail) {
      moveNextEffect();
    }
    post({ kind: 'createEffect', choice, ...(isNameTyped && name ? { name } : {}) });
  };

  const pick = (button: HTMLElement) => {
    content.querySelectorAll('[aria-selected=true]').forEach((each) => each.setAttribute('aria-selected', 'false'));
    button.setAttribute('aria-selected', 'true');
    isNameTyped = false;
    sample();
  };

  const createPickable = (className: string, isPicked: boolean, onPick: () => void): HTMLButtonElement => {
    const button = element('button', undefined, className);

    button.type = 'button';
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', String(isPicked));
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-selected') !== 'true') {
        onPick();
        pick(button);
      }
    });
    button.addEventListener('dblclick', submit);
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && button.getAttribute('aria-selected') === 'true') {
        event.preventDefault();
        submit();
      }
    });
    return button;
  };

  const createCards = (label: string, shown: readonly EffectTemplate[]): HTMLElement => {
    const grid = element('div', undefined, 'gallery-cards');

    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-label', label);
    for (const each of shown) {
      const card = createPickable('gallery-card', template?.id === each.id, () => (template = each));

      card.dataset.template = each.id;
      card.append(element('span', each.label, 'gallery-card-label'), element('span', each.detail, 'gallery-card-detail'));
      grid.append(card);
    }
    return grid;
  };

  const listTemplates = () => {
    const wanted = search.value.trim().toLowerCase();
    const found = listEffectTemplates().filter(
      (each) => (!category.value || each.category === category.value) && `${each.label} ${each.detail}`.toLowerCase().includes(wanted),
    );
    const groups = listEffectCategories().flatMap(({ id, label }) => {
      const shown = found.filter((each) => each.category === id);

      return shown.length ? [element('div', label, 'add-heading'), createCards(label, shown)] : [];
    });

    cards.replaceChildren(...(groups.length ? groups : [element('div', l10n.t('No template matches {0}', search.value.trim()), 'gallery-note')]));
  };

  const createCheck = (box: HTMLInputElement, text: string, title: string): HTMLElement => {
    const label = element('label', undefined, 'gallery-check');

    label.title = title;
    label.append(box, ` ${text}`);
    return label;
  };

  const listExisting = () => {
    const wanted = filter.value.trim().toLowerCase();
    const found = state.effects.filter((each) => !wanted || each.name.toLowerCase().includes(wanted));
    const rows = found.slice(0, MAX_LISTED).map((each: CatalogueEffect) => {
      const isPicked = existing?.kind === each.kind && existing.name === each.name;
      const row = createPickable('gallery-row', isPicked, () => (existing = { kind: each.kind, name: each.name }));

      row.append(element('span', each.kind === 'fxList' ? '☰' : '✦', 'outline-icon'), element('span', each.name, 'outline-label'));
      return row;
    });
    const note =
      found.length > MAX_LISTED
        ? l10n.t('{0} effects; type to narrow them', found.length)
        : state.effects.length
          ? found.length
            ? ''
            : l10n.t('No effect matches {0}', filter.value.trim())
          : l10n.t('Reading the effects…');

    list.replaceChildren(...rows, ...(note ? [element('div', note, 'gallery-note')] : []));
  };

  const render = () => {
    for (const button of tabs.children) {
      button.setAttribute('aria-selected', String((button as HTMLElement).dataset.tab === tab));
    }
    create.textContent = tab === 'existing' ? l10n.t('Create copy') : l10n.t('Create');
    if (tab === 'templates') {
      const advanced = element('details', undefined, 'gallery-advanced');
      const light = element('button', l10n.t('Light object…'));

      light.type = 'button';
      light.title = l10n.t('An invisible object that casts a flickering point light, to place on a map; opens in the object editor and preview');
      light.addEventListener('click', () => {
        hide();
        post({ kind: 'createLightObject' });
      });
      advanced.open = systemOnly.checked;
      advanced.append(
        element('summary', l10n.t('Advanced')),
        createCheck(systemOnly, l10n.t('Particle system only'), l10n.t('Write a single layer as a particle system on its own, without an FX list around it')),
        light,
      );
      const bar = element('div', undefined, 'gallery-bar');

      bar.append(search, category);
      content.replaceChildren(bar, cards, advanced);
      listTemplates();
    } else if (tab === 'existing') {
      content.replaceChildren(
        filter,
        createCheck(share, l10n.t('Share systems instead'), l10n.t('The copy starts the same particle systems as the original; changing them changes both')),
        list,
      );
      listExisting();
    } else {
      content.replaceChildren(element('div', l10n.t('An FX list with no layers yet. Add them with + Layer.'), 'gallery-note'));
    }
  };

  const showTab = (next: Tab) => {
    tab = next;
    isNameTyped = false;
    token++;
    endSample();
    render();
    create.disabled = !getChoice();
    nameInput.value = '';
    if (getChoice()) {
      sample();
    }
    if (tab === 'existing') {
      if (!state.effects.length && !wantsEffects) {
        wantsEffects = true;
        post({ kind: 'listEffects' });
      }
      filter.focus();
    }
  };

  for (const [id, label] of [
    ['templates', l10n.t('Templates')],
    ['existing', l10n.t('Existing')],
    ['empty', l10n.t('Empty')],
  ] as const) {
    const button = element('button', label);

    button.type = 'button';
    button.dataset.tab = id;
    button.setAttribute('role', 'tab');
    button.addEventListener('click', () => showTab(id));
    tabs.append(button);
  }
  tabs.setAttribute('role', 'tablist');
  close.addEventListener('click', hide);
  create.addEventListener('click', submit);
  filter.addEventListener('input', listExisting);
  search.addEventListener('input', listTemplates);
  category.addEventListener('change', listTemplates);
  share.addEventListener('change', sample);
  systemOnly.addEventListener('change', sample);
  nameInput.addEventListener('input', () => (isNameTyped = !!nameInput.value.trim()));
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    }
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
  });
  on('effects', () => {
    if (!root.hidden && tab === 'existing') {
      listExisting();
    }
  });

  const place = () => (root.style.width = `${getWidth()}px`);

  window.addEventListener('resize', () => !root.hidden && place());

  return {
    open() {
      const wasHidden = root.hidden;

      root.hidden = false;
      if (wasHidden) {
        onShownChange(true);
        template = undefined;
        existing = undefined;
        filter.value = '';
        search.value = '';
        category.value = '';
        systemOnly.checked = false;
        share.checked = false;
      }
      place();
      showTab('templates');
      content.querySelector<HTMLElement>('.gallery-card')?.focus();
    },
    takeSample(asked: number, name: string, played: SampleEffect | undefined) {
      if (asked !== token || root.hidden) {
        return;
      }
      if (!isNameTyped) {
        nameInput.value = name;
      }
      if (played) {
        showSample(played, isTrailPicked());
      }
    },
  };
};
