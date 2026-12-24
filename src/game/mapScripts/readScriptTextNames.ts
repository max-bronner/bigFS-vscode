import type { ScriptEdit } from '../../formats/map/mapScriptEdit';
import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import { toCallKey, type CallTypes } from './printScriptText';
import { formatParameter } from './scriptParameters';
import { walkScripts } from './scriptNodes';
import { getUseFamily, toBareName, toUseKey, type ScriptUseFamily } from './scriptUses';
import { getValueKind, listScriptValues, type ScriptValueKind } from './scriptValues';
import type { ScriptSyntax, TextCall, TextNode, TextSpan, TextScript } from './scriptTextSyntax';

export interface TextNameUse extends TextSpan {
  family: ScriptUseFamily;
  kind: ScriptValueKind;
  key: string;
  text: string;
  isDefinition: boolean;
  node: TextNode;
}

export type TextPart = 'condition' | 'action';

export interface PlacedCall {
  call: TextCall;
  part: TextPart;
  script: TextScript;
}

export const walkTextNodes = (nodes: readonly TextNode[], visit: (node: TextNode, depth: number) => void, depth = 0): void => {
  for (const node of nodes) {
    visit(node, depth);
    if (node.kind === 'group') {
      walkTextNodes(node.children, visit, depth + 1);
    }
  }
};

export const listTextCalls = (syntax: ScriptSyntax): PlacedCall[] => {
  const found: PlacedCall[] = [];

  walkTextNodes(syntax.nodes, (script) => {
    if (script.kind !== 'script') {
      return;
    }
    found.push(...script.conditions.flat().map((call) => ({ call, part: 'condition' as const, script })));
    found.push(...[...script.actions, ...script.actionsFalse].map((call) => ({ call, part: 'action' as const, script })));
  });
  return found;
};

const isSetter = (call: string, part: TextPart): boolean => part === 'action' && /^(SET_|INCREMENT_|DECREMENT_|ADD_|SUB_|COUNTER_MATH|MODIFY_)|_SET_/.test(call);

export const listTextNames = (syntax: ScriptSyntax, side: string, types: CallTypes): TextNameUse[] => {
  const found: TextNameUse[] = [];

  walkTextNodes(syntax.nodes, (node) => {
    found.push({ ...node.name, family: 'script', kind: 'script', key: toUseKey('script', node.name.value, side), text: node.name.value, isDefinition: true, node });
  });
  for (const { call, part, script } of listTextCalls(syntax)) {
    const expected = types.get(toCallKey(part, call.name));

    call.args.forEach((arg, at) => {
      if (arg.kind !== 'string' || !arg.value) {
        return;
      }

      const kind = getValueKind(call.name, at, expected?.[at] ?? -1);
      const family = getUseFamily(kind);

      if (family && !toBareName(arg.value).startsWith('<')) {
        const isDefinition = (family === 'flag' || family === 'counter') && at === 0 && isSetter(call.name, part);

        found.push({ line: arg.line, start: arg.start, endLine: arg.endLine, end: arg.end, family, kind, key: toUseKey(family, arg.value, side), text: arg.value, isDefinition, node: script });
      }
    });
  }
  return found;
};

const contains = (span: TextSpan, line: number, column: number): boolean =>
  (line > span.line || (line === span.line && column >= span.start)) && (line < span.endLine || (line === span.endLine && column <= span.end));

export const findTextName = (names: readonly TextNameUse[], line: number, column: number): TextNameUse | undefined => names.find((name) => contains(name, line, column));

export const findTextCall = (syntax: ScriptSyntax, line: number, column: number): (PlacedCall & { onName: boolean; argument: number }) | undefined => {
  for (const placed of listTextCalls(syntax)) {
    const { call } = placed;
    const onName = contains(call.nameSpan, line, column);
    const isInside =
      call.open !== call.nameSpan &&
      contains({ line: call.open.line, start: call.open.end, endLine: call.close?.line ?? call.span.endLine, end: call.close?.start ?? call.span.end + 1 }, line, column);

    if (onName || isInside) {
      const argument = call.commas.filter((comma) => comma.line < line || (comma.line === line && comma.start < column)).length;

      return { ...placed, onName, argument };
    }
  }
  return undefined;
};

export type TextContext =
  | { kind: 'start'; inScript: boolean; part?: 'condition' | 'action' }
  | { kind: 'call'; part: TextPart }
  | { kind: 'argument'; part: TextPart; call: string; index: number; isInString: boolean }
  | { kind: 'other' };

const PARTS: Readonly<Record<string, TextPart>> = { when: 'condition', and: 'condition', or: 'condition', then: 'action', else: 'action' };

export const findTextContext = (lines: readonly string[], line: number, column: number): TextContext => {
  const before = (lines[line] ?? '').slice(0, column);
  const call = /^\s*(when|and|or|then|else)\s+(?:(?:off|not)\s+)*([A-Za-z_#]\w*)\s*\((.*)$/.exec(before);

  if (call) {
    const [, clause, name, inside] = call;
    let index = 0;
    let depth = 0;
    let isInString = false;

    for (let at = 0; at < inside.length; at++) {
      const char = inside[at];

      if (isInString) {
        if (char === '\\') {
          at++;
        } else if (char === '"') {
          isInString = false;
        }
      } else if (char === '"') {
        isInString = true;
      } else if (char === '(' || char === '{') {
        depth++;
      } else if (char === ')' || char === '}') {
        if (!depth--) {
          return { kind: 'other' };
        }
      } else if (char === ',' && !depth) {
        index++;
      }
    }
    return { kind: 'argument', part: PARTS[clause], call: name, index, isInString };
  }

  const clause = /^\s*(when|and|or|then|else)\s+(?:(?:off|not)\s+)*\w*$/.exec(before);

  if (clause) {
    return { kind: 'call', part: PARTS[clause[1]] };
  }
  if (!/^\s*\w*$/.test(before)) {
    return { kind: 'other' };
  }
  for (let above = line - 1; above >= 0; above--) {
    const word = /^\s*(script|group|when|and|or|then|else|\})/.exec(lines[above])?.[1];

    if (word) {
      return { kind: 'start', inScript: word !== 'group' && word !== '}', part: PARTS[word] };
    }
  }
  return { kind: 'start', inScript: false };
};

export const listVariableRenameEdits = (lists: readonly (readonly MapScriptNode[])[], sides: readonly string[], key: string, to: string): ScriptEdit[] => {
  const edits: ScriptEdit[] = [];

  walkScripts(lists, ({ node, path }) => {
    if (node.kind !== 'script') {
      return;
    }

    let isChanged = false;
    const rename = (call: MapScriptCall): MapScriptCall => {
      const named = listScriptValues(call);
      const values = call.record?.values.map((value, at) => {
        const family = named[at] && getUseFamily(named[at].kind);

        if (!family || !value.text || toUseKey(family, value.text, sides[path[0]] ?? '') !== key) {
          return value;
        }
        isChanged = true;
        return { ...value, text: value.text.slice(0, value.text.indexOf('/') + 1) + to };
      });

      return values?.some((value, at) => value !== call.record!.values[at]) ? { ...call, parameters: values.map(formatParameter), record: { ...call.record!, values } } : call;
    };
    const changed = {
      ...node,
      conditions: node.conditions.map((and) => and.map(rename)),
      actions: node.actions.map(rename),
      actionsFalse: node.actionsFalse.map(rename),
    };

    if (isChanged) {
      edits.push({ kind: 'scriptSet', path, node: changed });
    }
  });
  return edits;
};
