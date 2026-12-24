import { getComponentName, getInstanceName, getLinkName } from './componentNames';
import { describeUses } from './describeUses';
import { byId, createButton } from './dom';
import { pathChain } from './focus';
import type { Instance } from './instance';
import { goBack, goToScope } from './navigation';
import { currentPlayer, render } from './stage';
import { movie, state } from './state';
import { getVsCodeApi } from '../shared/vscodeApi';
import { createSymbolUses } from './symbolUses';
import type { FromPage, PageMovie } from './protocol';
import { resolve } from './resolve';
import { l10n } from '../../core/l10n';

const vscode = getVsCodeApi<FromPage>();

const crumbs = byId('crumbs');
const banner = byId('banner');

let shownKey = '';

const crumb = (text: string, title: string, run: (() => void) | undefined): HTMLElement => {
  const element = document.createElement(run ? 'button' : 'span');

  element.className = 'crumb';
  element.textContent = text;
  element.title = title;
  if (run) {
    element.onclick = run;
  }
  return element;
};

const separator = () => {
  const element = document.createElement('span');

  element.className = 'muted';
  element.textContent = '▸';
  return element;
};

const scopeLabel = (instance: Instance): string => {
  const exported = getLinkName(instance.movie, instance.id);
  const notes = [
    exported && exported !== getInstanceName(instance) ? exported : undefined,
    instance.movie !== movie() ? instance.movie.name : undefined,
  ].filter(Boolean);

  return getInstanceName(instance) + (notes.length ? ` (${notes.join(' · ')})` : '');
};

const bannerFor = (source: PageMovie, id: number): HTMLElement[] => {
  const uses = describeUses(movie(), source, id);
  const name = getComponentName(source, id);
  const isImported = source !== movie();
  const isShared = uses.here > 1 || uses.movies.length > 0;
  const text = document.createElement('span');

  text.textContent = isImported
    ? l10n.t('{0} lives in {1}, so it is read-only here. {2}.', name, `${source.name}.apt`, uses.text)
    : isShared
      ? l10n.t('Changes inside {0} change every place it is used. {1}.', name, uses.text)
      : '';
  if (!text.textContent) {
    return [];
  }

  const parts: HTMLElement[] = [text];

  if (isImported) {
    parts.push(
      createButton(l10n.t('Edit in {0}', source.name), () =>
        vscode.postMessage({ kind: 'openMovie', name: source.name, character: id }),
      ),
    );
  }
  if (uses.here > 1 && state.entered) {
    const show = createButton(l10n.t('Show them'), () => {
      state.showUses = !state.showUses;
      shownKey = '';
      showContextBar();
      render();
    });

    show.setAttribute('aria-pressed', String(!!state.showUses));
    show.title = l10n.t('Outline every place on the stage that draws it');
    parts.push(show);
  }
  return parts;
};

export const showContextBar = (): void => {
  const scope = state.entered ? currentPlayer().find(state.entered) : undefined;
  const isAlone = state.selected !== 0;
  const chain = state.entered ? pathChain(state.entered).slice(1) : [];
  const steps = chain.map((path) => ({ path, instance: currentPlayer().find(path) }));
  const alone = isAlone && !scope ? resolve(movie(), state.selected) : undefined;
  const subject = scope ? { movie: scope.movie, id: scope.id } : alone && alone.movie !== movie() ? alone : undefined;
  const scopeUses = subject ? describeUses(movie(), subject.movie, subject.id).text : '';
  const key = [
    movie().name,
    state.selected,
    state.entered,
    !!state.showUses,
    scopeUses,
    ...steps.map((each) => each.instance && scopeLabel(each.instance)),
  ].join('\n');

  if (key === shownKey) {
    return;
  }
  shownKey = key;

  const trail: HTMLElement[] = [
    crumb(movie().name, l10n.t('The whole movie'), chain.length || isAlone ? () => (isAlone ? goBack() : goToScope('')) : undefined),
  ];

  if (isAlone) {
    trail.push(separator(), crumb(l10n.t('{0} alone', getComponentName(movie(), state.selected)), l10n.t('One component on its own, not as the movie places it'), undefined));
  }
  steps.forEach(({ path, instance }, index) => {
    const last = index === steps.length - 1;

    trail.push(
      separator(),
      crumb(instance ? scopeLabel(instance) : l10n.t('not on stage'), path, last ? undefined : () => goToScope(path)),
    );
  });
  if (chain.length || isAlone) {
    const out = createButton(l10n.t('Back (Esc)'), () => {
      state.inspected = state.entered;
      goBack();
    });

    out.className = 'crumb-back';
    trail.push(out);
  }
  crumbs.replaceChildren(...trail);

  const lines = subject ? bannerFor(subject.movie, subject.id) : [];
  const usedIn = subject ? createSymbolUses(subject.movie, subject.id) : undefined;

  if (usedIn && lines.length) {
    (usedIn as HTMLDetailsElement).open = false;
    lines.push(usedIn);
  }

  banner.hidden = !lines.length;
  banner.replaceChildren(...lines);
};

export const refreshContextBar = (): void => {
  shownKey = '';
  showContextBar();
};
