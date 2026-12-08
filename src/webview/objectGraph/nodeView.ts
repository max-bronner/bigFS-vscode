import type { GraphFile, GraphNode, GraphPort, ObjectGraph } from '../../game/objects/objectGraph';
import { INPUT_PORT_TOP, NODE_WIDTH, SUMMARY_HEIGHT, hasValueRows, splitTitle } from '../../game/objects/objectGraphLayout';
import type { MeasuredRow, NodeMeasure } from '../../game/objects/objectGraphLayout';
import type { OverviewFacts } from '../../game/objects/objectFacts';
import { l10n } from '../../core/l10n';
import { formatCount } from '../../core/messages';
import { createButton } from '../shared/createButton';
import { element } from '../shared/element';
import { describeNamespace, getNamespaceFamily } from './namespaceStyle';
import { createFamilyIcon, paintFamily } from './familyView';
import { createHiddenRow, createLabelRow, createValueRow } from './valueRows';
import type { ValueRowHandlers } from './valueRows';

export interface NodeViewHandlers extends ValueRowHandlers {
  toggleExtended(node: GraphNode): void;
  toggleCollapsed(node: GraphNode): void;
  expand(port: GraphPort): void;
  pick(port: GraphPort): void;
  unwire(port: GraphPort): void;
  startWireDrag(port: GraphPort, event: PointerEvent): void;
  startNodeDrag(node: GraphNode, event: PointerEvent): void;
  offerCopy(node: GraphNode, reason?: string): void;
  preview(file: GraphFile): void;
  zoomTo(node: GraphNode): void;
}

export interface NodeText {
  summary: string;
  portLabels: Record<string, string>;
  inputValues: ObjectGraph['inputValues'];
}

export const isLockedNode = (node: GraphNode): boolean =>
  (node.kind === 'definition' || node.kind === 'object' || node.kind === 'module') && Boolean(node.place?.isReadOnly);

export const describePlace = (node: GraphNode): string => {
  const { place } = node;

  if (node.kind === 'missing') {
    return node.file ? l10n.t('No {0} in any archive or folder', node.file.candidates[0]) : l10n.t('No {0} of this name is defined', node.namespace);
  }
  if (!place) {
    return '';
  }

  const file = place.path.split(/[\\/]/).pop() ?? place.path;

  return node.kind === 'file' ? file : `${file}:${place.line + 1}`;
};

export const describePort = (port: GraphPort, canCopy = false): string => {
  const kinds = port.namespaces.join(l10n.t(' or '));

  if (port.locked) {
    return canCopy
      ? l10n.t("{0}, {1}: in the game's files, which bigFS never changes. Click to edit it in your mod", port.name, kinds)
      : `${port.name}, ${kinds}: ${port.locked}`;
  }
  return l10n.t('{0}, {1}: drag to another {1} to rewire, Enter to pick a name, Delete to remove', port.name, kinds);
};

export const listPortLabels = (node: GraphNode, facts: Pick<OverviewFacts, 'buttons'>): Record<string, string> => {
  if (node.namespace?.toLowerCase() !== 'commandset') {
    return {};
  }

  const texts = new Map(facts.buttons.filter((button) => button.text).map((button) => [button.name.toLowerCase(), button.text!]));

  return Object.fromEntries(
    node.rows.flatMap((row) => row.ports.flatMap((port) => (texts.has(port.name.toLowerCase()) ? [[port.id, texts.get(port.name.toLowerCase())!]] : []))),
  );
};

const createTitle = (title: string) => {
  const text = element('span', undefined, 'title');

  splitTitle(title).forEach((part, at) => {
    if (at) {
      text.append(element('wbr'));
    }
    text.append(part);
  });
  return text;
};

const createExpand = (port: GraphPort, top: number, handlers: NodeViewHandlers) => {
  const expand = createButton('+', l10n.t('Show {0} on the plane', port.name), () => handlers.expand(port));

  expand.className = 'expand';
  expand.tabIndex = -1;
  expand.dataset.focus = `expand:${port.id}`;
  expand.style.top = `${top}px`;
  return expand;
};

