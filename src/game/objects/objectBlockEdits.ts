import { forEachBlock, stripComment } from '../../formats/ini/sageIniParser';
import type { SageBlock, SageDocument } from '../../formats/ini/sageIniParser';
import type { LineEdit } from '../../core/lineEdit';
import { l10n } from '../../core/l10n';
import {
  MODULE_SLOTS,
  findObjectBlock,
  isCommentLine,
  listDirectFields,
} from './objectBlocks';

export type ObjectBlockAction =
  | { kind: 'setField'; line: number; value: string }
  | { kind: 'addField'; block: number; keyword: string; value: string }
  | { kind: 'removeField'; line: number }
  | { kind: 'addNestedBlock'; block: number; keyword: string; value?: string }
  | { kind: 'removeNestedBlock'; line: number }
  | { kind: 'moveNestedBlock'; line: number; direction: 'up' | 'down' }
  | { kind: 'placeNestedBlock'; line: number; sibling: number; side: 'before' | 'after' }
  | { kind: 'addModule'; slot: string; moduleType: string }
  | { kind: 'removeBlock'; line: number }
  | { kind: 'moveBlock'; line: number; direction: 'up' | 'down' };

export interface ObjectSnapshot {
  startLine: number;
  lines: string[];
}

export type PlannedObjectEdit =
  | { kind: 'edit'; edit: LineEdit }
  | { kind: 'stale' }
  | { kind: 'refused'; reason: string };

const KEYWORD_PATTERN = /^[A-Za-z0-9_]+$/;

const checkValue = (value: string): string | undefined => {
  if (!value.trim()) {
    return l10n.t('A field needs a value; remove the field instead');
  }
  if (/[\r\n]/.test(value)) {
    return l10n.t('A value must stay on one line');
  }
  if (stripComment(value) !== value) {
    return l10n.t('A value cannot hold ; or //, which start a comment');
  }
  return undefined;
};

const indentOf = (line: string) => /^\s*/.exec(line)![0];

export const findCommentStart = (lines: string[], block: SageBlock, floor: number) => {
  let start = block.startLine;

  while (start - 1 > floor && isCommentLine(lines[start - 1])) {
    start -= 1;
  }
  return start;
};

export const chooseModuleTag = (
  moduleType: string,
  used: Iterable<string>,
): string => {
  const taken = new Set([...used].map((tag) => tag.toLowerCase()));
  const base = `ModuleTag_${moduleType}`;
  let tag = base;

  for (let count = 2; taken.has(tag.toLowerCase()); count++) {
    tag = `${base}_${count}`;
  }
  return tag;
};

export const findChildIndent = (
  lines: string[],
  block: SageBlock,
  fieldLines: number[],
) => {
  const sample = fieldLines[0] ?? block.children[0]?.startLine;

  if (sample !== undefined) {
    return indentOf(lines[sample]);
  }

  const header = indentOf(lines[block.startLine]);

  return header + (header.includes('\t') ? '\t' : '  ');
};

const placeModule = (
  lines: string[],
  object: SageBlock,
  rank: number,
): { line: number; indent: string } => {
  const modules = object.children.flatMap((child) => {
    const childRank = MODULE_SLOTS.findIndex(
      (slot) => slot.toLowerCase() === child.keyword.toLowerCase(),
    );

    return childRank < 0 ? [] : [{ child, rank: childRank }];
  });
  const before = modules.filter((each) => each.rank <= rank).pop();

  if (before) {
    return {
      line: before.child.endLine + 1,
      indent: indentOf(lines[before.child.startLine]),
    };
  }

  const after = modules.find((each) => each.rank > rank);

  if (after) {
    return {
      line: findCommentStart(lines, after.child, object.startLine),
      indent: indentOf(lines[after.child.startLine]),
    };
  }
  return { line: object.endLine, indent: findChildIndent(lines, object, []) };
};

export type FieldAction = Extract<
  ObjectBlockAction,
  { kind: 'setField' | 'addField' | 'removeField' }
>;

export type NestedBlockAction = Extract<
  ObjectBlockAction,
  { kind: 'addNestedBlock' | 'removeNestedBlock' | 'moveNestedBlock' | 'placeNestedBlock' }
>;

const NESTED_BLOCK_ACTIONS: readonly string[] = ['addNestedBlock', 'removeNestedBlock', 'moveNestedBlock', 'placeNestedBlock'];

