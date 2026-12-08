import { forEachBlock, parseSageIni, stripComment, tokenize } from '../../formats/ini/sageIniParser';
import type { SageBlock, SageDocument } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import type { LineEdit } from '../../core/lineEdit';
import { l10n } from '../../core/l10n';
import { chooseModuleTag, findChildIndent } from './objectBlockEdits';
import { MODULE_SLOTS, isCommentLine, listDirectFields } from './objectBlocks';
import { listNodeRows } from './objectGraph';
import type { GraphNode, GraphSection, ObjectGraph } from './objectGraph';

export const MAX_PASTED_LINES = 20000;

export interface PastedModule {
  line: number;
  moduleType: string;
  moduleTag: string;
}

export interface PastedBlock {
  keyword: string;
  name?: string;
  lines: string[];
  modules: PastedModule[];
}

export type PastedText =
  | { kind: 'definitions'; blocks: PastedBlock[] }
  | { kind: 'nested'; blocks: PastedBlock[] }
  | { kind: 'refused'; reason: string };

const indentOf = (line: string) => /^\s*/.exec(line)![0];

const isContentLine = (line: string) => stripComment(line).trim() !== '';

const isModuleSlot = (keyword: string) => MODULE_SLOTS.some((slot) => slot.toLowerCase() === keyword.toLowerCase());

const toPastedBlock = (lines: readonly string[], block: SageBlock): PastedBlock => {
  const modules: PastedModule[] = [];

  forEachBlock([block], (each) => {
    if (isModuleSlot(each.keyword) && each.moduleTag && each.moduleType) {
      modules.push({ line: each.startLine - block.startLine, moduleType: each.moduleType, moduleTag: each.moduleTag });
    }
  });
  return { keyword: block.keyword, name: block.name, lines: lines.slice(block.startLine, block.endLine + 1), modules };
};

const checkWholeBlocks = (
  lines: readonly string[],
  parsed: SageDocument,
  blocks: readonly SageBlock[],
  first: number,
  last: number,
): string | undefined => {
  const unknown = blocks.find((block) => !parsed.statements.find((each) => each.line === block.startLine)?.isKnown);

  if (unknown) {
    return l10n.t('{0} is not a block the game reads there', unknown.keyword);
  }

  const open = blocks.find((block) => !block.isClosed);

  if (open) {
    return l10n.t('{0} has no End', open.keyword);
  }
  for (let line = first; line <= last; line++) {
    if (isContentLine(lines[line]) && !blocks.some((block) => block.startLine <= line && line <= block.endLine)) {
      return l10n.t('Line {0} is not inside a block: copy whole blocks, from a header line to its End', line - first + 1);
    }
  }
  return undefined;
};

export const readPastedText = (text: string, schema: SageIniSchema, headers: readonly string[] = []): PastedText => {
  const lines = text.split(/\r?\n/);

  while (lines.length && !lines[lines.length - 1].trim()) {
    lines.pop();
  }
  if (!lines.some(isContentLine)) {
    return { kind: 'refused', reason: l10n.t('The clipboard holds no INI text') };
  }
  if (lines.length > MAX_PASTED_LINES) {
    return { kind: 'refused', reason: l10n.t('The clipboard holds more than {0} lines', MAX_PASTED_LINES) };
  }

  const top = parseSageIni(lines, schema);
  const topProblem = top.strayEnds.length
    ? l10n.t('Line {0} ends a block that was not begun', top.strayEnds[0] + 1)
    : checkWholeBlocks(lines, top, top.blocks, 0, lines.length - 1);

  if (!topProblem && top.blocks.every((block) => block.name?.trim())) {
    return { kind: 'definitions', blocks: top.blocks.map((block) => toPastedBlock(lines, block)) };
  }
  if (!headers.length) {
    return { kind: 'refused', reason: topProblem ?? l10n.t('A definition needs a name after its keyword') };
  }

  const wrapped = [...headers, ...lines, ...headers.map(() => 'End')];
  const parsed = parseSageIni(wrapped, schema);
  let parent: SageBlock | undefined = parsed.blocks[0];

  for (let depth = 1; depth < headers.length; depth++) {
    parent = parent?.children.find((child) => child.startLine === depth);
  }

  const first = headers.length;
  const last = headers.length + lines.length - 1;

  if (!parent || parent.startLine !== headers.length - 1 || parent.endLine !== last + 1 || parsed.strayEnds.length) {
    return { kind: 'refused', reason: l10n.t('The clipboard text ends more blocks than it begins') };
  }

  const blocks = parent.children.filter((child) => child.startLine >= first && child.endLine <= last);
  const problem = checkWholeBlocks(wrapped, parsed, blocks, first, last) ?? (blocks.length ? undefined : l10n.t('The clipboard holds no whole INI blocks'));

  return problem
    ? { kind: 'refused', reason: problem }
    : { kind: 'nested', blocks: blocks.map((block) => toPastedBlock(wrapped, block)) };
};

export const reindentBlock = (lines: readonly string[], indent: string, step = '\t'): string[] => {
  const base = indentOf(lines[0] ?? '');
  const inner = lines.map((line) => (line.startsWith(base) ? line.slice(base.length) : line.trimStart()));
  const ownStep = inner.map(indentOf).find((each, at) => at > 0 && each !== '' && inner[at].trim() !== '') ?? '';

  return inner.map((line) => {
    if (!line.trim()) {
      return '';
    }

    const leading = indentOf(line);
    const depth = ownStep && leading === ownStep.repeat(leading.length / ownStep.length) ? leading.length / ownStep.length : undefined;

    return depth === undefined ? indent + line : indent + step.repeat(depth) + line.trimStart();
  });
};

