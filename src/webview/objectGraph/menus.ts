import { canAddContent, listAddableFields, listNodeSections } from '../../game/objects/objectGraph';
import { MODULE_SLOTS } from '../../game/objects/objectBlocks';
import type { GraphNode, GraphSection, ObjectGraph } from '../../game/objects/objectGraph';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import { HEADER_HEIGHT, NODE_WIDTH } from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import { OBJECT_CONCEPTS } from '../../game/objects/objectConcepts';
import type { ObjectConcept } from '../../game/objects/objectConcepts';
import { describeName } from '../../game/objects/objectFrames';
import { findModulePurpose } from '../../game/objects/modulePurposes';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { createButton } from '../shared/createButton';
import { createPalette } from './palette';
import type { PaletteEntry } from './palette';
import { listPaletteBlocks, listPaletteDefinitions, listPaletteFields } from './paletteBlocks';
import { createFieldMenu } from './fieldMenu';
import { createGraphKey } from './graphKey';
import { openPopover, placePopover, placePopoverBeside } from './popover';
import type { Popover, PopoverPlace, PopoverRect, PopoverSize } from './popover';
import { listEditInModChoices } from './editInModChoices';
import type { FromObjectGraphPage } from './protocol';
import type { Plane } from './plane';
import type { PageContext, ViewState } from './pageState';

export const KEY_FOCUS = 'key';

export const VIEW_FOCUS = 'view';

export interface MenusContext extends PageContext {
  plane: Plane;
  post(action: ObjectGraphAction, asked?: number): void;
  postRecipe(recipe: 'ability' | 'upgrade', words: string): void;
  postRequest(message: FromObjectGraphPage, words: string): void;
  notify(text: string): void;
  setAwaitingDrawing(isAwaiting: boolean): void;
  fitReadable(): void;
  resetLayout(): void;
  setAllExtended(isExtended: boolean): void;
  chooseView(change: Partial<ViewState>): void;
  redrawSent(): void;
  applyMinimapChoice(): void;
}

