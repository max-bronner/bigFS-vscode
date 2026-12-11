import { parseSageIni, stripComment } from './sageIniParser';
import type { SageBlock, SageDocument, SageStatement } from './sageIniParser';
import type { SageIniSchema } from './sageIniSchema';
import { toCanonicalNamespace } from './sageReferenceFields';

export type SageIniEdit =
  | { action: 'setFields'; path?: string; fields: Readonly<Record<string, string>> }
  | { action: 'removeFields'; path?: string; fields: readonly string[] }
  | { action: 'addBlock'; path?: string; text: string }
  | { action: 'replaceBlock'; path: string; text: string }
  | { action: 'removeBlock'; path: string }
  | { action: 'removeDefinition' };

export interface SageDefinitionAddress {
  keyword: string;
  name: string;
  line?: number;
}

export type SageIniEditResult = { lines: string[] } | { problem: string };

const PATH_SEPARATOR = '>';

const SEGMENT_PATTERN = /^([^\s[\]]+)(?:\[(\d+)\])?(?:\s+(.+))?$/;

const FIELD_NAME_PATTERN = /^[A-Za-z0-9_:.]+$/;

const indentOf = (line: string | undefined): string => /^\s*/.exec(line ?? '')![0];

const describeBlock = (block: SageBlock): string => (block.name ? `${block.keyword} ${block.name}` : block.keyword);

const isInChild = (block: SageBlock, line: number): boolean =>
  block.children.some((child) => child.startLine <= line && line <= child.endLine);

const listOwnFields = (parsed: SageDocument, block: SageBlock): SageStatement[] =>
  parsed.statements.filter(
    (statement) =>
      statement.kind === 'field' && statement.line > block.startLine && statement.line < block.endLine && !isInChild(block, statement.line),
  );

const getOwnIndent = (lines: readonly string[], block: SageBlock): string => {
  for (let line = block.startLine + 1; line < block.endLine; line++) {
    if (stripComment(lines[line]).trim()) {
      return indentOf(lines[line]);
    }
  }
  return `${indentOf(lines[block.startLine])}  `;
};

const indentText = (text: string, indent: string): string[] => {
  const lines = text.replace(/\t/g, '  ').split(/\r?\n/);

  while (lines.length && !lines[0].trim()) {
    lines.shift();
  }
  while (lines.length && !lines.at(-1)!.trim()) {
    lines.pop();
  }

  const common = Math.min(...lines.filter((line) => line.trim()).map((line) => indentOf(line).length));

  return lines.map((line) => (line.trim() ? `${indent}${line.slice(common).trimEnd()}` : ''));
};

export const findDefinitionBlock = (parsed: SageDocument, address: SageDefinitionAddress): SageBlock | undefined => {
  const namespace = toCanonicalNamespace(address.keyword).toLowerCase();
  const name = address.name.toLowerCase();
  const matches = parsed.blocks.filter(
    (block) => toCanonicalNamespace(block.keyword).toLowerCase() === namespace && block.name?.split(/\s+/)[0].toLowerCase() === name,
  );

  return matches.find((block) => block.startLine === address.line) ?? matches[0];
};

const findPathBlock = (definition: SageBlock, path: string | undefined): SageBlock | string => {
  let block = definition;

  for (const segment of (path ?? '').split(PATH_SEPARATOR).map((each) => each.trim()).filter(Boolean)) {
    const match = SEGMENT_PATTERN.exec(segment);

    if (!match) {
      return `"${segment}" is not a block: write Keyword, Keyword Name or Keyword[n].`;
    }

    const [, keyword, nth, qualifier] = match;
    const lower = (text: string | undefined) => text?.toLowerCase();
    const byKeyword = block.children.filter((child) => lower(child.keyword) === lower(keyword));
    let candidates = qualifier
      ? byKeyword.filter((child) =>
          [child.name, child.name?.split(/\s+/)[0], child.moduleType, child.moduleTag].some((each) => lower(each) === lower(qualifier)),
        )
      : byKeyword;

    if (!candidates.length && !qualifier && !nth) {
      candidates = block.children.filter((child) => lower(child.moduleTag) === lower(keyword));
    }
    if (nth) {
      const picked = candidates[Number(nth) - 1];

      candidates = picked ? [picked] : [];
    }
    if (candidates.length !== 1) {
      const listed = block.children.map(describeBlock);
      const inside = describeBlock(block);

      return candidates.length
        ? `"${segment}" matches ${candidates.length} blocks inside ${inside}: ${candidates.map(describeBlock).join('; ')}. Name one with Keyword Name, its module tag, or Keyword[n].`
        : `No block "${segment}" inside ${inside}.${listed.length ? ` Its blocks: ${listed.join('; ')}.` : ' It holds no blocks.'}`;
    }
    block = candidates[0];
  }
  return block;
};

const rewriteField = (line: string, statement: SageStatement, value: string): string => {
  const comment = line.slice(stripComment(line).length);
  const hasEquals = /=/.test(stripComment(line).slice(statement.keyword.end));

  return `${line.slice(0, statement.keyword.end)}${hasEquals ? ' = ' : ' '}${value}${comment ? ` ${comment.trimStart()}` : ''}`;
};

const readFieldKey = (entry: string): { name: string; first?: string } => {
  const [name, first] = entry.trim().split(/\s+/);

  return { name, first };
};

