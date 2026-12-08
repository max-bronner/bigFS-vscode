import type { ObjectConcept } from '../../game/objects/objectConcepts';
import type { ObjectGraph } from '../../game/objects/objectGraph';
import { describeLineage } from '../../game/objects/objectOverview';
import type { OverviewCard, OverviewLine, OverviewLink, OverviewPart, OverviewValue } from '../../game/objects/objectOverview';
import type { WriteTarget } from '../../game/objects/overviewEdits';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { LONG_VALUE, createEditableValue } from './editableValue';

export interface OverviewHandlers {
  open(concept: ObjectConcept): void;
  showNode(node: string, line?: number): void;
  reveal(node: string): void;
  write(value: OverviewValue, target: WriteTarget, text: string): void;
  offerCopy(value: OverviewValue): void;
  addAbility(): void;
  add(concept: ObjectConcept): void;
  canAdd(concept: ObjectConcept): boolean;
}

const isJoiner = (text: string) => /^[\s,·→;]*(and)?[\s,·→;]*$/.test(text);

const splitRuns = (parts: readonly OverviewPart[]): OverviewPart[][] => {
  const runs: OverviewPart[][] = [[]];

  for (const part of parts) {
    runs[runs.length - 1].push(part);
    if ('text' in part && isJoiner(part.text) && /\S/.test(part.text)) {
      runs.push([]);
    }
  }
  return runs.filter((run) => run.length);
};

const createLink = (text: string, link: OverviewLink, handlers: OverviewHandlers, className: string, title?: string) => {
  const button = element('button', text, `overview-link ${className}`);

  button.type = 'button';
  button.title = [title, l10n.t('Show in Detail')].filter(Boolean).join('\n');
  button.dataset.focus = `overview:link:${link.node}:${link.line ?? ''}:${text}`;
  button.onclick = () => handlers.showNode(link.node, link.line);
  return button;
};

const createLine = (line: OverviewLine, graph: ObjectGraph, handlers: OverviewHandlers) => {
  const row = element('div', undefined, 'overview-line');
  const body = element('span', undefined, 'overview-body');
  let isLinked = false;

  if (line.label) {
    const label = line.link ? createLink(line.label, line.link, handlers, 'overview-label', line.labelTitle) : element('span', line.label, 'overview-label');

    if (line.labelTitle && !line.link) {
      label.title = line.labelTitle;
    }
    row.append(label);
    isLinked = true;
  }
  for (const parts of splitRuns(line.parts)) {
    const words = parts.reduce((sum, part) => sum + ('text' in part ? part.text.length : 0), 0);
    const run = element('span', undefined, words > LONG_VALUE ? 'overview-run overview-long' : 'overview-run');

    for (const part of parts) {
      if ('text' in part) {
        const isLink: boolean = !isLinked && line.link !== undefined && !isJoiner(part.text);

        if (isLink) {
          const [, before, words, after] = /^(\s*)(.*?)(\s*)$/s.exec(part.text)!;

          run.append(
            ...[before, createLink(words, line.link!, handlers, 'overview-text', part.title), after].flatMap((each) =>
              typeof each !== 'string' ? [each] : each ? [element('span', each, 'overview-text')] : [],
            ),
          );
        } else {
          const text = element('span', part.text, 'overview-text');

          if (part.title) {
            text.title = part.title;
          }
          run.append(text);
        }
        isLinked ||= isLink;
      } else {
        const { value, unit } = part;

        run.append(
          createEditableValue(
            value,
            { unit, graph, focusKey: `overview:${value.node}:${value.line}` },
            { write: (target, text) => handlers.write(value, target, text), offerCopy: () => handlers.offerCopy(value) },
          ),
        );
      }
    }
    body.append(run, ' ');
  }
  row.append(body);
  return row;
};

const createLineage = (graph: ObjectGraph, handlers: OverviewHandlers): HTMLElement[] => {
  const lineage = describeLineage(graph);

  if (!lineage) {
    return [];
  }

  const head = element('div', undefined, 'overview-lineage');
  const { overrides, parentNode } = lineage;

  head.append(
    element(
      'span',
      overrides === 1
        ? l10n.t('{0} of {1} · overrides 1 field', lineage.keyword, lineage.parent)
        : l10n.t('{0} of {1} · overrides {2} fields', lineage.keyword, lineage.parent, overrides),
    ),
  );
  if (parentNode) {
    const open = element('button', l10n.t('open parent'), 'overview-open');

    open.type = 'button';
    open.title = l10n.t("Show {0}'s definition in the text", lineage.parent);
    open.dataset.focus = 'overview:parent';
    open.onclick = () => handlers.reveal(parentNode);
    head.append(open);
  }
  return [head];
};

export const createOverview = (cards: readonly OverviewCard[], graph: ObjectGraph, handlers: OverviewHandlers): HTMLElement => {
  const page = element('div', undefined, 'overview-page');
  const grid = element('div', undefined, 'overview');

  grid.setAttribute('role', 'list');
  for (const card of cards) {
    const view = element('section', undefined, `overview-card concept-${card.key}`);
    const header = element('header', undefined, 'overview-header');
    const heading = element('span', undefined, 'overview-heading');

    view.setAttribute('role', 'listitem');
    view.setAttribute('aria-label', card.label);
    heading.append(element('span', card.label, 'overview-title'));
    if (card.tag) {
      heading.append(element('span', card.tag, 'overview-tag'));
    }
    header.append(heading);
    if (card.concept === 'abilities') {
      const add = element('button', l10n.t('＋ Add an ability'), 'overview-open');

      add.type = 'button';
      add.title = l10n.t('Add a new ability: a button in the palantir and the power it casts. You name it next and give it an effect afterwards.');
      add.dataset.focus = 'overview:add-ability';
      add.onclick = handlers.addAbility;
      header.append(add);
    }
    if (card.isEmpty && card.concept && card.concept !== 'abilities' && handlers.canAdd(card.concept)) {
      const concept = card.concept;
      const add = element('button', l10n.t('＋ Add…'), 'overview-open');

      add.type = 'button';
      add.title = l10n.t('Pick a block to add from those listed under {0}, each with what it does', card.label);
      add.dataset.focus = `overview:add:${concept}`;
      add.onclick = () => handlers.add(concept);
      header.append(add);
    }
    if (card.concept && card.nodeCount) {
      const concept = card.concept;
      const open = element('button', card.nodeCount === 1 ? l10n.t('Show in Detail · 1 node') : l10n.t('Show in Detail · {0} nodes', card.nodeCount), 'overview-open');

      open.type = 'button';
      open.title =
        card.nodeCount === 1
          ? l10n.t('Show the 1 {0} node in Detail', card.label.toLowerCase())
          : l10n.t('Show the {0} {1} nodes in Detail', card.nodeCount, card.label.toLowerCase());
      open.dataset.focus = `overview:open:${concept}`;
      open.onclick = () => handlers.open(concept);
      header.append(open);
    }
    view.append(header, ...card.lines.map((line) => createLine(line, graph, handlers)));
    view.classList.toggle('overview-empty', Boolean(card.isEmpty));
    grid.append(view);
  }
  page.append(...createLineage(graph, handlers), grid);
  return page;
};
