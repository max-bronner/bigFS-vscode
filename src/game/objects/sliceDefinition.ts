export interface DefinitionSpan {
  line: number;
  endLine: number;
}

export const sliceDefinition = (
  lines: readonly string[],
  { line, endLine }: DefinitionSpan,
  maxLines: number,
): string[] => lines.slice(line, Math.min(endLine + 1, line + maxLines));