export type BlockContentAction = FieldAction | NestedBlockAction;

export const BLOCK_CONTENT_ACTIONS: readonly string[] = ['setField', 'addField', 'removeField', ...NESTED_BLOCK_ACTIONS];

const refuse = (reason: string): PlannedObjectEdit => ({ kind: 'refused', reason });

const edit = (line: number, remove: number, insert: string[]): PlannedObjectEdit => ({
  kind: 'edit',
  edit: { line, remove, insert },
});

const isAsSeen = (lines: string[], block: SageBlock, seen: ObjectSnapshot) =>
  block.endLine - block.startLine + 1 === seen.lines.length &&
  seen.lines.every((line, at) => lines[block.startLine + at] === line);

export const findSeenBlock = (
  lines: string[],
  parsed: SageDocument,
  seen: ObjectSnapshot,
): SageBlock | undefined => {
  const block = parsed.blocks.find((each) => each.startLine === seen.startLine);

  return block && isAsSeen(lines, block, seen) ? block : undefined;
};

export const planFieldEdit = (
  lines: string[],
  parsed: SageDocument,
  cards: SageBlock[],
  action: FieldAction,
): PlannedObjectEdit => {
  const findField = (line: number) =>
    cards
      .flatMap((block) => listDirectFields(parsed, block))
      .find((statement) => statement.line === line);

  switch (action.kind) {
    case 'setField': {
      const statement = findField(action.line);
      const problem = checkValue(action.value);

      if (!statement) {
        return refuse(l10n.t('No field of the block is written on that line'));
      }
      if (problem) {
        return refuse(problem);
      }

      const text = lines[action.line];
      const { values } = statement;

      if (values.length) {
        return edit(action.line, 1, [
          text.slice(0, values[0].start) +
            action.value +
            text.slice(values[values.length - 1].end),
        ]);
      }

      const head = stripComment(text).trimEnd();
      const separator = head.slice(statement.keyword.end).includes('=')
        ? ' '
        : ' = ';

      return edit(action.line, 1, [
        head + separator + action.value + text.slice(head.length),
      ]);
    }
    case 'addField': {
      const block = cards.find((each) => each.startLine === action.block);
      const problem = checkValue(action.value);

      if (!block) {
        return refuse(l10n.t('No block starts on that line'));
      }
      if (!block.isClosed) {
        return refuse(l10n.t('{0} has no End', block.keyword));
      }
      if (!KEYWORD_PATTERN.test(action.keyword)) {
        return refuse(l10n.t('{0} is not a field name', action.keyword));
      }
      if (problem) {
        return refuse(problem);
      }

      const fieldLines = listDirectFields(parsed, block).map(
        (statement) => statement.line,
      );
      const last = fieldLines[fieldLines.length - 1];
      const indent =
        last === undefined
          ? findChildIndent(lines, block, fieldLines)
          : indentOf(lines[last]);

      return edit((last ?? block.startLine) + 1, 0, [
        `${indent}${action.keyword} = ${action.value}`,
      ]);
    }
    case 'removeField':
      return findField(action.line)
        ? edit(action.line, 1, [])
        : refuse(l10n.t('No field of the block is written on that line'));
  }
};

export const listBlockTree = (block: SageBlock): SageBlock[] => {
  const blocks: SageBlock[] = [];

  forEachBlock([block], (each) => blocks.push(each));
  return blocks;
};

const planSiblingMove = (lines: string[], parent: SageBlock, at: number, to: number, side: 'before' | 'after'): PlannedObjectEdit => {
  const siblings = parent.children;
  const moved = siblings[at];
  const target = siblings[to];

  if (!moved || !target || to === at) {
    return refuse(l10n.t('No block inside the block starts on that line'));
  }
  if (siblings.slice(Math.min(at, to), Math.max(at, to) + 1).some((each) => !each.isClosed)) {
    return refuse(l10n.t('A block with no End cannot be moved'));
  }
  if ((side === 'before' && to === at + 1) || (side === 'after' && to === at - 1)) {
    return refuse(l10n.t('The block is there already'));
  }

  const startOf = (block: SageBlock) => findCommentStart(lines, block, parent.startLine);
  const movedLines = lines.slice(startOf(moved), moved.endLine + 1);

  if (to < at) {
    const first = side === 'before' ? target : siblings[to + 1];
    const previous = siblings[at - 1];
    const start = startOf(first);

    return edit(start, moved.endLine - start + 1, [
      ...movedLines,
      ...lines.slice(previous.endLine + 1, startOf(moved)),
      ...lines.slice(start, previous.endLine + 1),
    ]);
  }

  const last = side === 'after' ? target : siblings[to - 1];
  const next = siblings[at + 1];
  const start = startOf(moved);

  return edit(start, last.endLine - start + 1, [
    ...lines.slice(startOf(next), last.endLine + 1),
    ...lines.slice(moved.endLine + 1, startOf(next)),
    ...movedLines,
  ]);
};

