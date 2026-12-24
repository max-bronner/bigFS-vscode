import { canAddContent } from '../../game/objects/objectGraph';
import type { GraphFile, GraphNode, GraphPort, GraphSection } from '../../game/objects/objectGraph';
import type { BlockContentAction } from '../../game/objects/objectBlockEdits';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import { NODE_WIDTH } from '../../game/objects/objectGraphLayout';
import { describeNodeSummary } from '../../game/objects/nodeSummary';
import { readInspectedNode } from '../../game/objects/inspectedNode';
import type { InspectedField, InspectedSection } from '../../game/objects/inspectedNode';
import type { OverviewValue } from '../../game/objects/objectOverview';
import type { WriteTarget } from '../../game/objects/overviewEdits';
import { describeName } from '../../game/objects/objectFrames';
import { findModulePurpose } from '../../game/objects/modulePurposes';
import { l10n } from '../../core/l10n';
import { formatCount } from '../../core/messages';
import { createButton } from '../shared/createButton';
import { element } from '../shared/element';
import { keepFocusedField } from '../shared/keepFocusedField';
import { createEditableValue, keepOpenValueEditor } from './editableValue';
import { describeUnit } from './fieldControls';
import { createFamilyIcon, paintFamily } from './familyView';
import { followPointer } from '../shared/followPointer';
import { describeNamespace, getNamespaceFamily } from './namespaceStyle';
import { isLockedNode } from './nodeView';
import { EDIT_IN_MOD_LABEL } from './copyLabels';
import { VALUE_FIELD_SUFFIX } from './valueEditor';
import type { Plane } from '../shared/plane/plane';
import type { PageContext } from './pageState';
import type { GraphLayoutState } from './protocol';

export interface InspectorContext extends PageContext {
  plane: Plane;
  post(action: ObjectGraphAction, asked?: number): void;
  writeValue(value: OverviewValue, target: WriteTarget, text: string): void;
  notify(text: string): void;
  keepLayout(): void;
  openAddMenu(node: GraphNode, section?: GraphSection): void;
  confirmRemoveBlock(node: GraphNode, section?: GraphSection): void;
  offerCopy(node: GraphNode, reason?: string): void;
  openPalette(): void;
  showNodeInDetail(id: string): GraphNode | undefined;
  expand(port: GraphPort): void;
  preview(file: GraphFile): void;
}

const DEFAULT_WIDTH = 380;
const MIN_WIDTH = 280;
const MAX_SHARE = 0.7;
const RESIZE_STEP = 24;
const OPEN_SECTIONS = 6;

const toContentAction = (node: GraphNode, action: BlockContentAction): ObjectGraphAction =>
  node.kind === 'definition' ? { kind: 'field', node: node.id, action } : { kind: 'object', action };

const describeSection = (section: GraphSection) => [section.keyword, section.name].filter(Boolean).join(' ');

const describeFullPlace = (node: GraphNode): string => {
  const slot = node.moduleType ? [node.keyword, node.moduleTag].filter(Boolean).join(' ') : '';
  const wrapper = node.wrapper ? l10n.t('in {0}', [node.wrapper.keyword, node.wrapper.name].filter(Boolean).join(' ')) : '';
  const where = node.place && (node.kind === 'file' ? node.place.path : l10n.t('{0}, line {1}', node.place.path, node.place.line + 1));

  return [slot, wrapper, where].filter(Boolean).join(' · ');
};

export const bindSectionToggle = (
  details: Pick<HTMLDetailsElement, 'open' | 'ontoggle'>,
  id: string,
  isOpenByDefault: boolean,
  state: { layout: Pick<GraphLayoutState, 'sections'> },
  keepLayout: () => void,
) => {
  const isOpen = () => state.layout.sections[id] ?? isOpenByDefault;

  details.open = isOpen();
  details.ontoggle = () => {
    if (details.open !== isOpen()) {
      state.layout.sections = { ...state.layout.sections, [id]: details.open };
      keepLayout();
    }
  };
};

const createLink = (text: string, label: string, focusKey: string, onClick: () => void) => {
  const button = createButton(text, label, onClick);

  button.className = 'link';
  button.dataset.focus = focusKey;
  return button;
};

