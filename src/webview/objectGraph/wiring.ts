import { canWire } from '../../game/objects/objectGraph';
import type { GraphNode, GraphPort, ObjectGraph } from '../../game/objects/objectGraph';
import type { ObjectGraphAction } from '../../game/objects/objectGraphEdits';
import type { Point } from '../../game/objects/objectGraphLayout';
import { l10n } from '../../core/l10n';
import { isLockedNode } from './nodeView';
import { getNamespaceFamily } from './namespaceStyle';
import { paintFamily } from './familyView';
import { SVG_NAMESPACE, getWirePath } from '../shared/plane/wirePath';
import { openNamePicker } from '../shared/plane/namePicker';
import { rankPickedNames } from './rankPickedNames';
import { describePick } from './describePick';
import { followPointer } from '../shared/followPointer';
import type { Plane } from '../shared/plane/plane';
import type { PageContext } from './pageState';
import { element } from '../shared/element';
import { describeWireRefusal } from './wireDrop';
import { openChoiceMenu } from '../shared/plane/choiceMenu';
import type { FromObjectGraphPage } from './protocol';

export interface WiringContext extends PageContext {
  plane: Plane;
  post(action: ObjectGraphAction, asked?: number): void;
  notify(text: string): void;
  offerCopy(node: GraphNode, reason?: string): void;
  closeMenu(): void;
  keepLayout(): void;
  getPortPoint(id: string): Point | undefined;
  setSelection(ids: Iterable<string>, wire?: string): void;
  describeGraph(shown: ObjectGraph): string;
  postRequest(message: FromObjectGraphPage, words: string): void;
}

const describeNamespaces = (port: GraphPort) => port.namespaces.join(l10n.t(' or '));

type PickMode = 'use' | 'copy';

const toAskedNamespace = (port: GraphPort) => port.namespaces.join('|');

