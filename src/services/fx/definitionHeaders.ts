import { findParticleDefinitions } from '../../formats/particles/particleDefinitions';
import type { IniDefinition } from '../../formats/particles/particleDefinitions';

export interface DefinitionHeader {
  keyword: string;
  name: string;
  startLine: number;
  endLine: number;
}

const found = new WeakMap<readonly string[], readonly DefinitionHeader[]>();

export const listDefinitionHeaders = (lines: readonly string[]): readonly DefinitionHeader[] => {
  let headers = found.get(lines);

  if (!headers) {
    headers = findParticleDefinitions(lines.join('\n')).map(({ keyword, name, startLine, endLine }) => ({ keyword, name, startLine, endLine }));
    found.set(lines, headers);
  }
  return headers;
};

export const shiftDefinitionHeaders = (
  lines: readonly string[],
  result: readonly string[],
  replaced: readonly { startLine: number; length: number; newLength: number }[],
): void => {
  const headers = listDefinitionHeaders(lines).map((header) => {
    const moved = replaced.reduce((sum, block) => (block.startLine < header.startLine ? sum + block.newLength - block.length : sum), 0);
    const own = replaced.find((block) => block.startLine === header.startLine);
    const startLine = header.startLine + moved;

    return { ...header, startLine, endLine: own ? startLine + own.newLength - 1 : header.endLine + moved };
  });

  found.set(result, headers);
};

export const readDefinitionBlock = (lines: readonly string[], header: DefinitionHeader): IniDefinition | undefined => {
  const [definition] = findParticleDefinitions(lines.slice(header.startLine, header.endLine + 1).join('\n'));
  const at = header.startLine;

  return (
    definition && {
      ...definition,
      startLine: definition.startLine + at,
      endLine: definition.endLine + at,
      lines: definition.lines.map((each) => ({ ...each, line: each.line + at })),
      modules: definition.modules.map((each) => ({ ...each, line: each.line + at })),
    }
  );
};