const applyToBlock = (
  lines: string[],
  parsed: SageDocument,
  definition: SageBlock,
  edit: Exclude<SageIniEdit, { action: 'removeDefinition' }>,
): SageIniEditResult => {
  const found = findPathBlock(definition, edit.path);

  if (typeof found === 'string') {
    return { problem: found };
  }

  const block = found;
  const where = edit.path ? `${describeBlock(definition)} > ${edit.path}` : describeBlock(definition);

  switch (edit.action) {
    case 'setFields': {
      const [[name, value]] = Object.entries(edit.fields);

      if (!FIELD_NAME_PATTERN.test(name)) {
        return { problem: `"${name}" is not a field name: one word.` };
      }
      if (/[\r\n]/.test(value) || !value.trim()) {
        return { problem: `The value of ${name} must be one line and not empty.` };
      }

      const fields = listOwnFields(parsed, block);
      const own = fields.filter(({ keyword }) => keyword.text.toLowerCase() === name.toLowerCase());
      const first = value.trim().split(/\s+/)[0].toLowerCase();
      const picked = own.length === 1 ? own : own.filter(({ values }) => values[0]?.text.toLowerCase() === first);

      if (picked.length > 1) {
        return { problem: `${name} is written ${picked.length} times inside ${where} with the first value ${first}; change the block with replaceBlock.` };
      }
      if (picked.length === 1) {
        return { lines: lines.map((line, at) => (at === picked[0].line ? rewriteField(line, picked[0], value.trim()) : line)) };
      }

      const after = own.at(-1)?.line ?? fields.at(-1)?.line ?? block.startLine;

      return { lines: [...lines.slice(0, after + 1), `${getOwnIndent(lines, block)}${name} = ${value.trim()}`, ...lines.slice(after + 1)] };
    }
    case 'removeFields': {
      const own = listOwnFields(parsed, block);
      const removed = new Set<number>();

      for (const entry of edit.fields) {
        const { name, first } = readFieldKey(entry);
        const matches = own.filter(
          ({ keyword, values }) =>
            keyword.text.toLowerCase() === name.toLowerCase() && (!first || values[0]?.text.toLowerCase() === first.toLowerCase()),
        );

        if (!matches.length) {
          return { problem: `No field ${entry.trim()} is written inside ${where}${own.length ? `; its fields: ${[...new Set(own.map(({ keyword }) => keyword.text))].join(', ')}` : ''}.` };
        }
        matches.forEach(({ line }) => removed.add(line));
      }
      return { lines: lines.filter((_, at) => !removed.has(at)) };
    }
    case 'addBlock': {
      if (!block.isClosed) {
        return { problem: `${where} has no End to add before; fix the file first.` };
      }

      const added = indentText(edit.text, getOwnIndent(lines, block));

      if (!added.length) {
        return { problem: 'addBlock needs text.' };
      }
      return { lines: [...lines.slice(0, block.endLine), ...added, ...lines.slice(block.endLine)] };
    }
    case 'replaceBlock': {
      if (block === definition) {
        return { problem: 'replaceBlock needs a path inside the definition.' };
      }

      const replacement = indentText(edit.text, indentOf(lines[block.startLine]));

      if (!replacement.length) {
        return { problem: 'replaceBlock needs text; removeBlock removes a block.' };
      }
      return { lines: [...lines.slice(0, block.startLine), ...replacement, ...lines.slice(block.endLine + 1)] };
    }
    case 'removeBlock':
      if (block === definition) {
        return { problem: 'removeBlock needs a path inside the definition; removeDefinition removes the definition.' };
      }
      return { lines: [...lines.slice(0, block.startLine), ...lines.slice(block.endLine + 1)] };
  }
};

export const applySageIniEdit = (
  lines: readonly string[],
  schema: SageIniSchema,
  address: SageDefinitionAddress,
  edit: SageIniEdit,
  { isFragment = false }: { isFragment?: boolean } = {},
): SageIniEditResult => {
  const parsed = parseSageIni([...lines], schema, { isFragment });
  const definition = findDefinitionBlock(parsed, address);

  if (!definition) {
    return { problem: `No ${address.keyword} ${address.name} is written in this file.` };
  }
  if (!definition.isClosed) {
    return { problem: `${describeBlock(definition)} has no End; fix the file first.` };
  }
  if (edit.action === 'setFields' && Object.keys(edit.fields).length !== 1) {
    let next: SageIniEditResult = { lines: [...lines] };

    if (!Object.keys(edit.fields).length) {
      return { problem: 'setFields needs at least one field.' };
    }
    for (const [name, value] of Object.entries(edit.fields)) {
      next = 'lines' in next ? applySageIniEdit(next.lines, schema, address, { ...edit, fields: { [name]: value } }, { isFragment }) : next;
    }
    return next;
  }
  if (edit.action === 'removeDefinition') {
    const end = lines[definition.endLine + 1]?.trim() === '' ? definition.endLine + 1 : definition.endLine;

    return { lines: [...lines.slice(0, definition.startLine), ...lines.slice(end + 1)] };
  }
  return applyToBlock([...lines], parsed, definition, edit);
};

export const appendSageIniDefinition = (lines: readonly string[], text: string): string[] => {
  const kept = [...lines];

  while (kept.length && !kept.at(-1)!.trim()) {
    kept.pop();
  }
  return [...kept, ...(kept.length ? [''] : []), ...indentText(text, ''), ''];
};
