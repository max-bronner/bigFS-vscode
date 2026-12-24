import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import { l10n } from '../../core/l10n';
import type { ScriptCallHelp } from './readScriptInfo';
import { createParameter, formatParameter, getParameterSpec } from './scriptParameters';
import { getScriptSentence } from './scriptSentences';
import { SHIPPED_ACTIONS, SHIPPED_CONDITIONS } from './shippedCalls';
import { toCallName } from './toCallName';
import { walkScripts, listScriptLines } from './scriptNodes';

export type CallPart = 'condition' | 'action';

export interface CallEntry {
  name: string;
  part: CallPart;
  ordinal: number;
  types?: number[];
  label: string;
  title: string;
  help: string;
  category: string;
  search: string;
}

const readShipped = (list: string): Map<string, { ordinal: number; types: number[] }> =>
  new Map(
    list
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        const [name, ordinal, types = ''] = line.trim().split(' ');

        return [name, { ordinal: Number(ordinal), types: types ? types.split(',').map(Number) : [] }];
      }),
  );

const describeLabel = (name: string, types: number[] | undefined): string | undefined =>
  getScriptSentence(name, types)?.replace(/\{(\d+)\}/g, (_, at: string, offset: number, sentence: string) => {
    const type = types?.[Number(at)];
    const noun = type === undefined ? '' : getParameterSpec(type).noun();

    const before = /(\p{L}+) $/u.exec(sentence.slice(0, offset))?.[1].toLowerCase();

    return !noun || (before && noun.toLowerCase().split(' ').includes(before)) ? '…' : `${noun} …`;
  });

const getCategory = (name: string, title: string): string => {
  const group = title.includes('/') ? title.split('/')[0].replace(/\s*\(.*?\)|\s*--.*$/g, '').trim() : '';

  return group || toCallName(name.split('_')[0]);
};

export const buildCallCatalogue = (help: Readonly<Record<string, ScriptCallHelp>>): CallEntry[] => {
  const entries: CallEntry[] = [];

  for (const [part, list] of [['condition', SHIPPED_CONDITIONS], ['action', SHIPPED_ACTIONS]] as const) {
    const shipped = readShipped(list);
    const names = new Set(shipped.keys());

    for (const [name, info] of Object.entries(help)) {
      if (info.parts?.includes(part)) {
        names.add(name);
      }
    }
    for (const name of names) {
      const known = shipped.get(name);
      const info = help[name];
      const title = info?.title ?? '';
      const label = describeLabel(name, known?.types) ?? (title ? title.split('/').pop()!.replace(/\.$/, '') : toCallName(name));
      const category = getCategory(name, title);

      entries.push({
        name,
        part,
        ordinal: known?.ordinal ?? 0,
        ...(known ? { types: known.types } : {}),
        label,
        title,
        help: info?.help ?? '',
        category,
        search: [label, title, name.replace(/_/g, ' '), name, info?.help ?? '', category].join('\n').toLowerCase(),
      });
    }
  }
  return entries.sort((a, b) => a.label.localeCompare(b.label));
};

export const searchCalls = (entries: readonly CallEntry[], query: string): CallEntry[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const start = query.trim().toLowerCase();
  const rank = (entry: CallEntry): number => {
    const label = entry.label.toLowerCase();
    const said = `${label}\n${entry.name.toLowerCase().replace(/_/g, ' ')}`;

    return (label.startsWith(start) ? 0 : words.every((word) => label.includes(word)) ? 2 : words.every((word) => said.includes(word)) ? 4 : 6) + (entry.types ? 0 : 1);
  };
  const found = entries.filter((entry) => words.every((word) => entry.search.includes(word)));

  return start ? found.map((entry) => ({ entry, rank: rank(entry) })).sort((a, b) => a.rank - b.rank || a.entry.name.length - b.entry.name.length).map(({ entry }) => entry) : found;
};

export interface ScriptVersions {
  condition: number;
  action: number;
  script: number;
  group: number;
  or: number;
}

export const readScriptVersions = (lists: readonly (readonly MapScriptNode[])[]): ScriptVersions => {
  const found = { condition: 0, action: 0, script: 0, group: 0, or: 0 };

  walkScripts(lists, ({ node }) => {
    if (node.kind === 'group') {
      found.group = Math.max(found.group, node.record?.version ?? 0);
      return;
    }
    found.script = Math.max(found.script, node.record?.version ?? 0);
    found.or = Math.max(found.or, ...(node.record?.orVersions ?? [0]));
    for (const { line, call } of listScriptLines(node)) {
      const part = line.part === 'condition' ? 'condition' : 'action';

      found[part] = Math.max(found[part], call.record?.version ?? 0);
    }
  });

  return { condition: found.condition || (found.script && found.script < 4 ? 4 : 6), action: found.action || (found.script && found.script < 4 ? 2 : 3), script: found.script || 4, group: found.group || 3, or: found.or || 1 };
};

export const createCall = (entry: Pick<CallEntry, 'name' | 'part' | 'ordinal' | 'types'>, versions: ScriptVersions): MapScriptCall => {
  const version = entry.part === 'condition' ? versions.condition : versions.action;
  const values = (entry.types ?? []).map(createParameter);
  const trailer = entry.part === 'condition' ? (version >= 5 ? [1, 0, 0, 0, 0, 0, 0, 0] : []) : version >= 3 ? [1, 0, 0, 0] : [];

  return {
    name: entry.name,
    parameters: values.map(formatParameter),
    enabled: true,
    record: { version, ordinal: entry.ordinal, nameKey: 0, values, trailer },
  };
};

export const findCall = (entries: readonly CallEntry[], name: string, part: CallPart): CallEntry | undefined => entries.find((entry) => entry.name === name && entry.part === part);

export const getPartName = (part: CallPart): string => (part === 'condition' ? l10n.t('condition') : l10n.t('action'));