interface MenuRoom {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MenuOptions {
  opener?: string;
  section?: GraphSection;
  place(size: PopoverSize, room: MenuRoom): PopoverPlace;
  focus?: HTMLElement;
  keepOpenOn?: readonly Element[];
}

const describeRemovedBlock = (node: GraphNode) => {
  const type = node.moduleType ?? node.title;

  return l10n.t('"{0}" ({1}, block {2})', findModulePurpose(type) ?? describeName(type), type, node.order);
};

export const createMenus = ({
  state,
  elements: { root, toolbar, viewport },
  vscode,
  plane,
  post,
  postRecipe,
  postRequest,
  notify,
  setAwaitingDrawing,
  fitReadable,
  resetLayout,
  setAllExtended,
  chooseView,
  redrawSent,
  applyMinimapChoice,
}: MenusContext) => {
  let menuPopover: Popover | undefined;
  let menuReturn: Element | null = null;
  let menuNode: { id: string; line: number | undefined; section?: { id: string; line: number } } | undefined;
  let menuOpener: string | undefined;

  const closeMenu = () => {
    menuPopover?.close();
    menuPopover = undefined;
    state.menu = undefined;
    menuNode = undefined;
    menuOpener = undefined;
    menuReturn = null;
    state.describeFieldsOf = undefined;
    state.usesButton = undefined;
    for (const key of [KEY_FOCUS, VIEW_FOCUS]) {
      root.querySelector(`[data-focus="${key}"]`)?.setAttribute('aria-expanded', 'false');
    }
  };

  const getFallbackFocus = (): HTMLElement | null =>
    state.viewState.level === 'overview' ? root.querySelector<HTMLElement>('[data-focus="palette"]') : viewport;

  const canRefocus = (target: Element | null | undefined): target is HTMLElement =>
    target instanceof HTMLElement && target.isConnected && target.getClientRects().length > 0;

  const dismissMenu = () => {
    const opener = menuOpener ? root.querySelector(`[data-focus="${CSS.escape(menuOpener)}"]`) : null;
    const before = menuReturn;

    closeMenu();
    (canRefocus(opener) ? opener : canRefocus(before) ? before : getFallbackFocus())?.focus({ preventScroll: true });
  };

  const getMenuHost = (): HTMLElement => (state.viewState.level === 'overview' ? root : viewport);

  const getMenuRoom = (host: HTMLElement): MenuRoom => {
    const top = host === root ? toolbar.offsetHeight : 0;

    return { left: 0, top, width: host.clientWidth, height: host.clientHeight - top };
  };

  const showMenu = (box: HTMLElement, node: GraphNode, { opener, section, place, focus, keepOpenOn }: MenuOptions) => {
    const host = getMenuHost();
    const before = document.activeElement;

    menuPopover = openPopover(box, {
      host,
      place: (size) => place(size, getMenuRoom(host)),
      focus,
      keepOpenOn,
      onDismiss: (isEscape) => (isEscape ? dismissMenu() : closeMenu()),
    });
    state.menu = box;
    menuNode = { id: node.id, line: node.place?.line, section: section && { id: section.id, line: section.line } };
    menuOpener = (before instanceof HTMLElement && before.closest('.inspector') && before.dataset.focus) || opener;
    menuReturn = before;
  };

  const getOpenerRect = (node: GraphNode): PopoverRect => {
    const active = document.activeElement;

    if (active instanceof HTMLElement && active.closest('.inspector')) {
      const box = active.getBoundingClientRect();
      const host = viewport.getBoundingClientRect();

      return { left: box.left - host.left, top: box.top - host.top, width: box.width, height: box.height };
    }
    return getNodeRect(node);
  };

  const getUnderOpener = (node: GraphNode): Point => {
    const active = document.activeElement;

    if (active instanceof HTMLElement && active.closest('.inspector')) {
      const rect = getOpenerRect(node);

      return { x: rect.left, y: rect.top + rect.height };
    }
    return getUnderHeader(node);
  };

  const hasMenuNodeMoved = (next: ObjectGraph) => {
    const node = menuNode && next.nodes.find((each) => each.id === menuNode!.id);
    const section = menuNode?.section && node && listNodeSections(node).find((each) => each.id === menuNode!.section!.id);

    return (
      menuNode !== undefined &&
      (node?.place?.line !== menuNode.line || (menuNode.section !== undefined && section?.line !== menuNode.section.line))
    );
  };

  const getNodeRect = (node: GraphNode) => {
    const at = plane.toViewport(state.positions[node.id] ?? { x: 0, y: 0 });

    return {
      left: at.x,
      top: at.y,
      width: NODE_WIDTH * plane.zoom,
      height: (state.views.get(node.id)?.measure.height ?? HEADER_HEIGHT) * plane.zoom,
    };
  };

  const getUnderHeader = (node: GraphNode): Point => {
    const rect = getNodeRect(node);

    return { x: rect.left, y: rect.top + HEADER_HEIGHT * plane.zoom };
  };

  const openAddMenu = (node: GraphNode, section?: GraphSection) => {
    closeMenu();
    state.picker?.close();

    const target = section ?? node;
    const title = section ? [section.keyword, section.name].filter(Boolean).join(' ') : node.title;
    const asked = state.revision;
    const block = section?.line ?? node.place!.line;
    const { box, search, describe } = createFieldMenu({
      title,
      id: target.id,
      fields: listAddableFields(state.graph!, target),
      blocks: target.addableBlocks,
      add: ({ keyword, value, isBlock }) => {
        const action = isBlock
          ? { kind: 'addNestedBlock' as const, block, keyword, value: value.trim() || undefined }
          : { kind: 'addField' as const, block, keyword, value };

        dismissMenu();
        post(node.kind === 'definition' ? { kind: 'field', node: node.id, action } : { kind: 'object', action }, asked);
      },
    });

    const anchor = getOpenerRect(node);

    showMenu(box, node, {
      opener: `addContent:${target.id}`,
      section,
      place: (size, room) => placePopoverBeside(size, anchor, room),
      focus: search,
    });

    if (target.context && state.fieldDescriptions.has(target.context)) {
      describe(state.fieldDescriptions.get(target.context)!);
    } else if (target.context) {
      state.describeFieldsOf = { context: target.context, describe };
      vscode.postMessage({ kind: 'fields', context: target.context });
    }
  };

  const openAddMenuFor = (node: GraphNode, field: string) => {
    openAddMenu(node);

    const search = state.menu?.querySelector<HTMLInputElement>('input');

    if (search) {
      search.value = field;
      search.dispatchEvent(new Event('input'));
    }
  };

  const openPalette = (concept?: ObjectConcept) => {
    const graph = state.graph;

    if (!graph) {
      return;
    }
    closeMenu();
    state.picker?.close();

    const object = graph.nodes[0];
    const node = state.views.get([...state.selected][0] ?? '')?.node ?? object;
    const conceptLabel = OBJECT_CONCEPTS.find((each) => each.concept === concept)?.label;
    const slots = MODULE_SLOTS.map((slot) => slot.toLowerCase());
    const entries: PaletteEntry[] = [
      ...(!concept || concept === 'abilities'
        ? [
            {
              group: l10n.t('Recipes'),
              badge: l10n.t('Recipe'),
              label: l10n.t('Add an ability'),
              detail: l10n.t('Adds a button that casts a new power: pick an effect, or give it one'),
              run: () => postRecipe('ability', l10n.t('Adding an ability…')),
            },
          ]
        : []),
      ...(!concept || concept === 'upgrades'
        ? [
            {
              group: l10n.t('Recipes'),
              badge: l10n.t('Recipe'),
              label: l10n.t('Add an upgrade'),
              detail: l10n.t('Adds an upgrade, a button that buys it and a module of {0} reacting to it', graph.name),
              run: () => postRecipe('upgrade', l10n.t('Adding an upgrade…')),
            },
          ]
        : []),
      ...(!concept
        ? listPaletteDefinitions(state.definitionKinds ?? []).map(({ keyword, family, description }) => ({
            group: l10n.t('New definition: {0}', family.name),
            label: keyword,
            detail: description,
            run: () => postRequest({ kind: 'create', revision: state.revision, keyword }, l10n.t('Adding a new {0}…', keyword)),
          }))
        : []),
      ...listPaletteBlocks(graph, concept).map(({ slot, type, concept: blockConcept }) => {
        const purpose = findModulePurpose(type);

        return {
          group: OBJECT_CONCEPTS.find((each) => each.concept === blockConcept)?.label ?? l10n.t('Other blocks'),
          label: purpose ?? describeName(type),
          detail: purpose ? type : l10n.t('{0} (adds a {1} block)', type, slot),
          run: () => post({ kind: 'object', action: { kind: 'addModule', slot, moduleType: type } }),
        };
      }),
      ...(concept
        ? listPaletteFields(graph, concept).map(({ keyword, isBlock }) => ({
            group: l10n.t('Written in {0}', graph.name),
            label: describeName(keyword),
            detail: isBlock ? l10n.t('{0} (adds a block in {1})', keyword, graph.name) : l10n.t('{0} (adds a field to {1})', keyword, graph.name),
            run: () => {
              chooseView({ level: 'detail', concepts: [concept] });
              fitReadable();
              if (state.graph) {
                openAddMenuFor(state.graph.nodes[0], keyword);
              }
            },
          }))
        : []),
      ...(!concept && state.viewState.level === 'detail' && canAddContent(graph, node)
        ? node.addableBlocks
            .filter((keyword) => node.kind !== 'object' || !slots.includes(keyword.toLowerCase()))
            .map((keyword) => ({
              group: l10n.t('Blocks of {0}', node.title),
              label: describeName(keyword),
              detail: l10n.t('{0} (adds a block in {1})', keyword, node.title),
              run: () => openAddMenuFor(node, keyword),
            }))
        : []),
      ...(!concept && state.viewState.level === 'detail' && canAddContent(graph, node)
        ? listAddableFields(graph, node).map((field) => ({
            group: l10n.t('Fields of {0}', node.title),
            label:
              state.fieldDescriptions.get(node.context ?? '')?.find((each) => each.name.toLowerCase() === field.toLowerCase())?.description ||
              field,
            detail: field,
            run: () => openAddMenuFor(node, field),
          }))
        : []),
    ];
    const box = createPalette(entries, conceptLabel ? l10n.t('Add to {0}: {1}', graph.name, conceptLabel) : l10n.t('Add to {0}', graph.name), dismissMenu);

    showMenu(box, object, {
      opener: concept ? `overview:add:${concept}` : undefined,
      place: (size, room) => placePopover(size, { x: room.left + (room.width - size.width) / 2, y: room.top }, room),
      focus: box.querySelector('input') ?? undefined,
    });
    if (state.viewState.level === 'detail' && node.context && !state.fieldDescriptions.has(node.context)) {
      vscode.postMessage({ kind: 'fields', context: node.context });
    }
    if (!state.definitionKinds) {
      vscode.postMessage({ kind: 'definitionKinds' });
    }
  };

  const toggleKey = () => {
    if (state.menu?.classList.contains('key-menu')) {
      dismissMenu();
      return;
    }
    if (!state.graph) {
      return;
    }
    closeMenu();
    state.picker?.close();

    const button = root.querySelector<HTMLElement>(`[data-focus="${KEY_FOCUS}"]`);

    showMenu(createGraphKey(dismissMenu), state.graph.nodes[0], {
      opener: KEY_FOCUS,
      place: (size, room) => placePopover(size, { x: room.left + room.width, y: room.top }, room),
      keepOpenOn: button ? [button] : [],
    });
    button?.setAttribute('aria-expanded', 'true');
  };

  const toggleViewMenu = () => {
    if (state.menu?.classList.contains('view-menu')) {
      dismissMenu();
      return;
    }
    if (!state.graph) {
      return;
    }
    closeMenu();
    state.picker?.close();

    const button = root.querySelector<HTMLElement>(`[data-focus="${VIEW_FOCUS}"]`);
    const box = element('div', undefined, 'picker menu view-menu');
    const createToggle = (text: string, tooltip: string, isChecked: boolean, onChange: (isChecked: boolean) => void) => {
      const toggle = element('input');
      const label = element('label', ` ${text}`);

      toggle.type = 'checkbox';
      toggle.checked = isChecked;
      toggle.onchange = () => onChange(toggle.checked);
      label.title = tooltip;
      label.prepend(toggle);
      return label;
    };
    const keepViewChoice = (change: Partial<ViewState>) => {
      Object.assign(state.viewState, change);
      vscode.setState(state.viewState);
    };
    const reset = createButton(l10n.t('Reset layout…'), l10n.t('Put every node back where it started, forgetting moves, collapsed nodes and loaded neighbours'), () =>
      confirmResetLayout(button ?? reset),
    );
    const mod = state.ownership?.mod;
    const writeTo = createButton(
      mod ? l10n.t('Write to: {0}…', mod) : l10n.t('Write to…'),
      l10n.t('Choose the mod archive or folder new and changed definitions go into'),
      () => {
        dismissMenu();
        vscode.postMessage({ kind: 'writeTarget' });
      },
    );

    writeTo.dataset.focus = 'view:writeTarget';

    const createExtendButton = (text: string, tooltip: string, isExtended: boolean) => {
      const extend = createButton(text, tooltip, () => {
        dismissMenu();
        setAllExtended(isExtended);
      });

      extend.dataset.focus = `view:${isExtended ? 'extend' : 'compact'}`;
      return extend;
    };

    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', l10n.t('View'));
    box.append(
      createExtendButton(l10n.t('Expand all (Shift+E)'), l10n.t('List the values of every node, to change in place'), true),
      createExtendButton(l10n.t('Collapse all (Shift+C)'), l10n.t('Draw every node compact again, with its ports only'), false),
      createToggle(l10n.t('Snap'), l10n.t('Snap moved nodes to a grid'), state.isSnapping, (isChecked) => {
        state.isSnapping = isChecked;
      }),
      createToggle(l10n.t('Hide sounds'), l10n.t('Leave out the sounds a unit names, which are many and rarely change how it works'), state.viewState.isHidingSounds, (isChecked) => {
        keepViewChoice({ isHidingSounds: isChecked });
        redrawSent();
      }),
      createToggle(l10n.t('Minimap'), l10n.t('Show the overview of the whole graph in the corner, which keeps the plane beside it clear'), Boolean(state.viewState.isShowingMinimap), (isChecked) => {
        keepViewChoice({ isShowingMinimap: isChecked });
        applyMinimapChoice();
      }),
      writeTo,
      reset,
    );
    showMenu(box, state.graph.nodes[0], {
      opener: VIEW_FOCUS,
      place: (size, room) => {
        const rect = button?.getBoundingClientRect();
        const host = getMenuHost().getBoundingClientRect();

        return placePopover(size, { x: rect ? rect.left - host.left : room.left, y: room.top }, room);
      },
      focus: box.querySelector('input') ?? undefined,
      keepOpenOn: button ? [button] : [],
    });
    button?.setAttribute('aria-expanded', 'true');
  };

  const confirmRemoveBlock = (node: GraphNode, section?: GraphSection) => {
    closeMenu();
    state.picker?.close();

    const box = element('div', undefined, 'picker menu');
    const asked = state.revision;
    const title = section ? [section.keyword, section.name].filter(Boolean).join(' ') : node.title;
    const action: ObjectGraphAction = section
      ? node.kind === 'definition'
        ? { kind: 'field', node: node.id, action: { kind: 'removeNestedBlock', line: section.line } }
        : { kind: 'object', action: { kind: 'removeNestedBlock', line: section.line } }
      : { kind: 'object', action: { kind: 'removeBlock', line: node.wrapper?.line ?? node.place!.line } };
    const remove = createButton(l10n.t('Remove'), l10n.t('Remove {0} and its lines from the file', title), () => {
      dismissMenu();
      post(action, asked);
    });
    const cancel = createButton(l10n.t('Cancel'), l10n.t('Keep {0}', title), dismissMenu);
    const row = element('div', undefined, 'menu-row');
    const question = section
      ? l10n.t('Remove {0} from {1}? Its lines are deleted from the file; Undo brings them back.', title, node.title)
      : node.wrapper
        ? l10n.t('Remove {0} and the {1} block around it? Its lines are deleted from the file; Undo brings them back.', describeRemovedBlock(node), node.wrapper.keyword)
        : l10n.t('Remove {0}? Its lines are deleted from the file; Undo brings them back.', describeRemovedBlock(node));

    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-label', question);
    box.onkeydown = (event) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        (document.activeElement === remove ? cancel : remove).focus();
      }
    };
    remove.classList.add('danger');
    row.append(remove, cancel);
    box.append(element('div', question, 'picker-title'), row);
    const under = getUnderOpener(node);

