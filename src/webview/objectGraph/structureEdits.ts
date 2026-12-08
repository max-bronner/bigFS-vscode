import type { GraphNode, GraphSection } from '../../game/objects/objectGraph';
import { HEADER_HEIGHT } from '../../game/objects/objectGraphLayout';
import type { Point } from '../../game/objects/objectGraphLayout';
import { COPY_NAME_PATTERN } from '../../game/objects/planDefinitionCopy';
import { MODULE_TAG_PATTERN } from '../../game/objects/planBlockPaste';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { createButton } from '../shared/createButton';
import { placePopover } from './popover';
import type { PopoverPlace, PopoverSize } from './popover';
import type { Plane } from './plane';
import type { PageContext } from './pageState';
import type { FromObjectGraphPage, ObjectGraphMessage } from './protocol';

export interface StructureEditsContext extends PageContext {
  plane: Plane;
  notify(text: string): void;
  setAwaitingDrawing(isAwaiting: boolean): void;
  closeMenu(): void;
  dismissMenu(): void;
  showMenu(
    box: HTMLElement,
    node: GraphNode,
    options: { opener?: string; section?: GraphSection; place(size: PopoverSize, room: { left: number; top: number; width: number; height: number }): PopoverPlace; focus?: HTMLElement },
  ): void;
}

const LISTED_PLACES = 8;

const CLIPBOARD_REPEAT = 400;

