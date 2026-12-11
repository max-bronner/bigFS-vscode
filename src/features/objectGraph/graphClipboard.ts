import * as vscode from 'vscode';
import path from 'path';
import { findFileEditConflict } from '../../core/fileEdits';
import type { FileEdit } from '../../core/fileEdits';
import type { SageBlock, SageDocument } from '../../formats/ini/sageIniParser';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import { findLoadingFolder } from '../../game/install/legendLoads';
import { duplicateDefinition } from '../../game/objects/duplicateDefinition';
import { findSeenBlock, planFieldEdit, planObjectBlockEdit } from '../../game/objects/objectBlockEdits';
import { getDefinitionNodeId, listNodeSections } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphNode } from '../../game/objects/objectGraph';
import {
  MODULE_TAG_PATTERN,
  findBlockPath,
  isChildParent,
  listBlockTags,
  planBlockDuplicate,
  planBlockPaste,
  planDefinitionDelete,
  planModuleTagRename,
  readPastedText,
  readSectionTag,
  reindentBlock,
} from '../../game/objects/planBlockPaste';
import type { PastedBlock } from '../../game/objects/planBlockPaste';
import {
  checkCopyName,
  describePlacement,
  planDefinitionCopy,
  suggestCopyName,
} from '../../game/objects/planDefinitionCopy';
import { checkNewName, findHeaderName, planDefinitionRename } from '../../game/objects/planDefinitionRename';
import type { RenamedFile } from '../../game/objects/planDefinitionRename';
import { applyFileEdits } from '../../platform/applyFileEdits';
import { getGamePath } from '../../services/archives/findFileVersions';
import { listInheritedModuleTags } from '../../services/ini/effectiveObject';
import type { SageIniDocuments } from '../../services/ini/sageIniDocuments';
import { choosePlacement, checkTargetName, findTakenName, pickWriteTarget, readPlacementHolder } from './copyDefinitionIntoMod';
import { findCommonGamePath, openModGame, readCopyTarget, readModLoads } from '../../services/archives/modGame';
import { writeModEdits } from '../../services/archives/writeModEdits';
import type { CopyOutcome, CopyServices, UnwrittenOutcome } from './copyDefinitionIntoMod';
import { getTargetPrefix } from './writeTarget';

export interface GraphTextServices extends CopyServices {
  documents: SageIniDocuments;
}

export interface ReferencePlace {
  path: string;
  line: number;
  title: string;
  isReadOnly: boolean;
}

interface EditedFile {
  uri: vscode.Uri;
  version: number;
  lines: string[];
  parsed: SageDocument;
}

const refuse = (reason: string): UnwrittenOutcome => ({ kind: 'refused', reason });

