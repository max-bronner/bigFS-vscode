import type { SageBlock, SageDocument } from '../../formats/ini/sageIniParser';

export interface DefinitionBlock {
  parsed: SageDocument;
  block: SageBlock;
}

export type DefinitionFinder = (namespace: string, name: string) => Promise<DefinitionBlock | undefined>;

const findFirstStatement = (parsed: SageDocument, line: number): number => {
  let low = 0;
  let high = parsed.statements.length;

  while (low < high) {
    const middle = (low + high) >> 1;

    if (parsed.statements[middle].line < line) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

export const readTopFields = ({ parsed, block }: DefinitionBlock): Map<string, string> => {
  const fields = new Map<string, string>();
  const isNested = (line: number) => block.children.some((child) => child.startLine <= line && line <= child.endLine);

  for (let at = findFirstStatement(parsed, block.startLine + 1); at < parsed.statements.length; at++) {
    const statement = parsed.statements[at];

    if (statement.line >= block.endLine) {
      break;
    }

    const keyword = statement.keyword.text.toLowerCase();

    if (statement.kind === 'field' && !fields.has(keyword) && !isNested(statement.line)) {
      fields.set(keyword, statement.values.map((value) => value.text).join(' '));
    }
  }
  return fields;
};
