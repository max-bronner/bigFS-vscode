import { l10n } from '../../core/l10n';

export interface TextSpan {
  line: number;
  start: number;
  endLine: number;
  end: number;
}

export type ScriptTokenKind = 'word' | 'string' | 'number' | 'symbol' | 'comment' | 'unknown';

export interface ScriptToken extends TextSpan {
  kind: ScriptTokenKind;
  text: string;
  isFirst: boolean;
}

export type ScriptLiteral = TextSpan &
  (
    | { kind: 'string'; value: string }
    | { kind: 'number'; value: number }
    | { kind: 'word'; value: string }
    | { kind: 'tuple'; value: number[] }
    | { kind: 'record'; value: Record<string, ScriptLiteral> }
  );

export interface TextCall {
  name: string;
  nameSpan: TextSpan;
  negated: boolean;
  off: boolean;
  args: ScriptLiteral[];
  commas: TextSpan[];
  open: TextSpan;
  close?: TextSpan;
  span: TextSpan;
}

export interface TextName extends TextSpan {
  value: string;
}

export interface TextScript {
  kind: 'script';
  name: TextName;
  span: TextSpan;
  once: boolean;
  off: boolean;
  subroutine: boolean;
  difficulties?: string[];
  delaySeconds: number;
  sequential: boolean;
  loop: boolean;
  loopCount: number;
  target?: { isUnit: boolean; name: string; span: TextSpan };
  phases?: string;
  comment: string[];
  conditionComment: string[];
  actionComment: string[];
  conditions: TextCall[][];
  actions: TextCall[];
  actionsFalse: TextCall[];
}

export interface TextGroup {
  kind: 'group';
  name: TextName;
  span: TextSpan;
  off: boolean;
  subroutine: boolean;
  children: TextNode[];
}

export type TextNode = TextScript | TextGroup;

export interface TextProblem extends TextSpan {
  severity: 'error' | 'warning' | 'note';
  message: string;
}

export interface ScriptSyntax {
  nodes: TextNode[];
  tokens: ScriptToken[];
  problems: TextProblem[];
}

const MAX_TEXT = 8 * 1024 * 1024;
const MAX_DEPTH = 30;

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };

const TOKEN = /(\s+)|(\/\/[^\r\n]*)|("(?:\\.|[^"\\\r\n])*"?)|(-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?|-?Infinity|NaN)|(#?[A-Za-z_][A-Za-z0-9_]*)|(<=|>=|==|!=|[<>+\-*/(){},:])|(.)/gy;

export const readScriptTokens = (text: string): ScriptToken[] => {
  const tokens: ScriptToken[] = [];
  const lines = text.slice(0, MAX_TEXT).split(/\r\n|\r|\n/);

  lines.forEach((source, line) => {
    let isFirst = true;

    TOKEN.lastIndex = 0;
    for (let match = TOKEN.exec(source); match; match = TOKEN.exec(source)) {
      const [whole, blank, comment, string, number, word, symbol] = match;

      if (blank) {
        continue;
      }

      const start = match.index;
      const kind: ScriptTokenKind = comment ? 'comment' : string ? 'string' : number ? 'number' : word ? 'word' : symbol ? 'symbol' : 'unknown';
      let value = whole;

      if (comment) {
        value = comment.slice(comment[2] === ' ' ? 3 : 2);
      } else if (string) {
        const isClosed = string.length > 1 && /(?<!\\)(?:\\\\)*"$/.test(string);

        value = string.slice(1, isClosed ? -1 : undefined).replace(/\\(.)/g, (all, escaped: string) => ESCAPES[escaped] ?? all);
        tokens.push({ kind: isClosed ? 'string' : 'unknown', text: value, line, start, endLine: line, end: start + whole.length, isFirst });
        isFirst = false;
        continue;
      }
      tokens.push({ kind, text: value, line, start, endLine: line, end: start + whole.length, isFirst });
      isFirst = false;
    }
  });
  return tokens;
};

const CLAUSES = new Set(['when', 'and', 'or', 'then', 'else']);
const STARTS = new Set(['script', 'group', ...CLAUSES]);

