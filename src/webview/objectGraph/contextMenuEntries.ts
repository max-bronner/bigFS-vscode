import { canAddContent, listNodeRows } from '../../game/objects/objectGraph';
import type { GraphNode, GraphPort, GraphSection, ObjectGraph } from '../../game/objects/objectGraph';
import { isChildParent, readSectionTag } from '../../game/objects/planBlockPaste';
import { l10n } from '../../core/l10n';
import { EDIT_IN_MOD_LABEL } from './copyLabels';

export type ContextAction =
  | 'edit'
  | 'openText'
  | 'openTextBeside'
  | 'copy'
  | 'paste'
  | 'duplicate'
  | 'rename'
  | 'delete'
  | 'own'
  | 'makeCopy'
  | 'replace'
  | 'addChild'
  | 'toggle'
  | 'values'
  | 'unpin'
  | 'replaceInChild'
  | 'removeFromChild'
  | 'add';

export interface ContextMenuEntry {
  action: ContextAction;
  label: string;
  keys?: string;
  disabled?: string;
}

export interface ContextMenuTarget {
  node?: GraphNode;
  section?: GraphSection;
}

export const listNamingPorts = (graph: Pick<ObjectGraph, 'nodes'>, node: GraphNode): GraphPort[] =>
  graph.nodes
    .flatMap((owner) => (owner.id === node.id ? [] : listNodeRows(owner).flatMap((row) => row.ports.filter((port) => port.target === node.id))))
    .sort((a, b) => Number(Boolean(a.locked)) - Number(Boolean(b.locked)));

const isPinned = (node: GraphNode) => node.isPinned === true;

export const listContextMenuEntries = (
  graph: ObjectGraph,
  { node, section }: ContextMenuTarget,
  isCollapsed: (node: GraphNode) => boolean,
  isExtended: (node: GraphNode) => boolean = () => false,
): (ContextMenuEntry | 'separator')[] => {
  if (!node) {
    return [
      { action: 'paste', label: l10n.t('Paste'), keys: 'Ctrl+V' },
      { action: 'add', label: l10n.t('Add…'), keys: 'Shift+A' },
    ];
  }

  const isFile = node.kind === 'file';
  const isMissing = node.kind === 'missing' || !node.place;
  const isReadOnly = Boolean(node.place?.isReadOnly);
  const place = node.place?.path ?? '';
  const readOnly = l10n.t('{0} is read-only: make your own version of it first', place);
  const whyNoBlock = isMissing ? l10n.t('Nothing of that name is defined') : isFile ? l10n.t('A file opens in its preview, not in the text') : undefined;
  const isDefinition = node.kind === 'definition';
  const isRoot = node.kind === 'object';
  const ports = listNamingPorts(graph, node);
  const tag = section && readSectionTag(section);
  const childEntries: ContextMenuEntry[] =
    section && tag && isChildParent(graph, node)
      ? [
          {
            action: 'replaceInChild',
            label: l10n.t('Replace in {0}', graph.name),
            disabled: graph.nodes[0].place?.isReadOnly ? l10n.t('{0} is read-only: make your own version of it first', graph.nodes[0].place.path) : undefined,
          },
          {
            action: 'removeFromChild',
            label: l10n.t('Remove from {0}', graph.name),
            disabled: graph.nodes[0].place?.isReadOnly ? l10n.t('{0} is read-only: make your own version of it first', graph.nodes[0].place.path) : undefined,
          },
        ]
      : [];
  const whyNotDuplicate = whyNoBlock ?? (section || node.kind === 'module' ? (isReadOnly ? readOnly : undefined) : undefined);
  const whyNotRename =
    whyNoBlock ??
    (section
      ? l10n.t('A block inside a node has no name to change')
      : node.kind === 'module' && !node.moduleTag
        ? l10n.t('{0} has no tag to rename', node.title)
        : isReadOnly
          ? readOnly
          : undefined);
  const whyNotDelete =
    whyNoBlock ??
    (isRoot && !section
      ? l10n.t("That is the graph's own object: delete it in the text")
      : isReadOnly
        ? readOnly
        : undefined);

  return [
    { action: 'edit', label: l10n.t('Edit'), disabled: whyNoBlock },
    { action: 'openText', label: l10n.t('Open in text'), disabled: whyNoBlock },
    { action: 'openTextBeside', label: l10n.t('Open in text beside'), disabled: whyNoBlock },
    'separator',
    { action: 'copy', label: l10n.t('Copy'), keys: 'Ctrl+C', disabled: whyNoBlock },
    { action: 'paste', label: l10n.t('Paste'), keys: 'Ctrl+V', disabled: whyNoBlock ?? (isReadOnly ? readOnly : undefined) },
    { action: 'duplicate', label: l10n.t('Duplicate'), keys: 'Ctrl+D', disabled: whyNotDuplicate },
    { action: 'rename', label: l10n.t('Rename…'), keys: 'F2', disabled: whyNotRename },
    { action: 'delete', label: l10n.t('Delete'), keys: 'Del', disabled: whyNotDelete },
    ...childEntries,
    'separator',
    {
      action: 'own',
      label: EDIT_IN_MOD_LABEL,
      disabled: whyNoBlock ?? (isReadOnly ? undefined : l10n.t('{0} is in a file the mod writes already', node.title)),
    },
    {
      action: 'makeCopy',
      label: l10n.t('Make a copy and change it'),
      disabled: isDefinition ? (ports.length ? undefined : l10n.t('Nothing on the graph names {0}', node.title)) : l10n.t('Only a definition the graph names can be copied for it'),
    },
    {
      action: 'replace',
      label: l10n.t('Replace with another…'),
      disabled: ports.length ? undefined : l10n.t('Nothing on the graph names {0}', node.title),
    },
    {
      action: 'addChild',
      label: l10n.t('Add a child block…'),
      disabled: canAddContent(graph, node, section) ? undefined : isReadOnly ? readOnly : l10n.t('Nothing more can be added inside it'),
    },
    'separator',
    { action: 'toggle', label: isCollapsed(node) ? l10n.t('Unfold') : l10n.t('Fold') },
    { action: 'values', label: isExtended(node) ? l10n.t('Hide values') : l10n.t('Show values'), keys: l10n.t('Shift+E for all') },
    { action: 'unpin', label: l10n.t('Remove from graph'), disabled: isPinned(node) ? undefined : l10n.t('Only a definition added to the graph, which nothing names, can be removed from it') },
  ];
};
