import { listNodeSections } from '../../game/objects/objectGraph';
import type { GraphNode, GraphPort, GraphSection } from '../../game/objects/objectGraph';
import { HEADER_HEIGHT } from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { listContextMenuEntries, listNamingPorts } from './contextMenuEntries';
import type { ContextAction, ContextMenuTarget } from './contextMenuEntries';
import { placePopover } from '../shared/plane/popover';
import type { PageContext } from './pageState';
import type { Plane } from '../shared/plane/plane';
import type { StructureEdits, StructureEditsContext } from './structureEdits';

export interface ContextMenuContext extends PageContext {
  plane: Plane;
  notify(text: string): void;
  showMenu: StructureEditsContext['showMenu'];
  closeMenu(): void;
  dismissMenu(): void;
  structure: StructureEdits;
  setSelection(ids: Iterable<string>): void;
  inspect(id: string): void;
  openAddMenu(node: GraphNode, section?: GraphSection): void;
  openPalette(): void;
  offerCopy(node: GraphNode): void;
  makeCopy(node: GraphNode): void;
  confirmRemoveBlock(node: GraphNode, section?: GraphSection): void;
  pickFor(port: GraphPort): void;
  toggleCollapsed(node: GraphNode): void;
  isCollapsed(node: GraphNode): boolean;
  toggleExtended(node: GraphNode): void;
  isExtended(node: GraphNode): boolean;
  unpin(node: GraphNode): void;
}

export const createContextMenu = ({
  state,
  vscode,
  plane,
  notify,
  showMenu,
  closeMenu,
  dismissMenu,
  structure,
  setSelection,
  inspect,
  openAddMenu,
  openPalette,
  offerCopy,
  makeCopy,
  confirmRemoveBlock,
  pickFor,
  toggleCollapsed,
  isCollapsed,
  toggleExtended,
  isExtended,
  unpin,
}: ContextMenuContext) => {
  const run = (action: ContextAction, { node, section }: ContextMenuTarget) => {
    if (!node) {
      if (action === 'paste') {
        structure.paste(undefined, state.graph?.nodes[0]);
      } else if (action === 'add') {
        openPalette();
      }
      return;
    }
    switch (action) {
      case 'edit':
        setSelection([node.id]);
        inspect(node.id);
        return;
      case 'openText':
      case 'openTextBeside':
        vscode.postMessage({ kind: 'reveal', node: node.id, line: section?.line, beside: action === 'openTextBeside' });
        return;
      case 'copy':
        structure.copyNode(node, section);
        return;
      case 'paste':
        structure.paste(undefined, node, section);
        return;
      case 'duplicate':
        structure.duplicate(node, section);
        return;
      case 'rename':
        structure.rename(node);
        return;
      case 'delete':
        if (section || node.kind === 'module') {
          confirmRemoveBlock(node, section);
        } else {
          structure.deleteDefinition(node);
        }
        return;
      case 'own':
        offerCopy(node);
        return;
      case 'makeCopy':
        makeCopy(node);
        return;
      case 'replace': {
        const [port] = state.graph ? listNamingPorts(state.graph, node) : [];

        if (port) {
          pickFor(port);
        }
        return;
      }
      case 'addChild':
        openAddMenu(node, section);
        return;
      case 'toggle':
        toggleCollapsed(node);
        return;
      case 'values':
        toggleExtended(node);
        return;
      case 'unpin':
        unpin(node);
        return;
      case 'replaceInChild':
      case 'removeFromChild':
        if (section) {
          structure.changeChildModule(node, section, action === 'replaceInChild' ? 'replace' : 'remove');
        }
    }
  };

  const open = (target: ContextMenuTarget, at: Point) => {
    const graph = state.graph;

    if (!graph) {
      return;
    }
    closeMenu();
    state.picker?.close();

    const box = element('div', undefined, 'picker menu context-menu');
    const items: HTMLButtonElement[] = [];
    const title = target.section ? [target.section.keyword, target.section.name].filter(Boolean).join(' ') : (target.node?.title ?? graph.name);

    box.setAttribute('role', 'menu');
    box.setAttribute('aria-label', l10n.t('Actions on {0}', title));
    for (const entry of listContextMenuEntries(graph, target, isCollapsed, isExtended)) {
      if (entry === 'separator') {
        const line = element('div', undefined, 'menu-separator');

        line.setAttribute('role', 'separator');
        box.append(line);
        continue;
      }

      const item = element('button', undefined, 'menu-item');

      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.append(element('span', entry.label), ...(entry.keys ? [element('kbd', entry.keys)] : []));
      if (entry.disabled) {
        item.setAttribute('aria-disabled', 'true');
        item.title = entry.disabled;
      }
      item.onclick = () => {
        if (entry.disabled) {
          notify(entry.disabled);
          return;
        }
        dismissMenu();
        run(entry.action, target);
      };
      items.push(item);
      box.append(item);
    }
    box.onkeydown = (event) => {
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'ArrowDown'
          ? (at + 1) % items.length
          : event.key === 'ArrowUp'
            ? (at - 1 + items.length) % items.length
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? items.length - 1
                : undefined;

      if (next !== undefined) {
        event.preventDefault();
        items[next].focus();
      }
    };
    showMenu(box, target.node ?? graph.nodes[0], {
      opener: target.node ? `node:${target.node.id}` : undefined,
      section: target.section,
      place: (size, room) => placePopover(size, at, room),
      focus: items.find((item) => !item.hasAttribute('aria-disabled')) ?? items[0],
    });
  };

  const openForSelection = () => {
    const node = structure.getSelectedNode();

    if (!node) {
      open({}, { x: 16, y: 16 });
      return;
    }

    const point = plane.toViewport(state.positions[node.id] ?? { x: 0, y: 0 });

    open({ node }, { x: point.x, y: point.y + HEADER_HEIGHT * plane.zoom });
  };

  const findSectionAt = (node: GraphNode, target: Element | null): GraphSection | undefined => {
    const line = target?.closest<HTMLElement>('.section-row')?.dataset.line;

    return line === undefined ? undefined : listNodeSections(node).find((section) => String(section.line) === line);
  };

  return { open, openForSelection, findSectionAt };
};
