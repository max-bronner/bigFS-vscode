import * as vscode from 'vscode';
import type { FileEdit } from '../../core/fileEdits';
import type { SageBlock } from '../../formats/ini/sageIniParser';
import { planFieldEdit, planObjectBlockEdit } from '../../game/objects/objectBlockEdits';
import { listNodeSections } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphNode } from '../../game/objects/objectGraph';
import { MODULE_TAG_PATTERN, isChildParent, planBlockPaste, planModuleTagRename, readSectionTag, reindentBlock } from '../../game/objects/planBlockPaste';
import type { PastedBlock } from '../../game/objects/planBlockPaste';
import type { CopyOutcome, CopyServices, UnwrittenOutcome } from '../../services/definitions/copyDefinitionIntoMod';
import {
  deleteDefinition,
  describeReadOnly,
  duplicateBlock,
  findSeenBlocks,
  listTakenModuleTags,
  openEditedFile,
  pasteIntoBlock,
  readBlockText,
  renameDefinition,
  toAppliedOutcome,
  writeFileEdits,
} from '../../services/definitions/definitionEdits';
import type { DefinitionEditServices, EditedFile, PasteRequest, RenameRequest } from '../../services/definitions/definitionEdits';
import { ownDefinitionFile } from '../../services/definitions/ownDefinitionFile';
import type { SeenDefinition } from '../../services/definitions/readSeenDefinition';

const refuse = (reason: string): UnwrittenOutcome => ({ kind: 'refused', reason });

export const getNodeDefinition = (built: BuiltObjectGraph, node: GraphNode): SeenDefinition | undefined => {
  const snapshot = built.snapshots[node.id];
  const owner =
    node.kind === 'definition' || node.kind === 'object'
      ? node
      : built.graph.nodes.find((each) => (each.kind === 'object' || each.kind === 'definition') && built.snapshots[each.id] === snapshot);

  return snapshot && owner?.place && owner.namespace
    ? { namespace: owner.namespace, name: owner.title, uri: vscode.Uri.parse(owner.place.uri), path: owner.place.path, snapshot }
    : undefined;
};

const findNode = ({ graph }: BuiltObjectGraph, id: string | undefined) => graph.nodes.find((each) => each.id === id);

const isObjectNode = (node: GraphNode) => node.namespace === 'Object' && (node.kind === 'object' || node.kind === 'definition');

const findNodeBlocks = (built: BuiltObjectGraph, node: GraphNode, file: EditedFile, section?: string): SageBlock[] | undefined =>
  findSeenBlocks(
    built.snapshots[node.id],
    file,
    section === undefined ? node.place?.line : listNodeSections(node).find((each) => each.id === section)?.line,
  );

const findNodeDefinition = (built: BuiltObjectGraph, id: string | undefined): { node: GraphNode; seen: SeenDefinition } | undefined => {
  const node = findNode(built, id);
  const seen = node?.place && node.kind !== 'file' && node.kind !== 'missing' ? getNodeDefinition(built, node) : undefined;

  return node && seen && { node, seen };
};

export const readNodeText = async (
  services: DefinitionEditServices,
  built: BuiltObjectGraph,
  request: { node: string; section?: string },
): Promise<{ title: string; text: string } | string> => {
  const found = findNodeDefinition(built, request.node);

  if (!found) {
    return vscode.l10n.t('Only an object, a block or a definition can be copied');
  }

  const { node, seen } = found;
  const section = request.section === undefined ? undefined : listNodeSections(node).find((each) => each.id === request.section);
  const read = await readBlockText(services, seen, request.section === undefined ? node.place!.line : (section?.line ?? -1));
  const title = section ? [section.keyword, section.name].filter(Boolean).join(' ') : node.title;

  return typeof read === 'string' ? read : { title, text: read.text };
};

