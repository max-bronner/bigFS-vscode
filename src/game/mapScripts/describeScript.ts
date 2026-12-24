import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import { getScriptSentence } from './scriptSentences';
import { listScriptValues, type ScriptValue } from './scriptValues';
import { listScriptLines, type ScriptLine } from './scriptNodes';
import { toCallName } from './toCallName';
import { l10n } from '../../core/l10n';

export interface SentenceValue {
  line: ScriptLine;
  call: string;
  index: number;
  value: ScriptValue;
}

export type SentencePart = string | SentenceValue;

const MAX_SENTENCE_ACTIONS = 6;

export const describeCall = (call: MapScriptCall, line: ScriptLine, values = listScriptValues(call)): SentencePart[] => {
  const toValue = (index: number): SentencePart => ({ line, call: call.name, index, value: values[index] });
  const written = getScriptSentence(call.name, call.record?.values.map((value) => value.type));

  if (written === undefined) {
    const parts: SentencePart[] = [toCallName(call.name)];

    values.forEach((_, index) => parts.push(index ? ', ' : ': ', toValue(index)));
    return parts;
  }
  return written.split(/\{(\d+)\}/).flatMap((piece, at): SentencePart[] => {
    if (at % 2 === 0) {
      return piece ? [piece] : [];
    }
    return values[Number(piece)] ? [toValue(Number(piece))] : [];
  });
};

export const toSentenceText = (parts: readonly SentencePart[]): string =>
  parts.map((part) => (typeof part === 'string' ? part : part.value.shown)).join('');

const join = (lists: SentencePart[][], separator: string, last = separator): SentencePart[] =>
  lists.flatMap((list, at) => [...(at ? [at === lists.length - 1 ? last : separator] : []), ...list]);

export const describeScriptNode = (node: MapScriptNode): SentencePart[] => {
  if (node.kind !== 'script') {
    return [];
  }

  const lines = listScriptLines(node).filter(({ call }) => call.enabled !== false);
  const describe = ({ call, line }: (typeof lines)[number]) => describeCall(call, line);
  const listActions = (part: 'action' | 'else') => {
    const own = lines.filter(({ line }) => line.part === part);
    const shown = own.slice(0, MAX_SENTENCE_ACTIONS).map(describe);

    return [...join(shown, '; '), ...(own.length > shown.length ? [l10n.t('; and {0} more', own.length - shown.length)] : [])];
  };
  const groups = node.conditions
    .map((_, group) => lines.filter(({ line }) => line.part === 'condition' && line.group === group))
    .filter((group) => group.length);
  const isAlways = groups.length === 1 && groups[0].length === 1 && groups[0][0].call.name === 'CONDITION_TRUE';
  const when = join(
    groups.map((group) => join(group.map(describe), l10n.t(' and '))),
    l10n.t(', or '),
  );
  const then = listActions('action');
  const otherwise = listActions('else');
  const start = isAlways
    ? node.oneShot
      ? l10n.t('At the start: ')
      : l10n.t('Again and again: ')
    : node.oneShot
      ? l10n.t('Once, when ')
      : l10n.t('Whenever ');

  if (!then.length && !otherwise.length) {
    return [];
  }
  return [
    start,
    ...(isAlways ? [] : [...(groups.length ? when : [l10n.t('nothing (it has no condition)')]), l10n.t(' → ')]),
    ...(then.length ? then : [l10n.t('nothing')]),
    ...(otherwise.length ? [l10n.t('. Otherwise: '), ...otherwise] : []),
  ];
};