    showMenu(box, node, {
      opener: `remove:${section?.id ?? node.id}`,
      section,
      place: (size, room) => placePopover(size, under, room),
      focus: cancel,
    });
  };

  const confirmResetLayout = (opener: HTMLElement) => {
    if (!state.graph) {
      return;
    }
    closeMenu();
    state.picker?.close();

    const box = element('div', undefined, 'picker menu');
    const question = l10n.t(
      'Put every node back where it started? Your moves, collapsed nodes and loaded neighbours are forgotten; Undo does not bring them back.',
    );
    const reset = createButton(l10n.t('Reset'), l10n.t('Put every node back where it started'), () => {
      dismissMenu();
      resetLayout();
    });
    const cancel = createButton(l10n.t('Cancel'), l10n.t('Keep the layout as it is'), dismissMenu);
    const row = element('div', undefined, 'menu-row');
    const button = opener.getBoundingClientRect();
    const host = viewport.getBoundingClientRect();

    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-label', question);
    box.onkeydown = (event) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        (document.activeElement === reset ? cancel : reset).focus();
      }
    };
    reset.classList.add('danger');
    row.append(reset, cancel);
    box.append(element('div', question, 'picker-title'), row);
    showMenu(box, state.graph.nodes[0], {
      opener: VIEW_FOCUS,
      place: (size, room) => placePopover(size, { x: button.left - host.left, y: room.top }, room),
      focus: cancel,
    });
  };

  const offerCopy = (node: GraphNode, reason?: string, at?: Point) => {
    closeMenu();
    state.picker?.close();

    const box = element('div', undefined, 'picker menu copy-menu');
    const ask = (message: FromObjectGraphPage, progress: string) => () => {
      dismissMenu();
      if (state.isAwaitingDrawing) {
        notify(l10n.t('Still writing the last change…'));
        return;
      }
      setAwaitingDrawing(true);
      notify(progress);
      vscode.postMessage(message);
    };
    const [block, whole] = listEditInModChoices(node, state.revision, state.ownership?.mod).map((choice) =>
      createButton(choice.label, choice.title, ask(choice.message, choice.progress)),
    );
    const cancel = createButton(l10n.t('Cancel'), l10n.t('Leave {0} as it is', node.title), dismissMenu);
    const question = reason ? l10n.t("{0}. {1} is in the game's files.", reason, node.title) : l10n.t("{0} is in the game's files.", node.title);
    const actions = element('div', undefined, 'menu-column');
    const first = block;

    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', question);
    first.dataset.focus = `copyMenu:${node.id}`;
    first.classList.add('primary');
    actions.append(block, whole, cancel);
    box.append(element('div', question, 'picker-title'), actions);
    const under = at ?? getUnderOpener(node);

    showMenu(box, node, {
      opener: `copy:${node.id}`,
      place: (size, room) => placePopover(size, under, room),
      focus: first,
    });
    if (node.kind === 'definition') {
      state.usesButton = { node: node.id, button: block };
      vscode.postMessage({ kind: 'uses', node: node.id });
    }
  };

  return {
    showMenu,
    closeMenu,
    dismissMenu,
    hasMenuNodeMoved,
    openAddMenu,
    openPalette,
    toggleKey,
    toggleViewMenu,
    confirmRemoveBlock,
    confirmResetLayout,
    offerCopy,
  };
};