export const pasteIntoGraph = async (
  services: DefinitionEditServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: PasteRequest & {
    target?: string;
    section?: string;
  },
): Promise<CopyOutcome> => {
  const found = findNodeDefinition(built, request.target ?? built.graph.nodes[0]?.id);

  if (!found) {
    return refuse(vscode.l10n.t('Paste into an object, a block or a definition'));
  }

  const { node, seen } = found;
  const line = request.section === undefined ? node.place!.line : listNodeSections(node).find((each) => each.id === request.section)?.line;

  return line === undefined ? { kind: 'stale' } : pasteIntoBlock(services, seen, line, from, request);
};

export const duplicateNode = async (
  services: DefinitionEditServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: { node: string; section?: string; name?: string },
): Promise<CopyOutcome> => {
  const found = findNodeDefinition(built, request.node);

  if (!found) {
    return refuse(vscode.l10n.t('Only an object, a block or a definition can be duplicated'));
  }

  const { node, seen } = found;
  const line = request.section === undefined ? node.place!.line : listNodeSections(node).find((each) => each.id === request.section)?.line;

  return line === undefined ? { kind: 'stale' } : duplicateBlock(services, { ...seen, name: node.title }, line, from, request);
};

export const deleteNode = async (services: DefinitionEditServices, built: BuiltObjectGraph, request: { node: string }): Promise<CopyOutcome> => {
  const node = findNode(built, request.node);
  const seen = node?.kind === 'definition' && node.place ? getNodeDefinition(built, node) : undefined;

  if (node?.kind === 'object') {
    return refuse(vscode.l10n.t('That is the graph\'s own object: delete it in the text'));
  }
  return seen ? deleteDefinition(services, { ...seen, name: node!.title }) : refuse(vscode.l10n.t('That node is not a definition of the graph'));
};

const renameModuleTag = async (
  services: DefinitionEditServices,
  built: BuiltObjectGraph,
  node: GraphNode,
  name: string | undefined,
): Promise<CopyOutcome> => {
  const uri = vscode.Uri.parse(node.place!.uri);

  if (services.archives.isReadOnlyUri(uri)) {
    return refuse(describeReadOnly(uri));
  }

  const file = await openEditedFile(services, uri);
  const blocks = findNodeBlocks(built, node, file);

  if (!blocks) {
    return { kind: 'stale' };
  }

  const oldTag = node.moduleTag!;
  const taken = await listTakenModuleTags(services, file, blocks[0]);
  const check = (value: string) =>
    !MODULE_TAG_PATTERN.test(value)
      ? vscode.l10n.t('One word: letters, digits and _')
      : value.toLowerCase() !== oldTag.toLowerCase() && taken.has(value.toLowerCase())
        ? vscode.l10n.t('The object has a block tagged {0} already', value)
        : undefined;
  const typed =
    name ??
    (await vscode.window.showInputBox({ title: vscode.l10n.t('Rename the tag {0}', oldTag), value: oldTag, validateInput: check }));

  if (!typed || typed === oldTag) {
    return { kind: 'cancelled' };
  }

  const planned = planModuleTagRename(file.lines, file.parsed, blocks[0], oldTag, typed, taken);

  if (typeof planned === 'string') {
    return refuse(planned);
  }

  const edits: FileEdit[] = planned.map((edit) => ({ kind: 'edit', uri: uri.toString(), version: file.version, edit }));
  const written = await writeFileEdits(services, edits, vscode.l10n.t('Rename {0}', oldTag));

  return written === 'applied' ? toAppliedOutcome(edits, vscode.l10n.t('Renamed {0} to {1}', oldTag, typed)) : written;
};

