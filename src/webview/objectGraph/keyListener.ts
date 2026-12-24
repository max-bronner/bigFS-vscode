import type { GraphNode, GraphPort } from '../../game/objects/objectGraph';
import type { Point } from '../../game/objects/objectGraphLayout';
import { l10n } from '../../core/l10n';
import { routeKey } from './planeKeys';
import type { Plane } from '../shared/plane/plane';
import type { PageContext } from './pageState';

export interface KeyListenerContext extends PageContext {
  plane: Plane;
  notify(text: string): void;
  closeMenu(): void;
  openPalette(): void;
  confirmRemoveBlock(node: GraphNode): void;
  setSelection(ids: Iterable<string>, wire?: string): void;
  findPort(id: string): GraphPort | undefined;
  unwire(port: GraphPort): void;
  moveSelection(dx: number, dy: number, from: Record<string, Point>): void;
  keepMoved(): void;
  fitView(): void;
  zoomToLevel(level: number): void;
  back(): void;
  openSearch(): void;
  stepSearch(direction: 1 | -1): void;
  setAllExtended(isExtended: boolean): void;
  copyNode(): void;
  paste(): void;
  duplicate(): void;
  rename(): void;
  deleteDefinition(node: GraphNode): void;
  openForSelection(): void;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;

export const createKeyListener = ({
  state,
  vscode,
  plane,
  notify,
  closeMenu,
  openPalette,
  confirmRemoveBlock,
  setSelection,
  findPort,
  unwire,
  moveSelection,
  keepMoved,
  fitView,
  zoomToLevel,
  back,
  openSearch,
  stepSearch,
  setAllExtended,
  copyNode,
  paste,
  duplicate,
  rename,
  deleteDefinition,
  openForSelection,
}: KeyListenerContext) =>
  (event: KeyboardEvent) => {
    const { selected } = state;

    if (event.key === 'Escape' && (state.menu || state.picker)) {
      event.preventDefault();
      closeMenu();
      state.picker?.close();
      return;
    }
    if (isTyping(event.target)) {
      return;
    }

    const isCommand = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const route = routeKey(state.viewState.level, event, event.target instanceof Element && event.target.closest('.inspector, .picker') !== null);

    if (route === 'history') {
      event.preventDefault();
      vscode.postMessage({ kind: key === 'y' || event.shiftKey ? 'redo' : 'undo' });
      return;
    }
    if (route === 'add') {
      event.preventDefault();
      openPalette();
      return;
    }
    if (route === 'back') {
      event.preventDefault();
      back();
      return;
    }
    if (route === 'search') {
      event.preventDefault();
      if (event.key === 'F3') {
        stepSearch(event.shiftKey ? -1 : 1);
      } else {
        openSearch();
      }
      return;
    }
    if (route === 'none') {
      return;
    }
    if (route === 'escape') {
      setSelection([]);
      return;
    }
    if (route === 'extendAll' || route === 'compactAll') {
      event.preventDefault();
      setAllExtended(route === 'extendAll');
      return;
    }
    if (isCommand && key === 'a') {
      event.preventDefault();
      setSelection(state.views.keys());
      return;
    }
    if (isCommand && !event.shiftKey && !event.altKey && (key === 'c' || key === 'v' || key === 'd')) {
      if (key === 'c' && (!selected.size || String(window.getSelection() ?? '').trim())) {
        return;
      }
      event.preventDefault();
      (key === 'c' ? copyNode : key === 'v' ? paste : duplicate)();
      return;
    }
    if (event.key === 'F2' && !isCommand) {
      event.preventDefault();
      rename();
      return;
    }
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault();
      openForSelection();
      return;
    }
    if (event.key === 'Delete') {
      const wire = state.graph?.wires.find((each) => each.id === state.selectedWire);
      const port = wire?.kind === 'reference' ? findPort(wire.from) : undefined;

      event.preventDefault();
      if (port) {
        unwire(port);
        return;
      }
      if (state.selectedWire) {
        notify(l10n.t('A block hangs from the object by its slot: remove the block itself to take it away'));
        return;
      }

      const nodes = [...selected].map((id) => state.views.get(id)?.node);
      const module = nodes.find((node) => node?.kind === 'module');
      const definition = selected.size === 1 ? nodes.find((node) => node?.kind === 'definition') : undefined;

      if (module?.place) {
        confirmRemoveBlock(module);
      } else if (definition?.place) {
        deleteDefinition(definition);
      } else if (selected.size) {
        notify(l10n.t('Only blocks of the object, definitions and wires can be removed here'));
      }
      return;
    }
    if (event.key.startsWith('Arrow') && selected.size) {
      const step = event.shiftKey ? 50 : 10;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;

      event.preventDefault();
      moveSelection(dx, dy, { ...state.positions });
      keepMoved();
      return;
    }
    if (key === 'f' && !isCommand) {
      fitView();
    } else if (key === '0' && !isCommand) {
      zoomToLevel(1);
    } else if ((key === '+' || key === '=') && !isCommand) {
      zoomToLevel(plane.zoom * 1.2);
    } else if (key === '-' && !isCommand) {
      zoomToLevel(plane.zoom / 1.2);
    }
  };