export const planNestedBlockEdit = (
  lines: string[],
  parsed: SageDocument,
  cards: SageBlock[],
  action: NestedBlockAction,
): PlannedObjectEdit => {
  switch (action.kind) {
    case 'addNestedBlock': {
      const parent = cards.find((each) => each.startLine === action.block);
      const value = action.value?.trim() ?? '';
      const problem = value ? checkValue(value) : undefined;

      if (!parent) {
        return refuse(l10n.t('No block starts on that line'));
      }
      if (!parent.isClosed || parent.children.some((child) => !child.isClosed)) {
        return refuse(l10n.t('{0} or a block inside it has no End', parent.keyword));
      }
      if (!KEYWORD_PATTERN.test(action.keyword)) {
        return refuse(l10n.t('{0} is not a block name', action.keyword));
      }
      if (problem) {
        return refuse(problem);
      }

      const keyword = action.keyword.toLowerCase();
      const after =
        parent.children.filter((child) => child.keyword.toLowerCase() === keyword).pop() ??
        parent.children[parent.children.length - 1];
      const indent = after
        ? indentOf(lines[after.startLine])
        : findChildIndent(lines, parent, listDirectFields(parsed, parent).map((statement) => statement.line));

      return edit(after ? after.endLine + 1 : parent.endLine, 0, [
        `${indent}${action.keyword}${value ? ` = ${value}` : ''}`,
        `${indent}End`,
      ]);
    }
    case 'removeNestedBlock': {
      const parent = cards.find((each) => each.children.some((child) => child.startLine === action.line));
      const block = parent?.children.find((child) => child.startLine === action.line);

      if (!parent || !block) {
        return refuse(l10n.t('No block inside the block starts on that line'));
      }
      if (!block.isClosed) {
        return refuse(l10n.t('{0} has no End', block.keyword));
      }

      const start = findCommentStart(lines, block, parent.startLine);

      return edit(start, block.endLine - start + 1, []);
    }
    case 'moveNestedBlock':
    case 'placeNestedBlock': {
      const parent = cards.find((each) => each.children.some((child) => child.startLine === action.line));
      const at = parent?.children.findIndex((child) => child.startLine === action.line) ?? -1;

      if (!parent || at < 0) {
        return refuse(l10n.t('No block inside the block starts on that line'));
      }
      if (action.kind === 'placeNestedBlock') {
        return planSiblingMove(lines, parent, at, parent.children.findIndex((child) => child.startLine === action.sibling), action.side);
      }

      const to = at + (action.direction === 'up' ? -1 : 1);

      if (to < 0 || to >= parent.children.length) {
        return refuse(action.direction === 'up' ? l10n.t('The block is already the first') : l10n.t('The block is already the last'));
      }
      return planSiblingMove(lines, parent, at, to, action.direction === 'up' ? 'before' : 'after');
    }
  }
};

export const planBlockContentEdit = (
  lines: string[],
  parsed: SageDocument,
  cards: SageBlock[],
  action: BlockContentAction,
): PlannedObjectEdit =>
  action.kind === 'setField' || action.kind === 'addField' || action.kind === 'removeField'
    ? planFieldEdit(lines, parsed, cards, action)
    : planNestedBlockEdit(lines, parsed, cards, action);