const createPortRow = (node: GraphNode, measured: MeasuredRow, label: string | undefined, handlers: NodeViewHandlers): HTMLElement[] => {
  const port = measured.port!;
  const row = measured.row!;
  const namespace = port.namespaces[0] ?? '';
  const family = getNamespaceFamily(namespace);
  const view = element('div', undefined, 'row port-row');
  const badge = element('button', undefined, port.file ? 'port out file' : 'port out');
  const kind = `${describeNamespace(namespace)} (${family.name})`;

  view.style.top = `${measured.top}px`;
  view.dataset.line = String(row.line);
  view.append(element('span', row.isHeader ? l10n.t('inherits') : row.keyword, 'keyword'));
  badge.type = 'button';
  badge.tabIndex = -1;
  badge.dataset.port = port.id;
  badge.dataset.focus = `port:${port.id}`;
  paintFamily(badge, family);
  badge.append(createFamilyIcon(family), element('span', label ?? port.name, 'port-name'), element('span', undefined, 'dot'));
  if (port.file) {
    badge.title = l10n.t('{0}: {1}, the file the game loads. Click to preview it', port.name, kind);
    badge.onclick = () => handlers.preview(port.file!);
  } else {
    const described = describePort(port, isLockedNode(node));

    badge.title = `${label ? `${label}: ` : ''}${described}\n${kind}`;
    badge.setAttribute('aria-label', `${row.keyword}, ${label ? `${label}, ` : ''}${described}`);
    badge.onpointerdown = (event) => {
      if (event.button === 0) {
        handlers.startWireDrag(port, event);
      }
    };
    badge.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        handlers.pick(port);
      } else if (event.key === 'Delete') {
        event.preventDefault();
        event.stopPropagation();
        handlers.unwire(port);
      }
    };
  }
  badge.classList.toggle('locked', Boolean(port.locked));
  view.append(badge);
  return port.target ? [view] : [view, createExpand(port, measured.top, handlers)];
};

const createSectionRow = (measured: MeasuredRow) => {
  const section = measured.section!;
  const count = measured.portCount ?? 0;
  const sections = measured.sectionCount ?? 1;
  const view = element('div', undefined, 'row port-row section-row');
  const conditions = section.rows.find((row) => /^conditions?$/i.test(row.keyword))?.value.trim();
  const label = sections > 1 ? `${section.keyword} ×${sections}` : [section.keyword, section.name || conditions].filter(Boolean).join(' ');
  const dot = element('span', undefined, 'port anchor-port');

  view.style.top = `${measured.top}px`;
  view.dataset.line = String(section.line);
  view.title =
    count === 1
      ? l10n.t('{0}: the wires of its name leave from here; select the node to see each', label)
      : l10n.t('{0}: the wires of its {1} names leave from here; select the node to see each', label, count);
  dot.setAttribute('aria-hidden', 'true');
  view.append(element('span', label, 'keyword'), element('span', formatCount(count, l10n.t('name'), l10n.t('names')), 'muted'), dot);
  return view;
};

const createSlotRow = (measured: MeasuredRow) => {
  const slot = measured.slot!;
  const view = element('div', undefined, 'row slot');
  const dot = element('span', undefined, 'port slot-port');

  view.style.top = `${measured.top}px`;
  dot.dataset.port = slot.id;
  dot.setAttribute('aria-hidden', 'true');
  view.append(element('span', slot.keyword, 'keyword'), element('span', formatCount(slot.count, l10n.t('block'), l10n.t('blocks')), 'muted'), dot);
  return view;
};

const createHeader = (node: GraphNode, measure: NodeMeasure, isCollapsed: boolean, handlers: NodeViewHandlers) => {
  const header = element('div', undefined, 'header');
  const top = element('div', undefined, 'title-line');
  const family = getNamespaceFamily(node.namespace ?? node.keyword);
  const icon = element('span', undefined, 'kind-icon');
  const kind =
    node.kind === 'module'
      ? l10n.t('{0} block', node.keyword)
      : node.kind === 'missing'
        ? l10n.t('Missing {0}', describeNamespace(node.namespace ?? ''))
        : describeNamespace(node.namespace ?? node.keyword);
  const toggle = createButton(isCollapsed ? '▸' : '▾', isCollapsed ? l10n.t('Show the ports of {0}', node.title) : l10n.t('Fold {0}', node.title), () =>
    handlers.toggleCollapsed(node),
  );

  icon.title = `${kind} (${family.name})`;
  icon.append(createFamilyIcon(family));
  top.append(icon, createTitle(node.title));
  if (isLockedNode(node)) {
    const lock = createButton(
      '🔒',
      l10n.t("In the game's files, which bigFS never changes. Click to edit it in your mod"),
      () => handlers.offerCopy(node),
    );

    lock.className = 'tool lock';
    lock.tabIndex = -1;
    lock.dataset.focus = `copy:${node.id}`;
    top.append(lock);
  }
  if (node.kind === 'module') {
    const order = element('span', `#${node.order}`, 'order');

    order.title = l10n.t('Block {0} of the object, the order the file runs them in', node.order);
    top.append(order);
  }
  toggle.className = 'tool toggle';
  toggle.tabIndex = -1;
  toggle.dataset.focus = `toggle:${node.id}`;
  if (hasValueRows(node)) {
    const extend = createButton(
      '≡',
      measure.isExtended ? l10n.t('Show {0} compact, without its values', node.title) : l10n.t('Extend {0}: list its values to change in place', node.title),
      () => handlers.toggleExtended(node),
    );

    extend.className = 'tool extend';
    extend.tabIndex = -1;
    extend.dataset.focus = `extend:${node.id}`;
    extend.setAttribute('aria-pressed', String(measure.isExtended));
    top.append(extend);
  }
  top.append(toggle);
  header.style.height = `${measure.headerHeight}px`;
  header.append(top, element('div', describePlace(node), 'place'));
  header.onpointerdown = (event) => {
    if (event.button === 0 && !(event.target as HTMLElement).closest('button')) {
      handlers.startNodeDrag(node, event);
    }
  };
  return header;
};

