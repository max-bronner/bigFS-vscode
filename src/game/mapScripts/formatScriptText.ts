import { readScriptTokens, type ScriptToken } from './scriptTextSyntax';

const CLAUSES = new Set(['when', 'and', 'or', 'then', 'else']);

const isClause = (token: ScriptToken | undefined): boolean => token?.kind === 'word' && CLAUSES.has(token.text);

const joinTokens = (line: string, tokens: readonly ScriptToken[]): string =>
  tokens.reduce((text, token, at) => {
    const written = line.slice(token.start, token.end);
    const previous = tokens[at - 1];
    const last = previous && line.slice(previous.start, previous.end);
    const isTight =
      !previous ||
      last === '(' ||
      written === ')' ||
      written === ',' ||
      written === ':' ||
      (written === '(' && previous.kind === 'word' && !isClause(previous)) ||
      (written === 's' && previous.kind === 'number' && previous.end === token.start);

    return text + (isTight ? '' : ' ') + written;
  }, '');

export const formatScriptText = (text: string): string => {
  const lines = text.split(/\r\n|\r|\n/);
  const tokens = readScriptTokens(text);
  const byLine = lines.map((): ScriptToken[] => []);

  tokens.forEach((token) => byLine[token.line]?.push(token));

  const indents: (number | undefined)[] = [];
  let depth = 0;
  let isInScript = false;

  byLine.forEach((found, at) => {
    const code = found.filter((token) => token.kind !== 'comment');
    const first = code[0];

    if (!first) {
      return;
    }
    if (first.text === '}' && first.kind === 'symbol') {
      depth = Math.max(0, depth - 1);
      isInScript = false;
    } else if (first.text === 'script' || first.text === 'group') {
      isInScript = first.text === 'script';
    }
    indents[at] = depth + (isInScript && isClause(first) ? 1 : 0);
    if (code.some((token) => token.kind === 'symbol' && token.text === '{') && first.text === 'group') {
      depth++;
    }
  });

  const result: string[] = [];

  lines.forEach((line, at) => {
    const found = byLine[at];

    if (!found.length) {
      if (result.length && result[result.length - 1] !== '') {
        result.push('');
      }
      return;
    }

    let next = at;

    while (indents[next] === undefined && next < lines.length - 1 && byLine[next].length) {
      next++;
    }

    const indent = '  '.repeat(indents[next] ?? 0);

    if (found.some((token) => token.kind === 'unknown')) {
      result.push(line);
      return;
    }

    const code = found.filter((token) => token.kind !== 'comment');
    const comment = found.find((token) => token.kind === 'comment');
    const note = comment ? line.slice(comment.start).trimEnd() : '';

    result.push(indent + [joinTokens(line, code), note].filter(Boolean).join('  '));
  });
  while (result.length && result[result.length - 1] === '') {
    result.pop();
  }
  return `${result.join('\n')}\n`;
};