export const planObjectBlockEdit = (
  lines: string[],
  parsed: SageDocument,
  seen: ObjectSnapshot,
  action: ObjectBlockAction,
  usedTags: Iterable<string> = [],
): PlannedObjectEdit => {
  const object = findObjectBlock(parsed, seen.startLine);

  if (!object || !isAsSeen(lines, object, seen)) {
    return { kind: 'stale' };
  }
  if (!object.isClosed) {
    return { kind: 'refused', reason: l10n.t('The object has no End') };
  }

  const findChild = (line: number) =>
    object.children.find((child) => child.startLine === line);

  switch (action.kind) {
    case 'setField':
    case 'addField':
    case 'removeField':
      return planFieldEdit(lines, parsed, listBlockTree(object), action);
    case 'addNestedBlock':
    case 'removeNestedBlock':
    case 'moveNestedBlock':
    case 'placeNestedBlock':
      return planNestedBlockEdit(lines, parsed, listBlockTree(object).slice(1), action);
    case 'addModule': {
      const rank = MODULE_SLOTS.findIndex(
        (slot) => slot.toLowerCase() === action.slot.toLowerCase(),
      );

      if (rank < 0) {
        return refuse(l10n.t('{0} is not a module slot', action.slot));
      }
      if (!KEYWORD_PATTERN.test(action.moduleType)) {
        return refuse(l10n.t('{0} is not a module type', action.moduleType));
      }
      if (object.children.some((child) => !child.isClosed)) {
        return refuse(l10n.t('A block of the object has no End'));
      }

      const tags = [...usedTags];

      forEachBlock(object.children, (block) => {
        if (block.moduleTag) {
          tags.push(block.moduleTag);
        }
      });

      const tag = chooseModuleTag(action.moduleType, tags);
      const { line, indent } = placeModule(lines, object, rank);

      return edit(line, 0, [
        `${indent}${MODULE_SLOTS[rank]} = ${action.moduleType} ${tag}`,
        `${indent}End`,
      ]);
    }
    case 'removeBlock': {
      const child = findChild(action.line);

      if (!child) {
        return refuse(l10n.t('No block of the object starts on that line'));
      }
      if (!child.isClosed) {
        return refuse(l10n.t('{0} has no End', child.keyword));
      }

      const start = findCommentStart(lines, child, object.startLine);

      return edit(start, child.endLine - start + 1, []);
    }
    case 'moveBlock': {
      const at = object.children.findIndex(
        (child) => child.startLine === action.line,
      );
      const other = at + (action.direction === 'up' ? -1 : 1);
      const [upper, lower] = [
        object.children[Math.min(at, other)],
        object.children[Math.max(at, other)],
      ];

      if (at < 0) {
        return refuse(l10n.t('No block of the object starts on that line'));
      }
      if (!upper || !lower) {
        return refuse(
          action.direction === 'up' ? l10n.t('The block is already the first') : l10n.t('The block is already the last'),
        );
      }
      if (!upper.isClosed || !lower.isClosed) {
        return refuse(l10n.t('A block with no End cannot be moved'));
      }

      const upperStart = findCommentStart(lines, upper, object.startLine);
      const lowerStart = findCommentStart(lines, lower, object.startLine);

      return edit(upperStart, lower.endLine - upperStart + 1, [
        ...lines.slice(lowerStart, lower.endLine + 1),
        ...lines.slice(upper.endLine + 1, lowerStart),
        ...lines.slice(upperStart, upper.endLine + 1),
      ]);
    }
  }
};

export const readObjectBlockAction = (
  value: unknown,
): ObjectBlockAction | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const message = value as Record<string, unknown>;
  const isLine = (key: string) =>
    Number.isInteger(message[key]) && (message[key] as number) >= 0;
  const isText = (key: string) => typeof message[key] === 'string';
  const checks: Record<string, () => boolean> = {
    setField: () => isLine('line') && isText('value'),
    addField: () => isLine('block') && isText('keyword') && isText('value'),
    removeField: () => isLine('line'),
    addNestedBlock: () =>
      isLine('block') && isText('keyword') && (message.value === undefined || isText('value')),
    removeNestedBlock: () => isLine('line'),
    moveNestedBlock: () => isLine('line') && (message.direction === 'up' || message.direction === 'down'),
    placeNestedBlock: () => isLine('line') && isLine('sibling') && (message.side === 'before' || message.side === 'after'),
    addModule: () => isText('slot') && isText('moduleType'),
    removeBlock: () => isLine('line'),
    moveBlock: () =>
      isLine('line') &&
      (message.direction === 'up' || message.direction === 'down'),
  };
  const kind = String(message.kind);

  return Object.hasOwn(checks, kind) && checks[kind]()
    ? (message as ObjectBlockAction)
    : undefined;
};