const stepItem = (key: string, at: number, count: number): number | undefined => {
  switch (key) {
    case 'ArrowDown':
    case 'ArrowRight':
      return (at + 1) % count;
    case 'ArrowUp':
    case 'ArrowLeft':
      return (at - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
};

const onNodeKey = (view: HTMLElement) => (event: KeyboardEvent) => {
  const items = [...view.querySelectorAll<HTMLElement>('button:not(:disabled)')];

  if (event.target === view) {
    if (event.key === 'Enter' && items.length) {
      event.preventDefault();
      event.stopPropagation();
      items[0].focus();
    }
    return;
  }

  const next = stepItem(event.key, items.indexOf(event.target as HTMLElement), items.length);

  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    view.focus();
  } else if (next !== undefined && items.includes(event.target as HTMLElement)) {
    event.preventDefault();
    event.stopPropagation();
    items[next].focus();
  }
};

export const createNodeView = (node: GraphNode, measure: NodeMeasure, isCollapsed: boolean, text: NodeText, handlers: NodeViewHandlers): HTMLElement => {
  const view = element('div', undefined, node.isPinned ? `node ${node.kind} pinned` : `node ${node.kind}`);
  const input = element('span', undefined, 'port in');
  const summary = element('div', text.summary, 'summary');

  view.dataset.node = node.id;
  view.dataset.focus = `node:${node.id}`;
  view.tabIndex = 0;
  view.style.width = `${NODE_WIDTH}px`;
  view.style.height = `${measure.height}px`;
  paintFamily(view, getNamespaceFamily(node.namespace ?? node.keyword));
  view.setAttribute('role', 'group');
  view.setAttribute(
    'aria-label',
    isLockedNode(node)
      ? l10n.t('{0} {1}, game file, {2}. {3}. Enter reaches its ports', node.kind === 'module' ? l10n.t('Block {0}', node.order) : (node.namespace ?? ''), node.title, describePlace(node), text.summary)
      : l10n.t('{0} {1}, {2}. {3}. Enter reaches its ports', node.kind === 'module' ? l10n.t('Block {0}', node.order) : (node.namespace ?? ''), node.title, describePlace(node), text.summary),
  );
  input.style.top = `${INPUT_PORT_TOP - 6}px`;
  input.setAttribute('aria-hidden', 'true');
  summary.style.top = `${measure.headerHeight}px`;
  summary.style.height = `${SUMMARY_HEIGHT}px`;
  summary.title = text.summary;
  view.append(input, createHeader(node, measure, isCollapsed, handlers), summary);
  for (const measured of measure.rows) {
    if (measured.port) {
      view.append(...createPortRow(node, measured, text.portLabels[measured.port.id], handlers));
    } else if (measured.section) {
      view.append(createSectionRow(measured));
    } else if (measured.slot) {
      view.append(createSlotRow(measured));
    } else if (measured.value) {
      view.append(createValueRow(node, measured, text.inputValues, handlers));
    } else if (measured.label) {
      view.append(createLabelRow(measured));
    } else if (measured.hiddenCount) {
      view.append(createHiddenRow(node, measured, handlers));
    }
  }
  view.addEventListener('keydown', onNodeKey(view));
  view.addEventListener('dblclick', (event) => {
    if (!(event.target as HTMLElement).closest('button')) {
      handlers.zoomTo(node);
    }
  });
  return view;
};