const describePath = (uri: vscode.Uri) =>
  uri.scheme === 'file' ? vscode.workspace.asRelativePath(uri) : uri.path.replace(/^\//, '');

const describeReadOnly = (uri: vscode.Uri) =>
  vscode.l10n.t('{0} is read-only: edit it in your mod first (Edit in mod…)', describePath(uri));

const openEditedFile = async ({ documents }: GraphTextServices, uri: vscode.Uri): Promise<EditedFile> => {
  const document = await vscode.workspace.openTextDocument(uri);
  const { version } = document;
  const lines = document.getText().split(/\r?\n/);

  return { uri, version, lines, parsed: await documents.parse(document) };
};

const findNode = ({ graph }: BuiltObjectGraph, id: string | undefined) => graph.nodes.find((each) => each.id === id);

const isObjectNode = (node: GraphNode) => node.namespace === 'Object' && (node.kind === 'object' || node.kind === 'definition');

const findNodeBlocks = (built: BuiltObjectGraph, node: GraphNode, file: EditedFile, section?: string): SageBlock[] | undefined => {
  const seen = built.snapshots[node.id];
  const top = seen && findSeenBlock(file.lines, file.parsed, seen);
  const line = section === undefined ? node.place?.line : listNodeSections(node).find((each) => each.id === section)?.line;

  return top && line !== undefined ? findBlockPath(top, line) : undefined;
};

const listTakenTags = async ({ documents, index }: GraphTextServices, file: EditedFile, object: SageBlock) => {
  const name = object.name?.trim().split(/\s+/)[0]?.toLowerCase();
  const children = file.parsed.blocks.filter(
    (block) => block.keyword.toLowerCase() === 'childobject' && block.name?.trim().split(/\s+/)[1]?.toLowerCase() === name,
  );

  return new Set([
    ...[object, ...children].flatMap((block) => [...listBlockTags(block)]),
    ...(await listInheritedModuleTags(documents, index, file.uri, object.startLine)).map((tag) => tag.toLowerCase()),
  ]);
};

const writeEdits = async ({ archives, isDryRun }: GraphTextServices, edits: readonly FileEdit[], label: string): Promise<'applied' | UnwrittenOutcome> => {
  const blocked = edits.find((each) => archives.isReadOnlyUri(vscode.Uri.parse(each.uri)));

  if (blocked) {
    return refuse(describeReadOnly(vscode.Uri.parse(blocked.uri)));
  }
  if (isDryRun) {
    return findFileEditConflict(edits) ? refuse(vscode.l10n.t('The change could not be applied')) : 'applied';
  }

  const result = await applyFileEdits(edits, label);

  if (result === 'stale') {
    return { kind: 'stale' };
  }
  return result === 'applied' ? 'applied' : refuse(vscode.l10n.t('The change could not be applied'));
};

const toApplied = (edits: readonly FileEdit[], text: string, node?: string): CopyOutcome => {
  const first = edits.find((each) => each.kind === 'edit');
  const flash = first?.kind === 'edit' ? { uri: first.uri, line: first.edit.line } : { uri: edits[0]?.uri ?? '', line: 0 };

  return {
    kind: 'applied',
    text,
    where: vscode.l10n.t('{0}, line {1}', describePath(vscode.Uri.parse(flash.uri)), flash.line + 1),
    edits,
    flash,
    node: node ?? '',
  };
};

export const readNodeText = async (
  services: GraphTextServices,
  built: BuiltObjectGraph,
  request: { node: string; section?: string },
): Promise<{ title: string; text: string } | string> => {
  const node = findNode(built, request.node);

  if (!node?.place || node.kind === 'file' || node.kind === 'missing') {
    return vscode.l10n.t('Only an object, a block or a definition can be copied');
  }

  const file = await services.parses.getFile(vscode.Uri.parse(node.place.uri));
  const blocks = file && findNodeBlocks(built, node, { uri: vscode.Uri.parse(node.place.uri), version: 0, ...file }, request.section);
  const block = blocks?.[blocks.length - 1];

  if (!file || !block) {
    return vscode.l10n.t('The file changed since the graph was drawn');
  }

  const section = request.section === undefined ? undefined : listNodeSections(node).find((each) => each.id === request.section);
  const title = section ? [section.keyword, section.name].filter(Boolean).join(' ') : node.title;

  const lines = file.lines.slice(block.startLine, block.endLine + 1);
  const base = /^[ \t]*/.exec(lines[0])![0];

  return { title, text: lines.map((line) => (line.startsWith(base) ? line.slice(base.length) : line.trimStart())).join('\r\n') };
};

interface NewDefinitionsRequest {
  name?: string;
  sourceUri?: vscode.Uri;
  isRenaming: boolean;
  label: string;
}

const addDefinitionsToMod = async (
  services: GraphTextServices,
  from: vscode.Uri,
  blocks: readonly PastedBlock[],
  request: NewDefinitionsRequest,
): Promise<CopyOutcome> => {
  const { archives } = services;
  const isAsking = request.name === undefined;

  if (request.name !== undefined && blocks.length !== 1) {
    return refuse(vscode.l10n.t('A name can be given for one definition only'));
  }

  const picked = await pickWriteTarget(services, from, isAsking);

  if (!('mod' in picked)) {
    return picked;
  }

  const { mod } = picked;
  const game = await openModGame(services, mod);
  const { root, isModFile } = game;
  const loads = await readModLoads(game);
  const chosen = new Set<string>();
  const byPlacement = new Map<string, { names: string[]; lines: string[][]; namespace: string }>();

  for (const block of blocks) {
    const namespace = toCanonicalNamespace(block.keyword);
    const oldName = block.name?.trim().split(/\s+/)[0] ?? '';
    const findTaken = findTakenName(services, namespace);
    const isTaken = (name: string) => (chosen.has(`${namespace}:${name}`.toLowerCase()) ? vscode.l10n.t('this paste') : findTaken(name));
    const entryPath = request.sourceUri ? getGamePath(archives, request.sourceUri) : findCommonGamePath(services, namespace, from);

    if (!entryPath) {
      return refuse(vscode.l10n.t('No file the game loads holds a {0}, so bigFS cannot tell where the game reads one from', block.keyword));
    }

    const loadingFolder = findLoadingFolder(entryPath, loads);
    const checkName = (value: string) => checkCopyName(value, namespace, isTaken, loadingFolder !== undefined);
    let name = oldName;

    const isOldTaken = !!isTaken(oldName);

    if (request.isRenaming || isOldTaken || isAsking) {
      const typed =
        request.name ??
        (await vscode.window.showInputBox({
          title: request.isRenaming
            ? vscode.l10n.t('Duplicate of {0}', oldName)
            : isOldTaken
              ? vscode.l10n.t('{0} {1} exists already', block.keyword, oldName)
              : vscode.l10n.t('Paste {0} {1}', block.keyword, oldName),
          prompt: vscode.l10n.t('Name of the new {0} in the mod', namespace),
          value: request.isRenaming || isOldTaken ? suggestCopyName(oldName, getTargetPrefix(mod), isTaken) : oldName,
          validateInput: checkName,
        }));

      if (!typed) {
        return { kind: 'cancelled' };
      }

      const problem = checkName(typed);

      if (problem) {
        return refuse(problem);
      }
      name = typed;
    }
    chosen.add(`${namespace}:${name}`.toLowerCase());

    const lines = name === oldName ? block.lines : duplicateDefinition(block.lines, 0, block.lines.length - 1, name).lines;
    const placement = await choosePlacement(game, { entryPath, loadingFolder }, name, isAsking);

    if (!placement) {
      return { kind: 'cancelled' };
    }

    const group = byPlacement.get(placement) ?? { names: [], lines: [], namespace };

    group.names.push(name);
    group.lines.push(lines);
    byPlacement.set(placement, group);
  }

  const planned: FileEdit[] = [];
  let first: { uri: string; namespace: string; name: string } | undefined;

  for (const [placement, group] of byPlacement) {
    const holder = await readPlacementHolder(root, placement, isModFile);

    if (holder.kind === 'game' && isAsking) {
      const answer = await vscode.window.showWarningMessage(
        vscode.l10n.t("Copy the game's whole {0} into the mod?", path.posix.basename(placement)),
        { modal: true, detail: vscode.l10n.t('Writing {0} into the mod {1}.', group.names.join(', '), describePlacement(placement, holder)) },
        vscode.l10n.t('Copy'),
      );

      if (!answer) {
        return { kind: 'cancelled' };
      }
    }

    const target = await readCopyTarget(mod, game, placement);

    if (typeof target === 'string') {
      return refuse(target);
    }

    const held = group.names.map((name) => checkTargetName(target, placement, group.namespace, name)).find(Boolean);

    if (held) {
      return refuse(held);
    }

    const last = group.lines[group.lines.length - 1];
    const before = group.lines.slice(0, -1).flatMap((lines, at) => (at ? ['', ...lines] : lines));
    const edits = planDefinitionCopy({
      mode: 'override',
      name: group.names[group.names.length - 1],
      definition: { lines: last, startLine: 0, endLine: last.length - 1 },
      target,
      rewired: [],
      before,
    });

    if (typeof edits === 'string') {
      return refuse(edits);
    }
    planned.push(...edits);
    first ??= { uri: target.uri, namespace: group.namespace, name: group.names[0] };
  }

  const written = await writeModEdits(services, mod, planned, request.label, isAsking);

  if (written !== 'applied') {
    return written;
  }

  const names = [...byPlacement.values()].flatMap((group) => group.names);
  const places = [...byPlacement.keys()].join(', ');

  return {
    kind: 'applied',
    text:
      names.length === 1
        ? vscode.l10n.t('Added {0} to the mod, in {1}', names[0], places)
        : vscode.l10n.t('Added {0} to the mod, in {1}', names.join(', '), places),
    where: places,
    edits: planned,
    flash: { uri: first!.uri, line: 0 },
    node: getDefinitionNodeId(first!.namespace, first!.name),
  };
};

export interface PasteRequest {
  text: string;
  target?: string;
  section?: string;
  name?: string;
  sourceUri?: vscode.Uri;
}

export const pasteIntoGraph = async (
  services: GraphTextServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: PasteRequest,
): Promise<CopyOutcome> => {
  const target = request.target === undefined ? built.graph.nodes[0] : findNode(built, request.target);

  if (!target?.place || target.kind === 'file' || target.kind === 'missing') {
    return refuse(vscode.l10n.t('Paste into an object, a block or a definition'));
  }

  const uri = vscode.Uri.parse(target.place.uri);
  const file = await openEditedFile(services, uri);
  const blocks = findNodeBlocks(built, target, file, request.section);

  if (!blocks) {
    return { kind: 'stale' };
  }

  const schema = await services.documents.getSchema();
  let reason: string | undefined;

  for (let depth = blocks.length; depth > 0; depth--) {
    const parent = blocks[depth - 1];
    const read = readPastedText(request.text, schema, blocks.slice(0, depth).map((block) => file.lines[block.startLine]));

    if (read.kind === 'definitions') {
      return addDefinitionsToMod(services, from, read.blocks, {
        name: request.name,
        sourceUri: request.sourceUri,
        isRenaming: false,
        label: vscode.l10n.t('Paste'),
      });
    }
    if (read.kind === 'refused') {
      reason ??= read.reason;
      continue;
    }
    if (services.archives.isReadOnlyUri(uri)) {
      return refuse(describeReadOnly(uri));
    }

    const taken = read.blocks.some((block) => block.modules.length) ? await listTakenTags(services, file, blocks[0]) : new Set<string>();
    const edit = planBlockPaste(file.lines, file.parsed, parent, read.blocks, taken);

    if (typeof edit === 'string') {
      return refuse(edit);
    }

    const edits: FileEdit[] = [{ kind: 'edit', uri: uri.toString(), version: file.version, edit }];
    const written = await writeEdits(services, edits, vscode.l10n.t('Paste'));

    if (written !== 'applied') {
      return written;
    }

    const into = depth === 1 ? target.title : [parent.keyword, parent.name].filter(Boolean).join(' ');

    return toApplied(
      edits,
      read.blocks.length === 1
        ? vscode.l10n.t('Pasted {0} into {1}', read.blocks[0].keyword, into)
        : vscode.l10n.t('Pasted {0} blocks into {1}', read.blocks.length, into),
    );
  }
  return refuse(reason ?? vscode.l10n.t('The clipboard holds no whole INI blocks'));
};

export const duplicateNode = async (
  services: GraphTextServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: { node: string; section?: string; name?: string },
): Promise<CopyOutcome> => {
  const node = findNode(built, request.node);

  if (!node?.place || node.kind === 'file' || node.kind === 'missing') {
    return refuse(vscode.l10n.t('Only an object, a block or a definition can be duplicated'));
  }

  const uri = vscode.Uri.parse(node.place.uri);
  const file = await openEditedFile(services, uri);
  const blocks = findNodeBlocks(built, node, file, request.section);
  const block = blocks?.[blocks.length - 1];

  if (!blocks || !block) {
    return { kind: 'stale' };
  }
  if (blocks.length === 1) {
    return addDefinitionsToMod(
      services,
      from,
      [{ keyword: block.keyword, name: block.name, lines: file.lines.slice(block.startLine, block.endLine + 1), modules: [] }],
      { name: request.name, sourceUri: uri, isRenaming: true, label: vscode.l10n.t('Duplicate of {0}', node.title) },
    );
  }
  if (services.archives.isReadOnlyUri(uri)) {
    return refuse(describeReadOnly(uri));
  }

  const edit = planBlockDuplicate(file.lines, block, await listTakenTags(services, file, blocks[0]));

  if (typeof edit === 'string') {
    return refuse(edit);
  }

  const edits: FileEdit[] = [{ kind: 'edit', uri: uri.toString(), version: file.version, edit }];
  const title = [block.keyword, block.moduleType ?? block.name].filter(Boolean).join(' ');
  const written = await writeEdits(services, edits, vscode.l10n.t('Duplicate of {0}', title));

  return written === 'applied' ? toApplied(edits, vscode.l10n.t('Duplicated {0}', title)) : written;
};

export const listReferencePlaces = async (
  { index, parses, archives }: GraphTextServices,
  node: GraphNode,
  from: vscode.Uri,
): Promise<ReferencePlace[]> => {
  if (!node.namespace) {
    return [];
  }

  const places = new Map<string, ReferencePlace>();

  for (const use of index.findReferences(node.namespace, node.title, from)) {
    const owner = (await parses.get(use.uri))?.blocks.find((block) => block.startLine <= use.line && use.line <= block.endLine);
    const isOwn = use.uri.toString() === node.place?.uri && owner?.startLine === node.place.line;
    const key = `${use.uri.toString()}#${owner?.startLine ?? use.line}`;

    if (!isOwn && !places.has(key)) {
      places.set(key, {
        path: describePath(use.uri),
        line: use.line,
        title: owner ? [owner.keyword, owner.name?.split(/\s+/)[0]].filter(Boolean).join(' ') : use.field,
        isReadOnly: archives.isReadOnlyUri(use.uri),
      });
    }
  }
  return [...places.values()];
};

export const deleteDefinition = async (
  services: GraphTextServices,
  built: BuiltObjectGraph,
  request: { node: string },
): Promise<CopyOutcome> => {
  const node = findNode(built, request.node);

  if (node?.kind === 'object') {
    return refuse(vscode.l10n.t('That is the graph\'s own object: delete it in the text'));
  }
  if (node?.kind !== 'definition' || !node.place) {
    return refuse(vscode.l10n.t('That node is not a definition of the graph'));
  }

  const uri = vscode.Uri.parse(node.place.uri);

  if (services.archives.isReadOnlyUri(uri)) {
    return refuse(describeReadOnly(uri));
  }

  const file = await openEditedFile(services, uri);
  const block = findNodeBlocks(built, node, file)?.[0];

  if (!block) {
    return { kind: 'stale' };
  }

  const edit = planDefinitionDelete(file.lines, block);

  if (typeof edit === 'string') {
    return refuse(edit);
  }

  const edits: FileEdit[] = [{ kind: 'edit', uri: uri.toString(), version: file.version, edit }];
  const written = await writeEdits(services, edits, vscode.l10n.t('Delete {0}', node.title));

  return written === 'applied' ? toApplied(edits, vscode.l10n.t('Deleted {0}', node.title)) : written;
};

const renameModuleTag = async (
  services: GraphTextServices,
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
  const taken = await listTakenTags(services, file, blocks[0]);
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
  const written = await writeEdits(services, edits, vscode.l10n.t('Rename {0}', oldTag));

  return written === 'applied' ? toApplied(edits, vscode.l10n.t('Renamed {0} to {1}', oldTag, typed)) : written;
};

export const renameNode = async (
  services: GraphTextServices,
  built: BuiltObjectGraph,
  from: vscode.Uri,
  request: { node: string; name?: string; leaveBroken?: boolean; isAsking?: boolean },
  onRenamed?: (name: string) => void,
): Promise<CopyOutcome> => {
  const { archives, index } = services;
  const node = findNode(built, request.node);

  if (node?.kind === 'module' && node.moduleTag && node.place) {
    return renameModuleTag(services, built, node, request.name);
  }
  if ((node?.kind !== 'definition' && node?.kind !== 'object') || !node.place || !node.namespace) {
    return refuse(vscode.l10n.t('Only a definition, the object or a tagged block can be renamed'));
  }

  const uri = vscode.Uri.parse(node.place.uri);

  if (archives.isReadOnlyUri(uri)) {
    return refuse(describeReadOnly(uri));
  }

  const { namespace, title: oldName } = node;
  const isTaken = (value: string) => index.findDefinitions(namespace, value).length > 0;
  const check = (value: string) => checkNewName(value, oldName, namespace, isTaken);
  const typed =
    request.name ??
    (await vscode.window.showInputBox({
      title: vscode.l10n.t('Rename {0}', oldName),
      prompt: vscode.l10n.t('The header and every name referring to it in the files of the mod change'),
      value: oldName,
      validateInput: check,
    }));

  if (!typed) {
    return { kind: 'cancelled' };
  }

  const problem = check(typed);

  if (problem) {
    return refuse(problem);
  }

  await index.syncOpenDocuments();

  const uses = index.findReferences(namespace, oldName, from);
  const locked = uses.filter((use) => archives.isReadOnlyUri(use.uri));

  if (locked.length && !request.leaveBroken) {
    const listed = [...new Set(locked.map((use) => describePath(use.uri)))];
    const detail = vscode.l10n.t(
      "{0} names in the game's files keep {1} and would name nothing once it is renamed: {2}. Make your own version of those files first to rename them too.",
      locked.length,
      oldName,
      listed.slice(0, 8).join(', ') + (listed.length > 8 ? vscode.l10n.t(' and {0} more', listed.length - 8) : ''),
    );

    if (request.isAsking === false) {
      return refuse(detail);
    }

    const leave = vscode.l10n.t('Rename and Leave Them');
    const answer = await vscode.window.showWarningMessage(vscode.l10n.t('Rename {0} to {1}?', oldName, typed), { modal: true, detail }, leave);

    if (answer !== leave) {
      return { kind: 'cancelled' };
    }
  }

  const file = await openEditedFile(services, uri);
  const block = findNodeBlocks(built, node, file)?.[0];
  const header = block && findHeaderName(file.lines, block.startLine);

  if (!header) {
    return { kind: 'stale' };
  }

  const files = new Map<string, RenamedFile>([[uri.toString(), { uri: uri.toString(), version: file.version, lines: file.lines, names: [header] }]]);

  for (const use of uses.filter((each) => !archives.isReadOnlyUri(each.uri))) {
    const key = use.uri.toString();

    if (!files.has(key)) {
      const opened = await openEditedFile(services, use.uri);

      files.set(key, { uri: key, version: opened.version, lines: opened.lines, names: [] });
    }

    const held = files.get(key)!;

    files.set(key, { ...held, names: [...held.names, { line: use.line, start: use.start, end: use.end }] });
  }

  const edits = planDefinitionRename([...files.values()], oldName, typed);

  if (typeof edits === 'string') {
    return refuse(edits);
  }

  const written = await writeEdits(services, edits, vscode.l10n.t('Rename {0}', oldName));

  if (written !== 'applied') {
    return written;
  }
  onRenamed?.(typed);

  const count = edits.length - 1;

  return toApplied(
    edits,
    count === 1
      ? vscode.l10n.t('Renamed {0} to {1} and 1 name referring to it', oldName, typed)
      : vscode.l10n.t('Renamed {0} to {1} and {2} names referring to it', oldName, typed, count),
    getDefinitionNodeId(namespace, typed),
  );
};

export const moveModule = async (
  services: GraphTextServices,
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
  const edit = planBlockPaste(target.lines, target.parsed, object, [module], await listTakenTags(services, target, object));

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

  const written = await writeEdits(
    services,
    edits,
    request.mode === 'move' ? vscode.l10n.t('Move {0} to {1}', node.title, to.title) : vscode.l10n.t('Copy {0} to {1}', node.title, to.title),
  );

  if (written !== 'applied') {
    return written;
  }
  return toApplied(
    edits,
    request.mode === 'move' ? vscode.l10n.t('Moved {0} to {1}', node.title, to.title) : vscode.l10n.t('Copied {0} to {1}', node.title, to.title),
  );
};

export const writeChildModule = async (
  services: GraphTextServices,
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
    const planned = planBlockPaste(target.lines, target.parsed, object, [wrapper], await listTakenTags(services, target, object));

    if (typeof planned === 'string') {
      return refuse(planned);
    }
    edit = planned;
  }

  const edits: FileEdit[] = [{ kind: 'edit', uri: childUri.toString(), version: target.version, edit }];
  const written = await writeEdits(
    services,
    edits,
    request.mode === 'remove' ? vscode.l10n.t('Remove {0} from {1}', tag, child.title) : vscode.l10n.t('Replace {0} in {1}', tag, child.title),
  );

  if (written !== 'applied') {
    return written;
  }
  return toApplied(
    edits,
    request.mode === 'remove'
      ? vscode.l10n.t('{0} no longer has {1} of {2}', child.title, tag, parent.title)
      : vscode.l10n.t('{0} now has its own copy of {1} to change', child.title, tag),
  );
};