const join = (from: TextSpan, to: TextSpan): TextSpan => ({ line: from.line, start: from.start, endLine: to.endLine, end: to.end });

export const parseScriptSyntax = (text: string): ScriptSyntax => {
  const tokens = readScriptTokens(text);
  const code = tokens.filter((token) => token.kind !== 'comment');
  const problems: TextProblem[] = [];
  const comments = new Map(tokens.filter((token) => token.kind === 'comment' && token.isFirst).map((token) => [token.line, token]));
  const used = new Set<number>();
  let at = 0;

  const report = (span: TextSpan, message: string, severity: TextProblem['severity'] = 'error') => {
    problems.push({ line: span.line, start: span.start, endLine: span.endLine, end: span.end, severity, message });
  };
  const peek = (ahead = 0): ScriptToken | undefined => code[at + ahead];
  const last = (): ScriptToken => code[Math.max(0, at - 1)] ?? tokens[0];
  const isSymbol = (value: string) => peek()?.kind === 'symbol' && peek()!.text === value;
  const isKeyword = (token: ScriptToken | undefined, words: ReadonlySet<string>) => !!token && token.kind === 'word' && token.isFirst && words.has(token.text);
  const recover = () => {
    while (peek() && !isKeyword(peek(), STARTS) && !(peek()!.isFirst && isSymbol('}'))) {
      at++;
    }
  };

  const takeComments = (line: number): string[] => {
    const found: string[] = [];

    for (let above = line - 1; comments.has(above) && !used.has(above); above--) {
      found.unshift(comments.get(above)!.text);
      used.add(above);
    }
    return found;
  };

  const readString = (what: string): TextName | undefined => {
    const token = peek();

    if (token?.kind !== 'string') {
      report(token ?? last(), l10n.t('Expected {0} in quotes', what));
      return undefined;
    }
    at++;
    return { value: token.text, line: token.line, start: token.start, endLine: token.endLine, end: token.end };
  };

  const readLiteral = (depth = 0): ScriptLiteral | undefined => {
    const token = peek();

    if (!token) {
      return undefined;
    }
    if (token.kind === 'string' || token.kind === 'word') {
      at++;
      return { ...join(token, token), kind: token.kind, value: token.text };
    }
    if (token.kind === 'number') {
      at++;
      return { ...join(token, token), kind: 'number', value: Number(token.text) };
    }
    if (token.text === '(') {
      const value: number[] = [];

      at++;
      while (peek()?.kind === 'number') {
        value.push(Number(code[at++].text));
        if (isSymbol(',')) {
          at++;
        }
      }
      if (!isSymbol(')')) {
        report(peek() ?? last(), l10n.t('Expected ")"'));
        return undefined;
      }
      return { ...join(token, code[at++]), kind: 'tuple', value };
    }
    if (token.text === '{' && depth === 0) {
      const value: Record<string, ScriptLiteral> = {};

      at++;
      while (peek()?.kind === 'word' && peek(1)?.text === ':') {
        const key = code[at].text;

        at += 2;

        const field = readLiteral(depth + 1);

        if (!field) {
          break;
        }
        value[key] = field;
        if (isSymbol(',')) {
          at++;
        }
      }
      if (!isSymbol('}')) {
        report(peek() ?? last(), l10n.t('Expected "}"'));
        return undefined;
      }
      return { ...join(token, code[at++]), kind: 'record', value };
    }
    if (token.kind === 'symbol' && !'(){},:'.includes(token.text)) {
      at++;
      return { ...join(token, token), kind: 'word', value: token.text };
    }
    return undefined;
  };

  const readCall = (clause: ScriptToken): TextCall | undefined => {
    let negated = false;
    let off = false;

    while (peek()?.kind === 'word' && (peek()!.text === 'off' || peek()!.text === 'not') && peek(1)?.kind === 'word') {
      if (code[at++].text === 'off') {
        off = true;
      } else {
        negated = true;
      }
    }

    const name = peek();

    if (name?.kind !== 'word' || isKeyword(name, STARTS)) {
      report(name && !name.isFirst ? name : clause, l10n.t('Expected the name of a condition or action'));
      recover();
      return undefined;
    }
    at++;

    const open = peek();
    const call: TextCall = { name: name.text, nameSpan: join(name, name), negated, off, args: [], commas: [], open: join(name, name), span: join(clause, name) };

    if (open?.text !== '(') {
      report(name, l10n.t('Expected "(" after {0}', name.text));
      recover();
      return call;
    }
    at++;
    call.open = join(open, open);
    while (peek() && !isSymbol(')')) {
      if (isKeyword(peek(), STARTS)) {
        break;
      }

      const literal = readLiteral();

      if (!literal) {
        report(peek()!, l10n.t('This is not a value'));
        break;
      }
      call.args.push(literal);
      if (isSymbol(',')) {
        call.commas.push(join(code[at], code[at]));
        at++;
      } else if (!isSymbol(')')) {
        report(peek() ?? last(), l10n.t('Expected "," or ")"'));
        break;
      }
    }
    if (isSymbol(')')) {
      call.close = join(code[at], code[at]);
      at++;
      if (peek() && !peek()!.isFirst && !isSymbol('}')) {
        report(peek()!, l10n.t('Expected a new line here'));
        recover();
      }
    } else {
      report(last(), l10n.t('Expected ")"'));
      recover();
    }
    call.span = join(clause, last());
    return call;
  };

  const readScript = (): TextScript | undefined => {
    const keyword = code[at++];
    const comment = takeComments(keyword.line);
    const name = readString(l10n.t('the name of the script'));

    if (!name) {
      recover();
      return undefined;
    }

    const script: TextScript = {
      kind: 'script',
      name,
      span: join(keyword, name),
      once: false,
      off: false,
      subroutine: false,
      delaySeconds: 0,
      sequential: false,
      loop: false,
      loopCount: 0,
      comment,
      conditionComment: [],
      actionComment: [],
      conditions: [],
      actions: [],
      actionsFalse: [],
    };

    while (peek() && !peek()!.isFirst && peek()!.kind === 'word') {
      const flag = code[at++];

      if (flag.text === 'once') {
        script.once = true;
      } else if (flag.text === 'off') {
        script.off = true;
      } else if (flag.text === 'subroutine') {
        script.subroutine = true;
      } else if (flag.text === 'sequential') {
        script.sequential = true;
      } else if (flag.text === 'difficulty') {
        script.difficulties = [];
        while (peek() && !peek()!.isFirst && ['all', 'none', 'easy', 'normal', 'hard'].includes(peek()!.text)) {
          const level = code[at++].text;

          script.difficulties.push(...(level === 'all' ? ['easy', 'normal', 'hard'] : level === 'none' ? [] : [level]));
        }
      } else if (flag.text === 'every' && peek()?.kind === 'number') {
        script.delaySeconds = Number(code[at++].text);
        if (peek()?.text === 's' && !peek()!.isFirst) {
          at++;
        }
      } else if (flag.text === 'loop' || flag.text === 'loopcount') {
        script.loop ||= flag.text === 'loop';
        if (peek()?.kind === 'number' && !peek()!.isFirst) {
          script.loopCount = Number(code[at++].text);
        }
      } else if (flag.text === 'target' && (peek()?.text === 'team' || peek()?.text === 'unit')) {
        const isUnit = code[at++].text === 'unit';
        const target = readString(isUnit ? l10n.t('the name of the unit') : l10n.t('the name of the team'));

        if (target) {
          script.target = { isUnit, name: target.value, span: join(target, target) };
        }
      } else if (flag.text === 'phases' && peek()?.kind === 'string') {
        script.phases = code[at++].text;
      } else {
        report(flag, l10n.t('"{0}" is not a setting of a script', flag.text));
      }
    }
    if (peek() && !peek()!.isFirst && !isSymbol('}')) {
      report(peek()!, l10n.t('Expected a new line here'));
      recover();
    }

    let stage = 0;

    while (isKeyword(peek(), CLAUSES)) {
      const clause = code[at++];
      const word = clause.text;
      const above = takeComments(clause.line);
      const next = word === 'then' ? 2 : word === 'else' ? 3 : 1;

      if (next < stage || (word === 'when' && stage > 0) || ((word === 'and' || word === 'or') && stage === 0)) {
        report(
          clause,
          word === 'when'
            ? l10n.t('"when" starts the conditions; go on with "and" or "or"')
            : next === 1
              ? l10n.t('"{0}" belongs with the conditions, after "when" and before "then"', word)
              : l10n.t('"then" lines come before "else" lines'),
        );
      }

      const isFirstOfPart = next !== stage;

      stage = Math.max(stage, next);
      if (above.length) {
        if (word === 'when') {
          script.conditionComment = above;
        } else if (word === 'then' && isFirstOfPart) {
          script.actionComment = above;
        } else {
          report(clause, l10n.t('A comment here is not kept: the map holds one above a script, its conditions and its actions'), 'warning');
        }
      }

      if (next === 1 && peek()?.text === 'nothing' && peek(1)?.text !== '(') {
        script.span = join(script.span, code[at++]);
        script.conditions.push([]);
        continue;
      }

      const call = readCall(clause);

      if (!call) {
        continue;
      }
      script.span = join(script.span, call.span);
      if (next === 1) {
        if (word !== 'and' || !script.conditions.length) {
          script.conditions.push([call]);
        } else {
          script.conditions[script.conditions.length - 1].push(call);
        }
      } else {
        (next === 2 ? script.actions : script.actionsFalse).push(call);
      }
    }
    return script;
  };

  const readNodes = (depth: number): TextNode[] => {
    const nodes: TextNode[] = [];

    while (peek()) {
      const token = peek()!;

      if (token.text === '}' && token.kind === 'symbol') {
        if (depth) {
          return nodes;
        }
        report(token, l10n.t('This "}" closes no group'));
        at++;
        continue;
      }
      if (token.kind === 'word' && token.text === 'script') {
        const script = readScript();

        if (script) {
          nodes.push(script);
        }
      } else if (token.kind === 'word' && token.text === 'group') {
        at++;
        if (takeComments(token.line).length) {
          report(token, l10n.t('A comment on a group is not kept'), 'warning');
        }

        const name = readString(l10n.t('the name of the group'));
        const group: TextGroup = { kind: 'group', name: name ?? { value: '', ...join(token, token) }, span: join(token, token), off: false, subroutine: false, children: [] };

        while (peek()?.kind === 'word' && !peek()!.isFirst) {
          const flag = code[at++];

          if (flag.text === 'off') {
            group.off = true;
          } else if (flag.text === 'subroutine') {
            group.subroutine = true;
          } else {
            report(flag, l10n.t('"{0}" is not a setting of a group', flag.text));
          }
        }
        if (!isSymbol('{') || depth >= MAX_DEPTH) {
          report(peek() ?? token, depth >= MAX_DEPTH ? l10n.t('Groups nest too deep') : l10n.t('Expected "{"'));
          recover();
          continue;
        }
        at++;
        group.children = readNodes(depth + 1);
        if (isSymbol('}')) {
          group.span = join(token, code[at++]);
        } else {
          report(token, l10n.t('This group is not closed with "}"'));
          group.span = join(token, last());
        }
        if (name) {
          nodes.push(group);
        }
      } else {
        report(token, l10n.t('Expected "script" or "group"'));
        at++;
        recover();
        if (peek() && CLAUSES.has(peek()!.text)) {
          at++;
        }
      }
    }
    return nodes;
  };

  const nodes = readNodes(0);
  const firstCode = code[0]?.line ?? Number.POSITIVE_INFINITY;

  for (const [line, token] of comments) {
    if (!used.has(line) && line > firstCode) {
      report(token, l10n.t('A comment here is not kept: the map holds one above a script, its conditions and its actions'), 'warning');
    }
  }
  for (const token of tokens) {
    if (token.kind === 'comment' && !token.isFirst) {
      report(token, l10n.t('A comment after code is not kept'), 'warning');
    }
  }
  if (text.length > MAX_TEXT) {
    report({ line: 0, start: 0, endLine: 0, end: 1 }, l10n.t('The text is too long to read'));
  }
  return { nodes, tokens, problems };
};
