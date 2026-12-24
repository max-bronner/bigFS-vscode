import * as vscode from 'vscode';
import path from 'path';
import { findFileEditConflict } from '../../core/fileEdits';
import type { FileEdit } from '../../core/fileEdits';
import type { SageBlock, SageDocument } from '../../formats/ini/sageIniParser';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import { findLoadingFolder } from '../../game/install/legendLoads';
import { duplicateDefinition } from '../../game/objects/duplicateDefinition';
import type { ObjectSnapshot } from '../../game/objects/objectBlockEdits';
import { findSeenBlock } from '../../game/objects/objectBlockEdits';
import { getDefinitionNodeId } from '../../game/objects/objectGraph';
import {
  findBlockPath,
  listBlockTags,
  planBlockDuplicate,
  planBlockPaste,
  planDefinitionDelete,
  readPastedText,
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
import { getGamePath } from '../archives/findFileVersions';
import { listInheritedModuleTags } from '../ini/effectiveObject';
import type { SageIniDocuments } from '../ini/sageIniDocuments';
import type { FxFiles } from '../fx/createFxFiles';
import type { FxDraft } from '../fx/fxDraft';
import { choosePlacement, checkTargetName, findTakenName, pickWriteTarget, readPlacementHolder } from './copyDefinitionIntoMod';
import { findCommonGamePath, openModGame, readCopyTarget, readModLoads } from '../archives/modGame';
import { writeModEdits } from '../archives/writeModEdits';
import type { CopyOutcome, CopyServices, UnwrittenOutcome } from './copyDefinitionIntoMod';
import type { SeenDefinition } from './readSeenDefinition';
import { getTargetPrefix } from './writeTarget';

export interface DefinitionEditServices extends CopyServices {
  documents: SageIniDocuments;
  draft?: FxDraft;
  fxFiles?: FxFiles;
}

export interface ReferencePlace {
  path: string;
  line: number;
  title: string;
  isReadOnly: boolean;
}

export interface EditedFile {
  uri: vscode.Uri;
  version: number;
  lines: string[];
  parsed: SageDocument;
}

const refuse = (reason: string): UnwrittenOutcome => ({ kind: 'refused', reason });

const describePath = (uri: vscode.Uri) =>
  uri.scheme === 'file' ? vscode.workspace.asRelativePath(uri) : uri.path.replace(/^\//, '');

export const describeReadOnly = (uri: vscode.Uri) =>
  vscode.l10n.t('{0} is read-only: edit it in your mod first (Edit in mod…)', describePath(uri));

export const openEditedFile = async ({ documents }: DefinitionEditServices, uri: vscode.Uri): Promise<EditedFile> => {
  const document = await vscode.workspace.openTextDocument(uri);
  const { version } = document;
  const lines = document.getText().split(/\r?\n/);

  return { uri, version, lines, parsed: await documents.parse(document) };
};

export const findSeenBlocks = (snapshot: ObjectSnapshot | undefined, file: Pick<EditedFile, 'lines' | 'parsed'>, line: number | undefined): SageBlock[] | undefined => {
  const top = snapshot && findSeenBlock(file.lines, file.parsed, snapshot);

  return top && line !== undefined ? findBlockPath(top, line) : undefined;
};

export const listTakenModuleTags = async ({ documents, index }: DefinitionEditServices, file: EditedFile, object: SageBlock) => {
  const name = object.name?.trim().split(/\s+/)[0]?.toLowerCase();
  const children = file.parsed.blocks.filter(
    (block) => block.keyword.toLowerCase() === 'childobject' && block.name?.trim().split(/\s+/)[1]?.toLowerCase() === name,
  );

  return new Set([
    ...[object, ...children].flatMap((block) => [...listBlockTags(block)]),
    ...(await listInheritedModuleTags(documents, index, file.uri, object.startLine)).map((tag) => tag.toLowerCase()),
  ]);
};

export const writeFileEdits = async ({ archives, isDryRun }: DefinitionEditServices, edits: readonly FileEdit[], label: string): Promise<'applied' | UnwrittenOutcome> => {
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

export const toAppliedOutcome = (edits: readonly FileEdit[], text: string, node?: string): CopyOutcome => {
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

export const readBlockText = async (services: DefinitionEditServices, seen: SeenDefinition, line: number): Promise<{ text: string } | string> => {
  const file = await services.parses.getFile(seen.uri);
  const blocks = file && findSeenBlocks(seen.snapshot, file, line);
  const block = blocks?.[blocks.length - 1];

  if (!file || !block) {
    return vscode.l10n.t('The file changed since it was read');
  }

  const lines = file.lines.slice(block.startLine, block.endLine + 1);
  const base = /^[ \t]*/.exec(lines[0])![0];

  return { text: lines.map((each) => (each.startsWith(base) ? each.slice(base.length) : each.trimStart())).join('\r\n') };
};

interface NewDefinitionsRequest {
  name?: string;
  sourceUri?: vscode.Uri;
  isRenaming: boolean;
  label: string;
}

const addDefinitionsToMod = async (
  services: DefinitionEditServices,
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
  name?: string;
  sourceUri?: vscode.Uri;
}

export const pasteIntoBlock = async (
  services: DefinitionEditServices,
  seen: SeenDefinition,
  line: number,
  from: vscode.Uri,
  request: PasteRequest,
): Promise<CopyOutcome> => {
  const { uri } = seen;
  const file = await openEditedFile(services, uri);
  const blocks = findSeenBlocks(seen.snapshot, file, line);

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

    const taken = read.blocks.some((block) => block.modules.length) ? await listTakenModuleTags(services, file, blocks[0]) : new Set<string>();
    const edit = planBlockPaste(file.lines, file.parsed, parent, read.blocks, taken);

    if (typeof edit === 'string') {
      return refuse(edit);
    }

    const edits: FileEdit[] = [{ kind: 'edit', uri: uri.toString(), version: file.version, edit }];
    const written = await writeFileEdits(services, edits, vscode.l10n.t('Paste'));

    if (written !== 'applied') {
      return written;
    }

    const into = depth === 1 ? seen.name : [parent.keyword, parent.name].filter(Boolean).join(' ');

    return toAppliedOutcome(
      edits,
      read.blocks.length === 1
        ? vscode.l10n.t('Pasted {0} into {1}', read.blocks[0].keyword, into)
        : vscode.l10n.t('Pasted {0} blocks into {1}', read.blocks.length, into),
    );
  }
  return refuse(reason ?? vscode.l10n.t('The clipboard holds no whole INI blocks'));
};

export const duplicateBlock = async (
  services: DefinitionEditServices,
  seen: SeenDefinition,
  line: number,
  from: vscode.Uri,
  request: { name?: string },
): Promise<CopyOutcome> => {
  const { uri } = seen;
  const file = await openEditedFile(services, uri);
  const blocks = findSeenBlocks(seen.snapshot, file, line);
  const block = blocks?.[blocks.length - 1];

  if (!blocks || !block) {
    return { kind: 'stale' };
  }
  if (blocks.length === 1) {
    return addDefinitionsToMod(
      services,
      from,
      [{ keyword: block.keyword, name: block.name, lines: file.lines.slice(block.startLine, block.endLine + 1), modules: [] }],
      { name: request.name, sourceUri: uri, isRenaming: true, label: vscode.l10n.t('Duplicate of {0}', seen.name) },
    );
  }
  if (services.archives.isReadOnlyUri(uri)) {
    return refuse(describeReadOnly(uri));
  }

  const edit = planBlockDuplicate(file.lines, block, await listTakenModuleTags(services, file, blocks[0]));

  if (typeof edit === 'string') {
    return refuse(edit);
  }

  const edits: FileEdit[] = [{ kind: 'edit', uri: uri.toString(), version: file.version, edit }];
  const title = [block.keyword, block.moduleType ?? block.name].filter(Boolean).join(' ');
  const written = await writeFileEdits(services, edits, vscode.l10n.t('Duplicate of {0}', title));

  return written === 'applied' ? toAppliedOutcome(edits, vscode.l10n.t('Duplicated {0}', title)) : written;
};

export const listReferencePlaces = async (
  { index, parses, archives }: DefinitionEditServices,
  seen: Pick<SeenDefinition, 'namespace' | 'name' | 'uri' | 'snapshot'>,
  from: vscode.Uri,
): Promise<ReferencePlace[]> => {
  const places = new Map<string, ReferencePlace>();

  for (const use of index.findReferences(seen.namespace, seen.name, from)) {
    const owner = (await parses.get(use.uri))?.blocks.find((block) => block.startLine <= use.line && use.line <= block.endLine);
    const isOwn = use.uri.toString() === seen.uri.toString() && owner?.startLine === seen.snapshot.startLine;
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

export const deleteDefinition = async (services: DefinitionEditServices, seen: SeenDefinition): Promise<CopyOutcome> => {
  const { uri } = seen;

  if (services.archives.isReadOnlyUri(uri)) {
    return refuse(describeReadOnly(uri));
  }

  const file = await openEditedFile(services, uri);
  const block = findSeenBlocks(seen.snapshot, file, seen.snapshot.startLine)?.[0];

  if (!block) {
    return { kind: 'stale' };
  }

  const edit = planDefinitionDelete(file.lines, block);

  if (typeof edit === 'string') {
    return refuse(edit);
  }

  const edits: FileEdit[] = [{ kind: 'edit', uri: uri.toString(), version: file.version, edit }];
  const written = await writeFileEdits(services, edits, vscode.l10n.t('Delete {0}', seen.name));

  return written === 'applied' ? toAppliedOutcome(edits, vscode.l10n.t('Deleted {0}', seen.name)) : written;
};

export interface RenameRequest {
  name?: string;
  leaveBroken?: boolean;
  isAsking?: boolean;
}

export const renameDefinition = async (
  services: DefinitionEditServices,
  seen: SeenDefinition,
  from: vscode.Uri,
  request: RenameRequest,
  onRenamed?: (name: string) => void,
): Promise<CopyOutcome> => {
  const { archives, index } = services;
  const { uri, namespace, name: oldName } = seen;

  if (archives.isReadOnlyUri(uri)) {
    return refuse(describeReadOnly(uri));
  }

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
  const block = findSeenBlocks(seen.snapshot, file, seen.snapshot.startLine)?.[0];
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

  const written = await writeFileEdits(services, edits, vscode.l10n.t('Rename {0}', oldName));

  if (written !== 'applied') {
    return written;
  }
  onRenamed?.(typed);

  const count = edits.length - 1;

  return toAppliedOutcome(
    edits,
    count === 1
      ? vscode.l10n.t('Renamed {0} to {1} and 1 name referring to it', oldName, typed)
      : vscode.l10n.t('Renamed {0} to {1} and {2} names referring to it', oldName, typed, count),
    getDefinitionNodeId(namespace, typed),
  );
};