export const createWiring = ({
  state,
  elements: { root, viewport, wireLayer },
  vscode,
  plane,
  post,
  notify,
  offerCopy,
  closeMenu,
  keepLayout,
  getPortPoint,
  setSelection,
  describeGraph,
  postRequest,
}: WiringContext) => {
  let dropMenu: { close(): void } | undefined;

  const fillPicker = (port: GraphPort, known: { names: string[]; marks: Record<string, string> }) =>
    state.picker?.setNames(rankPickedNames(known.names, port.name, state.graph?.name ?? ''), known.marks);

  const openPicker = (port: GraphPort, at: Point, mode: PickMode = 'use') => {
    state.picker?.close();
    dropMenu?.close();
    closeMenu();

    const key = port.namespaces.join('|');
    const owner = state.views.get(state.portOwners.get(port.id) ?? '')?.node;
    const asked = state.revision;
    const title =
      mode === 'copy'
        ? l10n.t('Copy which {0}? {1} names the copy', describeNamespaces(port), port.name)
        : ((owner && describePick(owner, port)) ?? l10n.t('Pick a {0} for {1}', describeNamespaces(port), port.name));
    const choose = (name: string) =>
      mode === 'copy'
        ? postRequest(
            { kind: 'copy', revision: asked, source: { namespace: toAskedNamespace(port), name }, mode: 'copy', port: port.id },
            l10n.t('Copying {0}…', name),
          )
        : post({ kind: 'rewire', port: port.id, name, namespace: port.namespaces[0] }, asked);

    state.pickerKey = key;
    state.pickerPort = port;
    state.picker = openNamePicker(
      viewport,
      at,
      title,
      choose,
      (isAnswered) => {
        state.picker = undefined;
        state.pickerKey = undefined;
        state.pickerPort = undefined;
        if (isAnswered) {
          root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(`port:${port.id}`)}"]`)?.focus({ preventScroll: true });
        }
      },
      {
        current: port.name,
        preview: port.file ? undefined : (name) => vscode.postMessage({ kind: 'definitionText', namespace: toAskedNamespace(port), name }),
      },
    );
    if (state.names.has(key)) {
      fillPicker(port, state.names.get(key)!);
    } else {
      vscode.postMessage({ kind: 'names', namespaces: port.namespaces });
    }
  };

  const isPortLocked = (port: GraphPort) => {
    if (!port.locked) {
      return false;
    }

    const owner = state.views.get(state.portOwners.get(port.id) ?? '')?.node;

    if (owner && isLockedNode(owner)) {
      offerCopy(owner, l10n.t('{0} cannot be rewired here', port.name));
    } else {
      notify(port.locked);
    }
    return true;
  };

  const pickFor = (port: GraphPort) => {
    if (isPortLocked(port)) {
      return;
    }

    const point = getPortPoint(port.id);
    const shown = point ? plane.toViewport(point) : { x: 40, y: 40 };

    openPicker(port, { x: shown.x + 8, y: shown.y + 8 });
  };

  const unwire = (port: GraphPort) => {
    if (isPortLocked(port)) {
      return;
    }
    post({ kind: 'unwire', port: port.id });
  };

  const expand = (port: GraphPort) => {
    state.loadingPort = port.id;
    if (!state.layout.expanded.includes(port.targetKey)) {
      state.layout.expanded = [...state.layout.expanded, port.targetKey];
    }
    vscode.postMessage({ kind: 'expand', layoutKey: state.layoutKey, expanded: state.layout.expanded });
    keepLayout();
    notify(l10n.t('Loading {0}…', port.name));
  };

  const listCreatableKinds = (port: GraphPort) =>
    port.namespaces.filter((namespace) => !state.definitionKinds || state.definitionKinds.some((kind) => kind.toLowerCase() === namespace.toLowerCase()));

  const createFor = (port: GraphPort, at: Point, kinds: readonly string[]) => {
    const asked = state.revision;
    const create = (keyword: string) =>
      postRequest({ kind: 'create', revision: asked, keyword, port: port.id }, l10n.t('Adding a new {0} for {1}…', keyword, port.name));

    if (kinds.length === 1) {
      create(kinds[0]);
      return;
    }
    dropMenu = openChoiceMenu(
      viewport,
      at,
      l10n.t('A new what for {0}?', port.name),
      kinds.map((kind) => ({ label: kind, tooltip: l10n.t('Write a new {0} into the mod and point {1} at it', kind, port.name), run: () => create(kind) })),
      () => (dropMenu = undefined),
    );
  };

  const openDropMenu = (port: GraphPort, at: Point) => {
    const kinds = listCreatableKinds(port);

    if (port.file || !kinds.length) {
      openPicker(port, at);
      return;
    }
    state.picker?.close();
    dropMenu?.close();
    closeMenu();
    dropMenu = openChoiceMenu(
      viewport,
      at,
      l10n.t('What should {0} name?', port.name),
      [
        { label: l10n.t('Use an existing one…'), tooltip: l10n.t('Pick a {0} the game or the mod has', describeNamespaces(port)), run: () => openPicker(port, at) },
        {
          label: l10n.t('Copy one and change it…'),
          tooltip: l10n.t('Pick a {0} to copy under a new name into the mod; {1} names the copy', describeNamespaces(port), port.name),
          run: () => openPicker(port, at, 'copy'),
        },
        {
          label: l10n.t('Create a new one'),
          tooltip: l10n.t('Write a new {0} into the mod and point {1} at it', kinds.join(l10n.t(' or ')), port.name),
          run: () => createFor(port, at, kinds),
        },
      ],
      () => (dropMenu = undefined),
    );
  };

  const findNodeAt = (clientX: number, clientY: number): GraphNode | undefined => {
    const hit = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.node');

    return hit ? state.views.get(hit.dataset.node ?? '')?.node : undefined;
  };

  const startWireDrag = (port: GraphPort, event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();

    const start = { x: event.clientX, y: event.clientY };
    const from = getPortPoint(port.id);
    const draft = document.createElementNS(SVG_NAMESPACE, 'path');
    const hint = element('div', undefined, 'wire-hint');
    const dropHint = port.locked ?? l10n.t('Drop on a {0} to rewire {1}, or in empty space to pick, copy or create one', describeNamespaces(port), port.name);
    let hasMoved = false;
    let hovered: HTMLElement | undefined;
    let refused: HTMLElement | undefined;

    dropMenu?.close();

    draft.setAttribute('class', 'wire draft');
    paintFamily(draft, getNamespaceFamily(port.namespaces[0] ?? ''));

    const begin = () => {
      hasMoved = true;
      root.classList.add('wiring');
      wireLayer.append(draft);
      for (const { node, view } of state.views.values()) {
        view.classList.add(!port.locked && canWire(port, node) ? 'compatible' : 'incompatible');
      }
      hint.hidden = true;
      viewport.append(hint);
      notify(dropHint);
    };
    const move = (moved: PointerEvent) => {
      if (!hasMoved && Math.hypot(moved.clientX - start.x, moved.clientY - start.y) < 4) {
        return;
      }
      if (!hasMoved) {
        begin();
      }
      if (from) {
        draft.setAttribute('d', getWirePath(from, plane.toPlane(moved.clientX, moved.clientY)));
      }

      const node = findNodeAt(moved.clientX, moved.clientY);
      const view = node && state.views.get(node.id)?.view;
      const refusal = node && node.id !== port.target ? describeWireRefusal(port, node) : undefined;

      if (view !== hovered && view !== refused) {
        hovered?.classList.remove('drop-target');
        refused?.classList.remove('drop-refused');
        hovered = view && !refusal ? view : undefined;
        refused = view && refusal ? view : undefined;
        hovered?.classList.add('drop-target');
        refused?.classList.add('drop-refused');
        notify(refusal ?? dropHint);
      }
      if (refusal) {
        const box = viewport.getBoundingClientRect();

        hint.textContent = refusal;
        hint.style.left = `${moved.clientX - box.left + 14}px`;
        hint.style.top = `${moved.clientY - box.top + 14}px`;
      }
      hint.hidden = !refusal;
    };
    const end = (ended: PointerEvent, isCancelled: boolean) => {
      draft.remove();
      hint.remove();
      root.classList.remove('wiring');
      for (const { view } of state.views.values()) {
        view.classList.remove('compatible', 'incompatible', 'drop-target', 'drop-refused');
      }
      if (hasMoved && state.graph) {
        notify(describeGraph(state.graph));
      }
      if (isCancelled) {
        return;
      }
      if (!hasMoved) {
        const wire = port.target ? `${port.id}>${port.target}` : undefined;

        setSelection([], wire);
        document.querySelector<HTMLElement>(`[data-port="${CSS.escape(port.id)}"]`)?.focus();
        return;
      }
      if (isPortLocked(port)) {
        return;
      }

      const node = findNodeAt(ended.clientX, ended.clientY);

      if (node) {
        const refusal = describeWireRefusal(port, node);

        if (refusal) {
          notify(refusal);
        } else if (node.id !== port.target) {
          post({ kind: 'rewire', port: port.id, name: node.title, namespace: node.namespace! });
        }
        return;
      }
      const under = document.elementFromPoint(ended.clientX, ended.clientY);

      if (under && viewport.contains(under) && !under.closest('.minimap, .picker, .inspector')) {
        const box = viewport.getBoundingClientRect();

        openDropMenu(port, { x: ended.clientX - box.left, y: ended.clientY - box.top });
      } else if (under) {
        notify(l10n.t('Drop {0} on a {1}, or in empty space on the plane', port.name, describeNamespaces(port)));
      }
    };

    followPointer(move, end);
  };

  const showPreview = (name: string, lines: readonly string[], path: string) => state.picker?.showPreview(name, lines, path);

  return { fillPicker, pickFor, unwire, expand, findNodeAt, startWireDrag, showPreview };
};