export const createStructureEdits = ({
  state,
  vscode,
  plane,
  notify,
  setAwaitingDrawing,
  closeMenu,
  dismissMenu,
  showMenu,
}: StructureEditsContext) => {
  let lastClipboard: { kind: 'copy' | 'paste'; at: number } | undefined;
  let pendingDelete: { node: GraphNode; asked: number; under: Point } | undefined;

  const postChange = (message: FromObjectGraphPage, words: string) => {
    if (state.isAwaitingDrawing) {
      notify(l10n.t('Still writing the last change…'));
      return;
    }
    setAwaitingDrawing(true);
    notify(words);
    vscode.postMessage(message);
  };

  const isRepeat = (kind: 'copy' | 'paste') => {
    const now = Date.now();
    const isSame = lastClipboard?.kind === kind && now - lastClipboard.at < CLIPBOARD_REPEAT;

    lastClipboard = { kind, at: now };
    return isSame;
  };

  const getSelectedNode = (): GraphNode | undefined =>
    state.selected.size === 1 ? state.views.get([...state.selected][0])?.node : undefined;

  const getUnderHeader = (node: GraphNode): Point => {
    const at = plane.toViewport(state.positions[node.id] ?? { x: 0, y: 0 });

    return { x: at.x, y: at.y + HEADER_HEIGHT * plane.zoom };
  };

  const copyNode = (node: GraphNode | undefined = getSelectedNode(), section?: GraphSection) => {
    if (isRepeat('copy')) {
      return;
    }
    if (!node) {
      notify(l10n.t('Select one node to copy it'));
      return;
    }
    vscode.postMessage({ kind: 'clipboardCopy', node: node.id, section: section?.id });
  };

  const paste = (text?: string, node: GraphNode | undefined = getSelectedNode(), section?: GraphSection) => {
    if (isRepeat('paste')) {
      return;
    }
    postChange({ kind: 'paste', revision: state.revision, target: node?.id, section: section?.id, text }, l10n.t('Pasting…'));
  };

  const duplicate = (node: GraphNode | undefined = getSelectedNode(), section?: GraphSection) => {
    if (!node) {
      notify(l10n.t('Select one node to duplicate it'));
      return;
    }
    postChange({ kind: 'duplicate', revision: state.revision, node: node.id, section: section?.id }, l10n.t('Duplicating {0}…', node.title));
  };

  const makeCopy = (node: GraphNode) =>
    postChange({ kind: 'copy', revision: state.revision, node: node.id, mode: 'copy' }, l10n.t('Copying {0}…', node.title));

  const moveModuleTo = (node: GraphNode, target: GraphNode, mode: 'move' | 'copy') =>
    postChange(
      { kind: 'moveModule', revision: state.revision, node: node.id, to: target.id, mode },
      mode === 'move' ? l10n.t('Moving {0} to {1}…', node.title, target.title) : l10n.t('Copying {0} to {1}…', node.title, target.title),
    );

  const changeChildModule = (node: GraphNode, section: GraphSection, mode: 'replace' | 'remove') =>
    postChange({ kind: 'childModule', revision: state.revision, node: node.id, section: section.id, mode }, l10n.t('Writing…'));

  const rename = (node: GraphNode | undefined = getSelectedNode()) => {
    if (!node) {
      notify(l10n.t('Select one node to rename it'));
      return;
    }

    const isTag = node.kind === 'module';
    const oldName = isTag ? node.moduleTag : node.title;

    if (!oldName) {
      notify(l10n.t('{0} has no tag to rename', node.title));
      return;
    }
    if (node.place?.isReadOnly) {
      notify(l10n.t('{0} is read-only: make your own version of it first', node.place.path));
      return;
    }
    closeMenu();
    state.picker?.close();

    const box = element('div', undefined, 'picker menu rename-menu');
    const input = element('input');
    const problem = element('div', '', 'muted menu-hint');
    const asked = state.revision;
    const check = (value: string) =>
      !(isTag ? MODULE_TAG_PATTERN : COPY_NAME_PATTERN).test(value)
        ? isTag
          ? l10n.t('One word: letters, digits and _')
          : l10n.t('One word: letters, digits, _ . -')
        : value === oldName
          ? l10n.t('That is its name already')
          : undefined;
    const submit = () => {
      const reason = check(input.value);

      if (reason) {
        problem.textContent = reason;
        return;
      }
      dismissMenu();
      postChange({ kind: 'rename', revision: asked, node: node.id, name: input.value }, l10n.t('Renaming {0}…', oldName));
    };
    const title = isTag
      ? l10n.t('Rename the tag {0}; RemoveModule and ReplaceModule naming it in the file change too', oldName)
      : l10n.t('Rename {0}; every name referring to it in the files of the mod changes too', oldName);
    const row = element('div', undefined, 'menu-row');

    input.value = oldName;
    input.setAttribute('aria-label', title);
    input.oninput = () => {
      problem.textContent = check(input.value) ?? '';
    };
    input.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    };
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', title);
    row.append(createButton(l10n.t('Rename'), l10n.t('Rename {0}', oldName), submit), createButton(l10n.t('Cancel'), l10n.t('Keep {0}', oldName), dismissMenu));
    box.append(element('div', title, 'picker-title'), input, problem, row);

    const under = getUnderHeader(node);

    showMenu(box, node, { opener: `node:${node.id}`, place: (size, room) => placePopover(size, under, room), focus: input });
    input.select();
  };

  const deleteDefinition = (node: GraphNode) => {
    if (node.place?.isReadOnly) {
      notify(l10n.t('{0} is read-only: make your own version of it first', node.place.path));
      return;
    }
    pendingDelete = { node, asked: state.revision, under: getUnderHeader(node) };
    notify(l10n.t('Looking for what names {0}…', node.title));
    vscode.postMessage({ kind: 'references', node: node.id });
  };

  const receiveReferences = (data: Extract<ObjectGraphMessage, { kind: 'references' }>) => {
    const pending = pendingDelete;

    if (!pending || pending.node.id !== data.node) {
      return;
    }
    pendingDelete = undefined;
    closeMenu();
    state.picker?.close();

    const { node, asked, under } = pending;
    const box = element('div', undefined, 'picker menu delete-menu');
    const question = data.places.length
      ? l10n.t('Delete {0}? It would break what names it:', node.title)
      : l10n.t('Delete {0}? Nothing names it. Its lines are deleted from the file; Undo brings them back.', node.title);
    const list = element('ul', undefined, 'key-list');
    const remove = createButton(l10n.t('Delete'), l10n.t('Delete {0} and its lines from the file', node.title), () => {
      dismissMenu();
      postChange({ kind: 'delete', revision: asked, node: node.id }, l10n.t('Deleting {0}…', node.title));
    });
    const cancel = createButton(l10n.t('Cancel'), l10n.t('Keep {0}', node.title), dismissMenu);
    const row = element('div', undefined, 'menu-row');

    for (const place of data.places.slice(0, LISTED_PLACES)) {
      const item = element('li');

      item.append(element('strong', place.title), element('span', ` ${place.path}:${place.line + 1}`, 'muted'));
      list.append(item);
    }
    if (data.places.length > LISTED_PLACES) {
      list.append(element('li', l10n.t('and {0} more', data.places.length - LISTED_PLACES), 'muted'));
    }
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
    box.append(element('div', question, 'picker-title'), ...(data.places.length ? [list] : []), row);
    showMenu(box, node, { opener: `node:${node.id}`, place: (size, room) => placePopover(size, under, room), focus: cancel });
    notify('');
  };

  let followed: string | undefined;

  const follow = (ids: ReadonlySet<string>) => {
    const id = ids.size === 1 ? [...ids][0] : undefined;

    if (id && id !== followed) {
      vscode.postMessage({ kind: 'follow', node: id });
    }
    followed = id;
  };

  return { copyNode, paste, duplicate, rename, deleteDefinition, receiveReferences, moveModuleTo, makeCopy, changeChildModule, follow, getSelectedNode };
};

export type StructureEdits = ReturnType<typeof createStructureEdits>;