export const renameNode = async (
  services: DefinitionEditServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: RenameRequest & { node: string },
  onRenamed?: (name: string) => void,
): Promise<CopyOutcome> => {
  const node = findNode(built, request.node);

  if (node?.kind === 'module' && node.moduleTag && node.place) {
    return renameModuleTag(services, built, node, request.name);
  }

  const seen = (node?.kind === 'definition' || node?.kind === 'object') && node.place && node.namespace ? getNodeDefinition(built, node) : undefined;

  return seen
    ? renameDefinition(services, { ...seen, namespace: node!.namespace!, name: node!.title }, from, request, onRenamed)
    : refuse(vscode.l10n.t('Only a definition, the object or a tagged block can be renamed'));
};

export const moveModule = async (
  services: DefinitionEditServices,
  built: BuiltObjectGraph,
  request: { node: string; to: string; mode: 'move' | 'copy' },
): Promise<CopyOutcome> => {
  const node = findNode(built, request.node);
  const to = findNode(built, request.to);

  if (node?.kind !== 'module' || !node.place) {
    return refuse(vscode.l10n.t('Only a block of an object can be moved to another object'));
  }
  if (!to?.place || !isObjectNode(to)) {
    return refuse(vscode.l10n.t('A block can go into an object only'));
  }
  if (built.snapshots[to.id] === built.snapshots[node.id]) {
    return refuse(vscode.l10n.t('{0} is a block of that object already', node.title));
  }

  const sourceUri = vscode.Uri.parse(node.place.uri);
  const targetUri = vscode.Uri.parse(to.place.uri);

  for (const uri of request.mode === 'move' ? [sourceUri, targetUri] : [targetUri]) {
    if (services.archives.isReadOnlyUri(uri)) {
      return refuse(describeReadOnly(uri));
    }
  }

  const source = await openEditedFile(services, sourceUri);
  const block = findNodeBlocks(built, node, source)?.at(-1);
  const target = sourceUri.toString() === targetUri.toString() ? source : await openEditedFile(services, targetUri);
  const object = findNodeBlocks(built, to, target)?.[0];

  if (!block || !object) {
    return { kind: 'stale' };
  }

  const module: PastedBlock = {
    keyword: block.keyword,
    name: block.name,
    lines: source.lines.slice(block.startLine, block.endLine + 1),
    modules: block.moduleTag && block.moduleType ? [{ line: 0, moduleType: block.moduleType, moduleTag: block.moduleTag }] : [],
  };
  const edit = planBlockPaste(target.lines, target.parsed, object, [module], await listTakenModuleTags(services, target, object));

  if (typeof edit === 'string') {
    return refuse(edit);
  }

  const edits: FileEdit[] = [{ kind: 'edit', uri: targetUri.toString(), version: target.version, edit }];

  if (request.mode === 'move') {
    const removed = planObjectBlockEdit(source.lines, source.parsed, built.snapshots[node.id], {
      kind: 'removeBlock',
      line: node.wrapper?.line ?? node.place.line,
    });

    if (removed.kind !== 'edit') {
      return removed.kind === 'stale' ? { kind: 'stale' } : refuse(removed.reason);
    }
    edits.push({ kind: 'edit', uri: sourceUri.toString(), version: source.version, edit: removed.edit });
  }

  const written = await writeFileEdits(
    services,
    edits,
    request.mode === 'move' ? vscode.l10n.t('Move {0} to {1}', node.title, to.title) : vscode.l10n.t('Copy {0} to {1}', node.title, to.title),
  );

  if (written !== 'applied') {
    return written;
  }
  return toAppliedOutcome(
    edits,
    request.mode === 'move' ? vscode.l10n.t('Moved {0} to {1}', node.title, to.title) : vscode.l10n.t('Copied {0} to {1}', node.title, to.title),
  );
};