export const createInspector = ({
  state,
  elements: { viewport },
  vscode,
  plane,
  post,
  writeValue,
  notify,
  keepLayout,
  openAddMenu,
  confirmRemoveBlock,
  offerCopy,
  openPalette,
  showNodeInDetail,
  expand,
  preview,
}: InspectorContext) => {
  const panel = element('aside', undefined, 'inspector');
  const resize = element('div', undefined, 'inspector-resize');
  const content = element('div', undefined, 'inspector-content');
  let shown: string | undefined;
  let closedFor: string | undefined;
  let drawnFrom: readonly unknown[] = [];

  const listDrawnFrom = (node: GraphNode): readonly unknown[] => [node, state.sentFacts, state.fieldDescriptions.size, state.graph?.inputValues];

  const getWidth = () => Math.max(MIN_WIDTH, Math.min(state.viewState.inspectorWidth ?? DEFAULT_WIDTH, viewport.clientWidth * MAX_SHARE));

  const findNode = (id: string | undefined): GraphNode | undefined =>
    id === undefined ? undefined : (state.views.get(id)?.node ?? state.graph?.nodes.find((node) => node.id === id));

  const askDescriptions = (node: GraphNode) => {
    const contexts = new Set<string>();
    const visit = (sections: readonly GraphSection[]) => {
      for (const section of sections) {
        contexts.add(section.context);
        visit(section.sections);
      }
    };

    if (node.context) {
      contexts.add(node.context);
    }
    visit(node.sections);
    for (const context of contexts) {
      if (!state.fieldDescriptions.has(context)) {
        vscode.postMessage({ kind: 'fields', context });
      }
    }
  };

  const createPortLinks = (port: GraphPort) => {
    if (port.file) {
      return [createLink(l10n.t('Preview'), l10n.t('Open {0} in the preview', port.name), `inspect-preview:${port.id}`, () => preview(port.file!))];
    }
    if (port.target) {
      const target = port.target;

      return [createLink('→', l10n.t('Show {0} on the plane and inspect it', port.name), `inspect-go:${port.id}`, () => showNodeInDetail(target))];
    }
    return [createLink('+', l10n.t('Show {0} on the plane', port.name), `inspect-load:${port.id}`, () => expand(port))];
  };

  const createField = (node: GraphNode, { row, value, description }: InspectedField) => {
    const view = element('div', undefined, `row field${value.origin === 'inherited' ? ' inherited' : ''}`);
    const name = element('div', undefined, 'field-name');
    const cell = element('div', undefined, 'field-value');
    const isWritable = value.origin === 'inherited' || !node.place?.isReadOnly;
    const family = row.ports[0] && getNamespaceFamily(row.ports[0].namespaces[0] ?? '');

    view.dataset.line = String(row.line);
    const where = value.origin === 'inherited' ? l10n.t('{0}, line {1} of {2}', row.keyword, row.line + 1, value.owner) : l10n.t('{0}, line {1}', row.keyword, row.line + 1);

    name.title = description ? `${where}: ${description}` : where;
    name.append(element('span', row.isHeader ? l10n.t('Inherits from') : row.keyword, 'field-keyword'));
    if (description) {
      name.append(element('span', description, 'field-description'));
    }
    if (family) {
      const icon = element('span', undefined, 'field-family');

      icon.title = `${describeNamespace(row.ports[0].namespaces[0] ?? '')} (${family.name})`;
      icon.append(createFamilyIcon(family));
      paintFamily(icon, family);
      cell.append(icon);
    }
    if (row.isHeader) {
      cell.append(element('span', row.value.trim(), 'value-shown'));
    } else {
      cell.append(
        createEditableValue(
          value,
          { graph: state.graph!, focusKey: `inspect:${value.node}:${row.line}`, unit: row.input.kind === 'number' ? describeUnit(row.input.limits?.unit) : undefined },
          {
            write: (target, text) => writeValue(value, target, text),
            offerCopy: () =>
              isLockedNode(node) ? offerCopy(node, l10n.t('{0} cannot be changed here', row.keyword)) : notify(l10n.t('{0} is read-only', node.place?.path ?? node.title)),
          },
        ),
      );
    }
    cell.append(...row.ports.flatMap(createPortLinks));
    view.append(name, cell);
    if (isWritable && !row.isHeader && value.origin === 'own') {
      const remove = createButton('×', l10n.t('Remove {0}', row.keyword), () => post(toContentAction(node, { kind: 'removeField', line: row.line })));

      remove.className = 'remove';
      remove.dataset.focus = `inspect-remove:${row.line}`;
      view.append(remove);
    }
    return view;
  };

  const createNestedLink = (node: GraphNode, block: { id: string; nestedCount: number; includeCount: number; nestedLine?: number; line?: number }) => {
    const parts = [
      block.nestedCount && formatCount(block.nestedCount, l10n.t('nested block'), l10n.t('nested blocks')),
      block.includeCount && formatCount(block.includeCount, l10n.t('include'), l10n.t('includes')),
    ].filter(Boolean);

    return parts.length
      ? [
          createLink(l10n.t('{0}: open in text', parts.join(' · ')), l10n.t('Open what it holds in the text'), `inspect-nested:${block.id}`, () =>
            vscode.postMessage({ kind: 'reveal', node: node.id, line: block.nestedLine ?? block.line }),
          ),
        ]
      : [];
  };

  const createSection = (node: GraphNode, { section, fields, sections }: InspectedSection): HTMLElement => {
    const details = element('details', undefined, 'inspector-section');
    const summary = element('summary', undefined, 'section-header');
    const label = describeSection(section);
    const count = section.rows.length + section.sections.length;

    bindSectionToggle(details, section.id, section.isOpenByDefault || node.sections.length <= OPEN_SECTIONS, state, keepLayout);
    details.dataset.line = String(section.line);
    summary.dataset.focus = `inspect-section:${section.id}`;
    summary.append(element('span', label, 'section-label'), element('span', formatCount(count, l10n.t('line'), l10n.t('lines')), 'muted'));
    if (canAddContent(state.graph!, node, section)) {
      const add = createButton('＋', l10n.t('Add a field or block to {0}', label), () => openAddMenu(node, section));

      add.className = 'tool';
      add.dataset.focus = `addContent:${section.id}`;
      summary.append(add);
    }
    if (!node.place?.isReadOnly) {
      const remove = createButton('×', l10n.t('Remove {0}', label), () => confirmRemoveBlock(node, section));

      remove.className = 'tool remove';
      remove.dataset.focus = `remove:${section.id}`;
      summary.append(remove);
    }
    for (const button of summary.querySelectorAll('button')) {
      button.addEventListener('click', (event) => event.preventDefault());
    }
    details.append(summary, ...fields.map((field) => createField(node, field)), ...sections.map((inner) => createSection(node, inner)));
    details.append(...createNestedLink(node, section));
    if (!section.isClosed) {
      details.append(element('p', l10n.t('This block has no End: edit it in the text.'), 'warning'));
    }
    return details;
  };

  const createActions = (node: GraphNode): HTMLElement[] => {
    const actions = element('div', undefined, 'inspector-actions');
    const notes: HTMLElement[] = [];
    const inheritsFrom = node.kind === 'object' ? node.rows.find((row) => row.isHeader)?.value.trim().split(/\s+/)[0] : undefined;

    if (isLockedNode(node)) {
      const copy = createButton(EDIT_IN_MOD_LABEL, l10n.t('Write {0} into the mod, so it can be changed', node.title), () => offerCopy(node));

      copy.className = 'primary';
      copy.dataset.focus = `inspect-copy:${node.id}`;
      notes.push(element('p', l10n.t("🔒 In the game's files, which bigFS never changes."), 'inspector-note'));
      actions.append(copy);
    } else if (node.place?.isReadOnly) {
      notes.push(element('p', l10n.t('🔒 {0} is read-only, so nothing here can be changed.', node.place.path), 'inspector-note'));
    }
    if (inheritsFrom) {
      notes.push(element('p', l10n.t('Inherits from {0}: its own lines come first, then the fields it takes from its parents.', inheritsFrom), 'inspector-note'));
      actions.append(
        createLink(l10n.t('Show the effective definition'), l10n.t('Open {0} as the game builds it from {1}', node.title, inheritsFrom), 'inspect-effective', () =>
          vscode.postMessage({ kind: 'showEffective' }),
        ),
      );
    }
    if (node.kind === 'module' && node.place) {
      const line = node.wrapper?.line ?? node.place.line;
      const move = (direction: 'up' | 'down') => () => post({ kind: 'object', action: { kind: 'moveBlock', line, direction } });
      const isReadOnly = node.place.isReadOnly;

      for (const [text, label, key, onClick] of [
        [l10n.t('↑ Earlier'), l10n.t('Move {0} earlier in the object', node.title), 'up', move('up')],
        [l10n.t('↓ Later'), l10n.t('Move {0} later in the object', node.title), 'down', move('down')],
        [l10n.t('Remove block'), l10n.t('Remove {0} and its lines', node.title), 'remove', () => confirmRemoveBlock(node)],
      ] as const) {
        const button = createButton(text, label, onClick);

        button.dataset.focus = `${key === 'remove' ? 'remove' : `inspect-${key}`}:${node.id}`;
        button.disabled = isReadOnly;
        actions.append(button);
      }
    }
    if (canAddContent(state.graph!, node)) {
      const add = createButton(l10n.t('＋ Field or block…'), l10n.t('Add a field or block to {0}', node.title), () => openAddMenu(node));

      add.dataset.focus = `addContent:${node.id}`;
      actions.append(add);
    }
    if (node.kind === 'object' && !node.place?.isReadOnly) {
      const add = createButton(l10n.t('＋ Block…'), l10n.t('Add a block to {0} from the palette, each with what it does', node.title), openPalette);

      add.dataset.focus = 'inspect-palette';
      actions.append(add);
    }
    return [...notes, ...(actions.childElementCount ? [actions] : [])];
  };

  const createHeader = (node: GraphNode) => {
    const header = element('header', undefined, 'inspector-header');
    const top = element('div', undefined, 'inspector-title-line');
    const family = getNamespaceFamily(node.namespace ?? node.keyword);
    const icon = element('span', undefined, 'kind-icon');
    const close = createButton('×', l10n.t('Close the inspector (Escape)'), () => closeInspector());
    const place = element('div', undefined, 'inspector-place');
    const purpose = node.moduleType && (findModulePurpose(node.moduleType) ?? describeName(node.moduleType));
    const kind = node.kind === 'module' ? l10n.t('{0} block', node.keyword) : describeNamespace(node.namespace ?? node.keyword);
    const summary = describeNodeSummary(node, state.graph!, state.sentFacts);

    paintFamily(header, family);
    icon.title = `${kind} (${family.name})`;
    icon.append(createFamilyIcon(family));
    close.className = 'tool close';
    close.dataset.focus = 'inspect-close';
    top.append(icon, element('h2', node.title, 'inspector-title'), close);
    place.append(describeFullPlace(node));
    if (node.place && node.kind !== 'file') {
      place.append(' ', createLink(l10n.t('Show in text'), l10n.t('Show {0} in the text', node.title), 'inspect-reveal', () => vscode.postMessage({ kind: 'reveal', node: node.id })));
    }
    if (node.kind === 'file' && node.file) {
      const file = node.file;

      place.append(' ', createLink(l10n.t('Preview'), l10n.t('Open {0} in the preview', node.title), 'inspect-preview', () => preview(file)));
    }
    header.append(top, element('div', [kind, purpose && purpose !== summary ? purpose : ''].filter(Boolean).join(' · '), 'inspector-kind'), place);
    if (summary) {
      header.append(element('div', summary, 'inspector-summary'));
    }
    return header;
  };

  const render = (node: GraphNode) => {
    const reopenEditor = keepOpenValueEditor(panel);
    const restoreFocus = keepFocusedField(panel);
    const focused = document.activeElement instanceof HTMLElement && panel.contains(document.activeElement) ? document.activeElement.dataset.focus : undefined;
    const scroll = content.scrollTop;
    const inspected = readInspectedNode(node, state.graph!, state.sentFacts, (context) => state.fieldDescriptions.get(context));
    const body = element('div', undefined, 'inspector-fields');

    drawnFrom = listDrawnFrom(node);
    panel.dataset.node = node.id;
    panel.setAttribute('aria-label', l10n.t('Inspector: {0}', node.title));
    body.append(...inspected.fields.map((field) => createField(node, field)), ...inspected.sections.map((section) => createSection(node, section)));
    body.append(...createNestedLink(node, { ...node, line: node.place?.line }));
    if (!node.isClosed) {
      body.append(element('p', l10n.t('This block has no End: edit it in the text.'), 'warning'));
    }
    if (!inspected.fields.length && !inspected.sections.length && node.kind !== 'missing' && node.kind !== 'file') {
      body.append(element('p', l10n.t('Nothing written in it yet.'), 'muted'));
    }
    if (inspected.inherited.length) {
      const inherited = element('details', undefined, 'inspector-section inherited');
      const owners = [...new Set(inspected.inherited.map((field) => field.value.owner))];

      bindSectionToggle(inherited, `inherited:${node.id}`, true, state, keepLayout);
      inherited.append(
        element('summary', l10n.t('Inherited from {0}', owners.join(', ')), 'section-header'),
        ...inspected.inherited.map((field) => createField(node, field)),
      );
      body.append(inherited);
    }
    content.replaceChildren(createHeader(node), ...createActions(node), body);
    content.scrollTop = scroll;
    if (!reopenEditor() && !restoreFocus() && focused?.endsWith(VALUE_FIELD_SUFFIX)) {
      panel.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focused.slice(0, -VALUE_FIELD_SUFFIX.length))}"]`)?.focus({ preventScroll: true });
    }
    askDescriptions(node);
  };

  const keepNodeInSight = (id: string) => {
    const at = state.positions[id];

    if (!at) {
      return;
    }

    const right = plane.toViewport(at).x + NODE_WIDTH * plane.zoom;
    const clear = viewport.clientWidth - plane.getReservedRight();

    if (right > clear) {
      plane.panBy(-(right - clear + 24), 0);
    }
  };

  const applyWidth = () => {
    const width = getWidth();

    panel.style.width = `${width}px`;
    plane.reserveRight('inspector', panel.hidden ? 0 : width);
  };

  const hide = () => {
    if (panel.hidden && shown === undefined) {
      return;
    }

    const hadFocus = panel.contains(document.activeElement);

    panel.hidden = true;
    shown = undefined;
    drawnFrom = [];
    content.replaceChildren();
    applyWidth();
    if (hadFocus) {
      viewport.focus({ preventScroll: true });
    }
  };

  const follow = () => {
    const ids = [...state.selected];
    const id = ids.length === 1 && state.viewState.level === 'detail' ? ids[0] : undefined;
    const node = findNode(id);

    if (id !== closedFor) {
      closedFor = undefined;
    }
    if (!node || id === closedFor) {
      hide();
      return;
    }

    const isNew = shown !== id;
    const isSame = !isNew && listDrawnFrom(node).every((each, at) => each === drawnFrom[at]);

    shown = id;
    if (panel.hidden) {
      panel.hidden = false;
      applyWidth();
    }
    if (!isSame) {
      render(node);
    }
    if (isNew) {
      keepNodeInSight(node.id);
    }
  };

  const closeInspector = () => {
    const node = shown;
    const hadFocus = panel.contains(document.activeElement);

    closedFor = node;
    hide();
    if (hadFocus && node) {
      state.views.get(node)?.view.focus({ preventScroll: true });
    }
  };

  const open = (id: string) => {
    if (closedFor === id) {
      closedFor = undefined;
      follow();
    }
  };

  const revealField = (id: string, line?: number) => {
    open(id);
    if (line === undefined || shown !== id) {
      return;
    }

    const field = panel.querySelector<HTMLElement>(`.field[data-line="${line}"]`);

    for (let section = field?.closest('details'); section; section = section.parentElement?.closest('details') ?? null) {
      section.open = true;
    }
    field?.scrollIntoView({ block: 'center' });
    field?.querySelector<HTMLElement>('.value-shown')?.click();
  };

  const onResizeKey = (event: KeyboardEvent) => {
    const change = event.key === 'ArrowLeft' ? RESIZE_STEP : event.key === 'ArrowRight' ? -RESIZE_STEP : 0;

    if (change) {
      event.preventDefault();
      event.stopPropagation();
      setWidth(getWidth() + change);
    }
  };

  const setWidth = (width: number) => {
    state.viewState.inspectorWidth = Math.round(Math.max(MIN_WIDTH, Math.min(width, viewport.clientWidth * MAX_SHARE)));
    vscode.setState(state.viewState);
    applyWidth();
    resize.setAttribute('aria-valuenow', String(state.viewState.inspectorWidth));
  };

  panel.hidden = true;
  panel.setAttribute('role', 'complementary');
  resize.tabIndex = 0;
  resize.title = l10n.t('Drag to make the inspector wider or narrower; ← and → do it from the keyboard');
  resize.setAttribute('role', 'separator');
  resize.setAttribute('aria-orientation', 'vertical');
  resize.setAttribute('aria-label', l10n.t('Inspector width'));
  resize.addEventListener('keydown', onResizeKey);
  resize.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();

    const start = { x: event.clientX, width: getWidth() };

    resize.classList.add('dragging');
    followPointer(
      (moved) => setWidth(start.width + start.x - moved.clientX),
      () => resize.classList.remove('dragging'),
    );
  });
  panel.append(resize, content);
  for (const type of ['pointerdown', 'wheel', 'contextmenu', 'dblclick'] as const) {
    panel.addEventListener(type, (event) => event.stopPropagation());
  }
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !state.menu && !state.picker) {
      event.preventDefault();
      event.stopPropagation();
      closeInspector();
    }
  });

  return { element: panel, follow, open, revealField, close: closeInspector, applyWidth, isOpen: () => !panel.hidden };
};
