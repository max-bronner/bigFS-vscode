import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import type { CallEntry, CallPart } from './callCatalogue';
import { formatValue, quoteText } from './scriptTextValues';

export type CallTypes = ReadonlyMap<string, readonly number[]>;

export const toCallKey = (part: CallPart, name: string): string => `${part}:${name}`;

export const listCallTypes = (entries: readonly CallEntry[]): Map<string, readonly number[]> =>
  new Map(entries.flatMap((entry) => (entry.types ? [[toCallKey(entry.part, entry.name), entry.types] as const] : [])));

export const readCallSwitches = (call: MapScriptCall): { off: boolean; negated: boolean } => {
  const trailer = call.record?.trailer ?? [];

  return {
    off: trailer.length >= 4 ? trailer.slice(0, 4).every((byte) => byte === 0) : call.enabled === false,
    negated: trailer.length >= 8 && trailer.slice(4, 8).some((byte) => byte !== 0),
  };
};

export const formatCall = (call: MapScriptCall, part: CallPart, types: CallTypes): string => {
  const known = types.get(toCallKey(part, call.name));
  const values = call.record?.values ?? [];
  const expected = known?.length === values.length ? known : undefined;
  const { off, negated } = readCallSwitches(call);

  return `${off ? 'off ' : ''}${negated && part === 'condition' ? 'not ' : ''}${call.name}(${values.map((value, at) => formatValue(value, expected?.[at])).join(', ')})`;
};

const formatComment = (comment: string | undefined, indent: string): string[] =>
  comment ? comment.split(/\r\n|\r|\n/).map((line) => (line ? `${indent}// ${line}` : `${indent}//`)) : [];

export const formatHeader = (node: MapScriptNode): string => {
  if (node.kind === 'group') {
    return `group ${quoteText(node.name)}${node.active ? '' : ' off'}${node.subroutine ? ' subroutine' : ''}`;
  }

  const { sequence } = node;
  const words = ['script', quoteText(node.name)];

  if (node.oneShot) {
    words.push('once');
  }
  if (!node.active) {
    words.push('off');
  }
  if (node.subroutine) {
    words.push('subroutine');
  }
  if (node.difficulties.length < 3) {
    words.push('difficulty', ...(node.difficulties.length ? node.difficulties : ['none']));
  }
  if (node.delaySeconds) {
    words.push('every', `${node.delaySeconds}s`);
  }
  if (sequence) {
    if (sequence.runSequentially) {
      words.push('sequential');
    }
    if (sequence.loop) {
      words.push('loop', ...(sequence.loopCount ? [String(sequence.loopCount)] : []));
    } else if (sequence.loopCount) {
      words.push('loopcount', String(sequence.loopCount));
    }
    if (sequence.target || !sequence.targetIsUnit) {
      words.push('target', sequence.targetIsUnit ? 'unit' : 'team', quoteText(sequence.target));
    }
    if (sequence.phases !== undefined && sequence.phases !== 'ALL') {
      words.push('phases', quoteText(sequence.phases));
    }
  }
  return words.join(' ');
};

const formatNode = (node: MapScriptNode, types: CallTypes, indent: string): string[] => {
  if (node.kind === 'group') {
    return [`${indent}${formatHeader(node)} {`, ...formatNodes(node.children, types, `${indent}  `), `${indent}}`];
  }

  const inner = `${indent}  `;
  const lines = [...formatComment(node.comment, indent), `${indent}${formatHeader(node)}`, ...formatComment(node.conditionComment, inner)];

  node.conditions.forEach((and, group) => {
    const first = group ? 'or' : 'when';

    if (!and.length) {
      lines.push(`${inner}${first} nothing`);
    }
    and.forEach((call, at) => lines.push(`${inner}${at ? 'and' : first} ${formatCall(call, 'condition', types)}`));
  });
  lines.push(...formatComment(node.actionComment, inner));
  lines.push(...node.actions.map((call) => `${inner}then ${formatCall(call, 'action', types)}`));
  lines.push(...node.actionsFalse.map((call) => `${inner}else ${formatCall(call, 'action', types)}`));
  return lines;
};

const formatNodes = (nodes: readonly MapScriptNode[], types: CallTypes, indent: string): string[] =>
  nodes.flatMap((node, at) => [...(at ? [''] : []), ...formatNode(node, types, indent)]);

export const printScriptText = (nodes: readonly MapScriptNode[], types: CallTypes, header: readonly string[] = []): string =>
  [...header.map((line) => `// ${line.replace(/[\r\n]+/g, ' ')}`), ...(header.length ? [''] : []), ...formatNodes(nodes, types, ''), ''].join('\n');
