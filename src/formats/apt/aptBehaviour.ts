import { getTypedConstValue } from './aptConstant';
import { decodeBlock } from './aptBytecode';
import type { AptInstruction } from './aptBytecode';
import { lift } from './aptDecompiler';
import type { ConstItem } from './aptMovie';
import type { Expr, Stmt } from './aptScriptSyntax';

export type TargetPath = string[];

export type TimelineCommand =
  | {
      op: 'goto';
      target: TargetPath;
      frame?: number;
      label?: string;
      play: boolean;
    }
  | { op: 'play' | 'stop' | 'next' | 'prev'; target: TargetPath };

export interface Behaviour {
  commands: TimelineCommand[];
  skipped: number;
  conditional: boolean;
}

const CALLS: Record<string, 'play' | 'stop' | 'next' | 'prev'> = {
  play: 'play',
  stop: 'stop',
  nextframe: 'next',
  prevframe: 'prev',
};

const parseTargetPath = (text: string): TargetPath => {
  const absolute = text.startsWith('/');
  const parts = text
    .split(/[/:]/)
    .flatMap((part) =>
      part === '..' ? ['_parent'] : part.split('.').filter(Boolean),
    );

  return absolute ? ['_root', ...parts] : parts;
};

const resolveTarget = (expr: Expr): TargetPath | undefined => {
  switch (expr.k) {
    case 'kw':
      return expr.v === 'this' ? [] : undefined;
    case 'var':
      return parseTargetPath(expr.name);
    case 'str':
      return parseTargetPath(expr.v);
    case 'member': {
      const parent = resolveTarget(expr.obj);

      return parent && [...parent, expr.name];
    }
    default:
      return undefined;
  }
};

const parseGotoArgument = (
  expr: Expr | undefined,
): { frame?: number; label?: string } | undefined => {
  if (expr?.k === 'str') {
    return { label: expr.v };
  }

  const frame =
    expr?.k === 'num'
      ? expr.v
      : expr?.k === 'const'
        ? getTypedConstValue(expr.v)
        : undefined;

  return typeof frame === 'number' && Number.isInteger(frame) && frame >= 1
    ? { frame: frame - 1 }
    : undefined;
};

const toCallCommand = (
  target: TargetPath,
  name: Expr,
  args: Expr[],
): TimelineCommand | undefined => {
  if (name.k !== 'str') {
    return undefined;
  }

  const lower = name.v.toLowerCase();

  if (lower === 'gotoandplay' || lower === 'gotoandstop') {
    const where = parseGotoArgument(args[0]);

    return (
      where && { op: 'goto', target, ...where, play: lower === 'gotoandplay' }
    );
  }

  const op = CALLS[lower];

  return op && !args.length ? { op, target } : undefined;
};

export const readBehaviour = (
  apt: Uint8Array,
  block: number,
  constants: readonly ConstItem[],
): Behaviour => readCodeBehaviour(decodeBlock(apt, block), constants);

export const readCodeBehaviour = (
  code: AptInstruction[],
  constants: readonly ConstItem[],
): Behaviour => {
  const stmts: Stmt[] = lift(code, { constants, mode: 'script' });
  const commands: TimelineCommand[] = [];
  let scope: TargetPath = [];
  let skipped = 0;

  for (let index = 0; index < stmts.length; index++) {
    const stmt = stmts[index];

    if (['if', 'goto', 'label', 'block', 'while', 'return'].includes(stmt.k)) {
      return {
        commands,
        skipped: skipped + stmts.length - index,
        conditional: true,
      };
    }
    if (stmt.k === 'func' || stmt.k === 'pool') {
      continue;
    }

    const e = stmt.k === 'expr' ? stmt.e : undefined;
    let command: TimelineCommand | undefined;

    if (e?.k === 'call') {
      command = toCallCommand(scope, e.name, e.args);
    } else if (e?.k === 'mcall') {
      const target = resolveTarget(e.obj);

      command = target && toCallCommand([...scope, ...target], e.name, e.args);
    } else if (e?.k === 'intr') {
      const operand = e.operand;

      switch (e.op) {
        case 'SetTarget':
          if (operand?.k === 'str') {
            scope = parseTargetPath(operand.v);
            continue;
          }
          break;
        case 'GotoLabel':
          if (operand?.k === 'str') {
            command = {
              op: 'goto',
              target: scope,
              label: operand.v,
              play: false,
            };
          }
          break;
        case 'GotoFrame':
          if (operand?.k === 'num') {
            command = {
              op: 'goto',
              target: scope,
              frame: operand.v,
              play: false,
            };
          }
          break;
        case 'Play':
        case 'Stop':
        case 'NextFrame':
        case 'PrevFrame':
          command = {
            op: (
              {
                Play: 'play',
                Stop: 'stop',
                NextFrame: 'next',
                PrevFrame: 'prev',
              } as const
            )[e.op],
            target: scope,
          };
          break;
      }
    }

    if (command) {
      commands.push(command);
    } else {
      skipped++;
    }
  }

  return { commands, skipped, conditional: false };
};