export const retagModules = (block: PastedBlock, taken: Set<string>): string[] => {
  const lines = [...block.lines];

  for (const module of block.modules) {
    const tag = chooseModuleTag(module.moduleType, taken);
    const text = lines[module.line];
    const token = tokenize(stripComment(text)).find((each, at) => at > 0 && each.text === module.moduleTag);

    taken.add(tag.toLowerCase());
    if (token) {
      lines[module.line] = text.slice(0, token.start) + tag + text.slice(token.end);
    }
  }
  return lines;
};

export const listBlockTags = (block: SageBlock): Set<string> => {
  const tags = new Set<string>();

  forEachBlock(block.children, (each) => {
    if (each.moduleTag) {
      tags.add(each.moduleTag.toLowerCase());
    }
  });
  return tags;
};

export const planBlockPaste = (
  lines: string[],
  parsed: SageDocument,
  parent: SageBlock,
  pasted: readonly PastedBlock[],
  taken: ReadonlySet<string>,
): LineEdit | string => {
  if (!parent.isClosed || parent.children.some((child) => !child.isClosed)) {
    return l10n.t('{0} or a block inside it has no End', parent.keyword);
  }
  if (!pasted.length) {
    return l10n.t('The clipboard holds no whole INI blocks');
  }

  const keyword = pasted[0].keyword.toLowerCase();
  const after =
    parent.children.filter((child) => child.keyword.toLowerCase() === keyword).pop() ?? parent.children[parent.children.length - 1];
  const indent = after
    ? indentOf(lines[after.startLine])
    : findChildIndent(lines, parent, listDirectFields(parsed, parent).map((statement) => statement.line));
  const step = indent.slice(indentOf(lines[parent.startLine]).length) || '\t';
  const tags = new Set(taken);

  return {
    line: after ? after.endLine + 1 : parent.endLine,
    remove: 0,
    insert: pasted.flatMap((block) => reindentBlock(retagModules(block, tags), indent, step)),
  };
};

export const planBlockDuplicate = (lines: string[], block: SageBlock, taken: ReadonlySet<string>): LineEdit | string => {
  if (!block.isClosed) {
    return l10n.t('{0} has no End', block.keyword);
  }
  return { line: block.endLine + 1, remove: 0, insert: retagModules(toPastedBlock(lines, block), new Set(taken)) };
};

export const planDefinitionDelete = (lines: readonly string[], block: SageBlock): LineEdit | string => {
  if (!block.isClosed) {
    return l10n.t('{0} has no End', block.keyword);
  }

  let start = block.startLine;

  while (start > 0 && isCommentLine(lines[start - 1])) {
    start -= 1;
  }

  let end = block.endLine;

  if (end + 1 < lines.length && !lines[end + 1].trim()) {
    end += 1;
  } else if (start > 0 && !lines[start - 1].trim()) {
    start -= 1;
  }
  return { line: start, remove: end - start + 1, insert: [] };
};

export const MODULE_TAG_PATTERN = /^[A-Za-z0-9_]+$/;

const REMOVE_KEYWORDS = new Set(['removemodule', 'replacemodule']);

export const planModuleTagRename = (
  lines: string[],
  parsed: SageDocument,
  object: SageBlock,
  oldTag: string,
  newTag: string,
  taken: ReadonlySet<string>,
): LineEdit[] | string => {
  if (!MODULE_TAG_PATTERN.test(newTag)) {
    return l10n.t('One word: letters, digits and _');
  }
  if (newTag.toLowerCase() !== oldTag.toLowerCase() && taken.has(newTag.toLowerCase())) {
    return l10n.t('The object has a block tagged {0} already', newTag);
  }

  const objectName = object.name?.split(/\s+/)[0]?.toLowerCase();
  const isBuiltOnObject = (block: SageBlock) =>
    block === object || (block.keyword.toLowerCase() === 'childobject' && block.name?.split(/\s+/)[1]?.toLowerCase() === objectName);
  const owners = parsed.blocks.filter(isBuiltOnObject);
  const isInOwner = (line: number) => owners.some((block) => block.startLine <= line && line <= block.endLine);
  const isTag = (text: string) => text.toLowerCase() === oldTag.toLowerCase();
  const edits: LineEdit[] = [];

  for (const statement of parsed.statements) {
    const { line, keyword, values } = statement;
    const isOwnHeader = line >= object.startLine && line <= object.endLine && statement.block?.moduleTag !== undefined && isTag(statement.block.moduleTag);
    const isUse = REMOVE_KEYWORDS.has(keyword.text.toLowerCase()) && isInOwner(line);
    const token = isOwnHeader || isUse ? values.find((value) => isTag(value.text)) : undefined;

    if (token) {
      edits.push({ line, remove: 1, insert: [lines[line].slice(0, token.start) + newTag + lines[line].slice(token.end)] });
    }
  }
  return edits.length ? edits : l10n.t('No block of the object is tagged {0}', oldTag);
};

export const findBlockPath = (top: SageBlock, line: number): SageBlock[] | undefined => {
  if (top.startLine === line) {
    return [top];
  }

  const child = top.children.find((each) => each.startLine <= line && line <= each.endLine);
  const path = child && findBlockPath(child, line);

  return path && [top, ...path];
};

export const isChildParent = (graph: Pick<ObjectGraph, 'nodes'>, node: GraphNode): boolean =>
  graph.nodes[0]?.keyword.toLowerCase() === 'childobject' &&
  listNodeRows(graph.nodes[0]).some((row) => row.isHeader && row.ports.some((port) => port.target === node.id));

export const readSectionTag = (section: Pick<GraphSection, 'keyword' | 'name'>): string | undefined =>
  isModuleSlot(section.keyword) ? section.name?.trim().split(/\s+/)[1] : undefined;