export const writeChildModule = async (
  services: DefinitionEditServices,
  built: BuiltObjectGraph,
  request: { node: string; section: string; mode: 'replace' | 'remove' },
): Promise<CopyOutcome> => {
  const parent = findNode(built, request.node);
  const child = built.graph.nodes[0];
  const section = parent && listNodeSections(parent).find((each) => each.id === request.section);
  const tag = section && readSectionTag(section);

  if (!parent?.place || !child.place || !isChildParent(built.graph, parent)) {
    return refuse(vscode.l10n.t('Only a block of the parent the ChildObject is built on can be replaced or removed there'));
  }
  if (!section || !tag) {
    return refuse(vscode.l10n.t('Only a tagged block of the parent can be replaced or removed in {0}', child.title));
  }

  const childUri = vscode.Uri.parse(child.place.uri);

  if (services.archives.isReadOnlyUri(childUri)) {
    return refuse(describeReadOnly(childUri));
  }

  const target = await openEditedFile(services, childUri);
  const object = findNodeBlocks(built, child, target)?.[0];

  if (!object) {
    return { kind: 'stale' };
  }

  let edit;

  if (request.mode === 'remove') {
    const planned = planFieldEdit(target.lines, target.parsed, [object], { kind: 'addField', block: object.startLine, keyword: 'RemoveModule', value: tag });

    if (planned.kind !== 'edit') {
      return planned.kind === 'stale' ? { kind: 'stale' } : refuse(planned.reason);
    }
    edit = planned.edit;
  } else {
    const parentFile = await services.parses.getFile(vscode.Uri.parse(parent.place.uri));
    const blocks = parentFile && findNodeBlocks(built, parent, { uri: vscode.Uri.parse(parent.place.uri), version: 0, ...parentFile }, section.id);
    const module = blocks?.at(-1);

    if (!parentFile || !module?.moduleType) {
      return { kind: 'stale' };
    }

    const wrapper: PastedBlock = {
      keyword: 'ReplaceModule',
      name: tag,
      lines: [`ReplaceModule ${tag}`, ...reindentBlock(parentFile.lines.slice(module.startLine, module.endLine + 1), '\t'), 'End'],
      modules: [{ line: 1, moduleType: module.moduleType, moduleTag: tag }],
    };
    const planned = planBlockPaste(target.lines, target.parsed, object, [wrapper], await listTakenModuleTags(services, target, object));

    if (typeof planned === 'string') {
      return refuse(planned);
    }
    edit = planned;
  }

  const edits: FileEdit[] = [{ kind: 'edit', uri: childUri.toString(), version: target.version, edit }];
  const written = await writeFileEdits(
    services,
    edits,
    request.mode === 'remove' ? vscode.l10n.t('Remove {0} from {1}', tag, child.title) : vscode.l10n.t('Replace {0} in {1}', tag, child.title),
  );

  if (written !== 'applied') {
    return written;
  }
  return toAppliedOutcome(
    edits,
    request.mode === 'remove'
      ? vscode.l10n.t('{0} no longer has {1} of {2}', child.title, tag, parent.title)
      : vscode.l10n.t('{0} now has its own copy of {1} to change', child.title, tag),
  );
};

export const ownNodeFile = async (
  services: CopyServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: { node: string; isAsking: boolean; isWhole?: boolean },
): Promise<CopyOutcome> => {
  const node = built.graph.nodes.find((each) => each.id === request.node);
  const seen = node && getNodeDefinition(built, node);

  if (!node?.place || !seen || (node.kind !== 'object' && node.kind !== 'module' && node.kind !== 'definition')) {
    return { kind: 'refused', reason: vscode.l10n.t('That node has no block in a file to make your own') };
  }
  if (!node.place.isReadOnly) {
    return { kind: 'refused', reason: vscode.l10n.t('{0} is in {1}, which can be written already', node.title, node.place.path) };
  }

  const outcome = await ownDefinitionFile(services, { ...seen, name: node.title, path: node.place.path }, from, {
    isAsking: request.isAsking,
    isWhole: request.isWhole,
    line: node.place.line,
    isGraphObject: node.kind !== 'definition',
  });

  return outcome.kind === 'applied' && !request.isWhole ? { ...outcome, node: node.id } : outcome;
};
